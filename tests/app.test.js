const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const http = require('node:http');
const { createApp } = require('../server');

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lexica-')); const app = createApp({ dataDir: dir }); await app.init(); const server = http.createServer(app.handler); await new Promise(resolve => server.listen(0, resolve)); const port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, close: async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive:true, force:true }); } };
}
async function call(f, route, options) { const r = await fetch(f.url+route, { headers:{'Content-Type':'application/json'}, ...options }); return { status:r.status, body:await r.json() }; }
test('инициализация создаёт отсутствующее хранилище с пустыми массивами', async () => { const parent=await fs.mkdtemp(path.join(os.tmpdir(), 'lexica-init-'));const dataDir=path.join(parent,'data');try{const app=createApp({dataDir});await app.init();assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir,'words.txt'),'utf8')),[]);assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir,'sessions.txt'),'utf8')),[])}finally{await fs.rm(parent,{recursive:true,force:true})} });
test('слово можно добавить, изменить и удалить', async () => { const f=await fixture(); try { let r=await call(f,'/api/words',{method:'POST',body:JSON.stringify({original:'hello',translation:'привет'})});assert.equal(r.status,201);const id=r.body.id;r=await call(f,`/api/words/${id}`,{method:'PUT',body:JSON.stringify({original:'hi',translation:'привет'})});assert.equal(r.body.original,'hi');r=await call(f,`/api/words/${id}`,{method:'DELETE'});assert.equal(r.status,200);assert.deepEqual((await call(f,'/api/words')).body,[]) } finally { await f.close() } });
test('API отклоняет пустые и дублирующиеся слова', async () => { const f=await fixture();try{assert.equal((await call(f,'/api/words',{method:'POST',body:JSON.stringify({original:'',translation:'x'})})).status,400);await call(f,'/api/words',{method:'POST',body:JSON.stringify({original:'Hello',translation:'Привет'})});assert.equal((await call(f,'/api/words',{method:'POST',body:JSON.stringify({original:' hello ',translation:' привет '})})).status,409)}finally{await f.close()} });
test('сессия считает ответы на сервере и сохраняется', async()=>{const f=await fixture();try{const r=await call(f,'/api/sessions',{method:'POST',body:JSON.stringify({date:'2026-12-02',results:[{wordId:'1',original:'a',translation:'а',isCorrect:true},{wordId:'2',original:'b',translation:'б',isCorrect:false}]})});assert.equal(r.status,201);assert.deepEqual([r.body.total,r.body.correct,r.body.incorrect],[2,1,1]);assert.equal((await call(f,'/api/sessions')).body.length,1)}finally{await f.close()} });
test('очередь записи сохраняет все параллельно добавленные слова', async()=>{const f=await fixture();try{await Promise.all(Array.from({length:12},(_,i)=>call(f,'/api/words',{method:'POST',body:JSON.stringify({original:`word${i}`,translation:`слово${i}`})})));assert.equal((await call(f,'/api/words')).body.length,12)}finally{await f.close()} });
