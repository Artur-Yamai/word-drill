const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const dictionaryLabels = require('./public/js/labels.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

class Store {
  constructor(dataDir) { this.dataDir = dataDir; this.queue = Promise.resolve(); }
  file(name) { return path.join(this.dataDir, `${name}.txt`); }
  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    for (const name of ['words', 'sessions']) {
      try { await fs.access(this.file(name)); } catch { await fs.writeFile(this.file(name), '[]\n', 'utf8'); }
    }
  }
  async read(name) {
    const raw = await fs.readFile(this.file(name), 'utf8');
    let data;
    try { data = JSON.parse(raw); } catch { throw Object.assign(new Error(`Файл ${name}.txt повреждён`), { status: 500 }); }
    if (!Array.isArray(data)) throw Object.assign(new Error(`Файл ${name}.txt содержит неверные данные`), { status: 500 });
    return data;
  }
  async _write(name, value) {
    const target = this.file(name); const temp = `${target}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await fs.rename(temp, target);
  }
  write(name, value) {
    const task = this.queue.then(() => this._write(name, value));
    this.queue = task.catch(() => {});
    return task;
  }
  mutate(name, change) {
    const task = this.queue.then(async () => { const data = await this.read(name); const result = await change(data); await this._write(name, data); return result; });
    this.queue = task.catch(() => {});
    return task;
  }
  mutateMany(names, change) {
    const task = this.queue.then(async () => {
      const values = Object.fromEntries(await Promise.all(names.map(async name => [name, await this.read(name)])));
      const result = await change(values);
      await Promise.all(names.map(name => this._write(name, values[name])));
      return result;
    });
    this.queue = task.catch(() => {});
    return task;
  }
}

function cleanText(value) { return typeof value === 'string' ? value.trim() : ''; }
function normalizedText(value) { return value.toLocaleLowerCase(); }
function ensureUniqueWord(words, values, ignoredId) {
  const comparable = words.filter(word => word.id !== ignoredId);
  const hasOriginal = comparable.some(word => normalizedText(word.original) === normalizedText(values.original));
  const hasTranslation = comparable.some(word => normalizedText(word.translation) === normalizedText(values.translation));
  if (hasOriginal && hasTranslation) throw Object.assign(new Error(`Слово на ${dictionaryLabels.originalPrepositional} и ${dictionaryLabels.translationLower} уже есть в словаре`), { status: 409 });
  if (hasOriginal) throw Object.assign(new Error(`Слово на ${dictionaryLabels.originalPrepositional} уже есть в словаре`), { status: 409 });
  if (hasTranslation) throw Object.assign(new Error(`Такой ${dictionaryLabels.translationLower} уже есть в словаре`), { status: 409 });
}
function localDate(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function wordPayload(body) {
  const original = cleanText(body.original), translation = cleanText(body.translation);
  if (!original || !translation) throw Object.assign(new Error(`Заполните слово и ${dictionaryLabels.translationLower}`), { status: 400 });
  return { original, translation };
}
async function bodyOf(req) {
  let raw = ''; for await (const part of req) { raw += part; if (raw.length > 1e6) throw Object.assign(new Error('Слишком большой запрос'), { status: 413 }); }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error('Некорректный JSON'), { status: 400 }); }
}
function json(res, status, data) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }

function difficultWords(words, sessions, threshold) {
  const attempts = new Map();
  for (const session of sessions) {
    for (const result of Array.isArray(session.results) ? session.results : []) {
      const row = attempts.get(result.wordId) || { total: 0, correct: 0 };
      row.total++;
      if (result.isCorrect) row.correct++;
      attempts.set(result.wordId, row);
    }
  }
  return words.filter(word => {
    const row = attempts.get(word.id);
    return row && row.correct / row.total * 100 < threshold;
  });
}

function createApp({ dataDir = path.join(__dirname, 'data') } = {}) {
  const store = new Store(dataDir);
  const handler = async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost'); const parts = url.pathname.split('/').filter(Boolean);
      if (url.pathname === '/api/words' && req.method === 'GET') return json(res, 200, await store.read('words'));
      if (url.pathname === '/api/words' && req.method === 'POST') {
        const values = wordPayload(await bodyOf(req));
        const word = await store.mutate('words', words => { ensureUniqueWord(words, values); const entry = { id: crypto.randomUUID(), ...values, createdAt: new Date().toISOString() }; words.push(entry); return entry; }); return json(res, 201, word);
      }
      if (parts[0] === 'api' && parts[1] === 'words' && parts[2]) {
        if (req.method === 'PUT') { const values = wordPayload(await bodyOf(req)); const entry = await store.mutate('words', words => { const index = words.findIndex(w => w.id === parts[2]); if (index < 0) throw Object.assign(new Error('Запись не найдена'), { status: 404 }); ensureUniqueWord(words, values, parts[2]); words[index] = { ...words[index], ...values }; return words[index]; }); return json(res, 200, entry); }
        if (req.method === 'DELETE') {
          const deleted = await store.mutateMany(['words', 'sessions'], ({ words, sessions }) => {
            const index = words.findIndex(w => w.id === parts[2]);
            if (index < 0) throw Object.assign(new Error('Запись не найдена'), { status: 404 });
            const word = words.splice(index, 1)[0];
            for (let sessionIndex = sessions.length - 1; sessionIndex >= 0; sessionIndex--) {
              const session = sessions[sessionIndex];
              const results = Array.isArray(session.results) ? session.results.filter(result => result.wordId !== word.id) : [];
              if (!results.length) { sessions.splice(sessionIndex, 1); continue; }
              if (results.length !== session.results.length) {
                session.results = results;
                session.total = results.length;
                session.correct = results.filter(result => result.isCorrect).length;
                session.incorrect = session.total - session.correct;
              }
            }
            return word;
          });
          return json(res, 200, deleted);
        }
      }
      if (url.pathname === '/api/sessions' && req.method === 'GET') return json(res, 200, await store.read('sessions'));
      if (url.pathname === '/api/review/difficult' && req.method === 'GET') {
        const threshold = Number(url.searchParams.get('threshold'));
        if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) throw Object.assign(new Error('Порог успешности должен быть от 0 до 100'), { status: 400 });
        const [words, sessions] = await Promise.all([store.read('words'), store.read('sessions')]);
        return json(res, 200, difficultWords(words, sessions, threshold));
      }
      if (url.pathname === '/api/sessions' && req.method === 'POST') {
        const body = await bodyOf(req); if (!Array.isArray(body.results) || !body.results.length || !body.results.every(r => typeof r.wordId === 'string' && typeof r.original === 'string' && typeof r.translation === 'string' && typeof r.isCorrect === 'boolean')) throw Object.assign(new Error('Некорректные результаты тестирования'), { status: 400 });
        const correct = body.results.filter(r => r.isCorrect).length; const now = new Date();
        const direction = body.direction === 'translation-to-original' ? body.direction : 'original-to-translation';
        const session = { id: crypto.randomUUID(), date: cleanText(body.date) || localDate(now), createdAt: now.toISOString(), direction, total: body.results.length, correct, incorrect: body.results.length - correct, results: body.results };
        await store.mutate('sessions', sessions => sessions.push(session)); return json(res, 201, session);
      }
      if (req.method === 'GET') {
        const requested = url.pathname === '/' ? '/index.html' : url.pathname;
        const file = path.resolve(PUBLIC_DIR, `.${requested}`); if (!file.startsWith(PUBLIC_DIR)) return json(res, 403, { error: 'Запрещено' });
        const content = await fs.readFile(file); res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }); return res.end(content);
      }
      json(res, 404, { error: 'Не найдено' });
    } catch (error) { json(res, error.status || 500, { error: error.message || 'Ошибка сервера' }); }
  };
  return { store, init: () => store.init(), handler };
}
if (require.main === module) { const app = createApp(); app.init().then(() => http.createServer(app.handler).listen(process.env.PORT || 3000, () => console.log('http://localhost:3000'))).catch(console.error); }
module.exports = { Store, createApp };
