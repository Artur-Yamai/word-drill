const root = document.querySelector("#review");
let deck = [],
  position = 0,
  answers = [],
  revealed = false,
  direction = "original-to-translation";
const shuffle = (items) => {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
function escapeText(value) {
  const el = document.createElement("span");
  el.textContent = value;
  return el.innerHTML;
}
function labels(word) {
  return direction === "original-to-translation"
    ? { prompt: word.original, answer: word.translation }
    : { prompt: word.translation, answer: word.original };
}
function setup() {
  document.body.classList.remove("results-page");
  const originalToTranslation = `${dictionaryLabels.original} → ${dictionaryLabels.translationLower}`;
  const translationToOriginal = `${dictionaryLabels.translation} → ${dictionaryLabels.originalLower}`;
  root.innerHTML = `<section class="card"><h2>Проблема с запоминанием</h2><label for="difficult-threshold">Взять только слова, с успешностью ниже</label><div class="threshold-control"><input id="difficult-threshold" type="number" min="0" max="100" value="60" inputmode="numeric"><span>%</span></div><fieldset class="direction"><legend>Направление проверки</legend><label><input type="radio" name="difficult-direction" value="original-to-translation" checked> ${originalToTranslation}</label><label><input type="radio" name="difficult-direction" value="translation-to-original"> ${translationToOriginal}</label></fieldset><div class="review-actions"><button class="secondary" id="start-difficult">Повторить проблемные слова</button></div></section>
  <section class="card"><label for="amount">Количество слов</label><select id="amount" style="width:100%;margin-top:8px"><option value="10">10 слов</option><option value="20">20 слов</option><option value="50">50 слов</option><option value="all" selected>Все слова</option></select><fieldset class="direction"><legend>Направление проверки</legend><label><input type="radio" name="direction" value="original-to-translation" checked> ${originalToTranslation}</label><label><input type="radio" name="direction" value="translation-to-original"> ${translationToOriginal}</label></fieldset><div class="review-actions"><button id="start">Начать повторение</button></div><p id="review-error" class="notice error"></p></section>`;
  document.querySelector("#start").onclick = () => start();
  document
    .querySelector("#amount")
    .insertAdjacentHTML(
      "afterend",
      '<label class="new-words-option"><input id="only-new-words" type="checkbox"> Только новые слова (ещё не повторялись)</label>',
    );
  document.querySelector("#start-difficult").onclick = () => startDifficult();
}
async function startDifficult() {
  try {
    const threshold = Number(
      document.querySelector("#difficult-threshold")?.value,
    );
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
      document.querySelector("#review-error").textContent =
        "Укажите процент от 0 до 100.";
      return;
    }
    const words = await api.difficultWords(threshold);
    if (!words.length) {
      document.querySelector("#review-error").textContent =
        "Нет слов с успешностью ниже выбранного процента.";
      return;
    }
    const difficultDirection = document.querySelector(
      'input[name="difficult-direction"]:checked',
    )?.value;
    await start(words, difficultDirection);
  } catch (e) {
    const error = root.querySelector("#review-error");
    if (error) error.textContent = e.message;
  }
}
async function start(custom, selectedDirection) {
  try {
    // A retry starts from the results screen, whose compact full-height layout
    // must not affect the regular review card.
    document.body.classList.remove("results-page");
    const onlyNewWords =
      !custom && document.querySelector("#only-new-words")?.checked;
    let words = custom || (await api.words());
    if (onlyNewWords) {
      const sessions = await api.sessions();
      const attemptedWordIds = new Set(
        sessions.flatMap((session) =>
          (session.results || []).map((result) => result.wordId),
        ),
      );
      words = words.filter((word) => !attemptedWordIds.has(word.id));
    }
    if (!words.length && onlyNewWords) {
      document.querySelector("#review-error").textContent =
        "Новых слов для повторения нет.";
      return;
    }
    if (!words.length) {
      document.querySelector("#review-error").textContent =
        "Сначала добавьте хотя бы одно слово в словарь.";
      return;
    }
    direction =
      selectedDirection ||
      document.querySelector('input[name="direction"]:checked')?.value ||
      direction;
    const value = document.querySelector("#amount")?.value || "all";
    deck = shuffle(words).slice(
      0,
      value === "all" ? words.length : Number(value),
    );
    position = 0;
    answers = [];
    revealed = false;
    renderCard();
  } catch (e) {
    const error = root.querySelector("#review-error");
    if (error) error.textContent = e.message;
    else
      root.innerHTML = `<section class="card"><p class="error">${escapeText(e.message)}</p><button onclick="location.reload()">Вернуться к настройкам</button></section>`;
  }
}
function renderCard() {
  const word = deck[position],
    card = labels(word),
    pct = (position / deck.length) * 100;
  root.innerHTML = `<div class="review-meta"><span>Слово ${position + 1} из ${deck.length}</span><span>Вспомнил: ${answers.filter((a) => a.isCorrect).length} · Не вспомнил: ${answers.filter((a) => !a.isCorrect).length}</span></div><div class="progress"><span style="width:${pct}%"></span></div><section class="card review-card"><div class="word-large">${escapeText(card.prompt)}</div><div id="translation" class="translation" hidden>${escapeText(card.answer)}</div><div id="actions" class="review-actions"><button id="show">Показать ответ</button></div></section>`;
  document.querySelector("#show").onclick = showTranslation;
}
function showTranslation() {
  revealed = true;
  document.querySelector("#translation").hidden = false;
  document.querySelector("#actions").innerHTML =
    '<button class="danger" id="bad">Не вспомнил</button><button class="success" id="good">Вспомнил</button>';
  document.querySelector("#bad").onclick = () => answer(false);
  document.querySelector("#good").onclick = () => answer(true);
}
async function answer(isCorrect) {
  if (!revealed) return;
  const word = deck[position];
  answers.push({
    wordId: word.id,
    original: word.original,
    translation: word.translation,
    isCorrect,
  });
  position++;
  revealed = false;
  if (position < deck.length) renderCard();
  else await finish();
}
function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
async function finish() {
  try {
    await api.addSession({ date: localDate(), direction, results: answers });
    const good = answers.filter((a) => a.isCorrect),
      bad = answers.filter((a) => !a.isCorrect),
      percent = Math.round((good.length / answers.length) * 100);
    document.body.classList.add("results-page");
    root.innerHTML = `<div class="results-summary"><h1>Результаты</h1><p class="lead">Проверено ${answers.length} · Вспомнил ${good.length} · Не вспомнил ${bad.length} · Успешность ${percent}%</p></div><div class="results-columns"><section class="card"><h2>Вспомнил</h2>${resultList(good, false)}</section><section class="card"><h2>Не вспомнил</h2>${resultList(bad, true)}</section></div><div class="review-actions"><button id="retry" ${bad.length ? "" : "disabled"}>Повторить ошибки</button><button class="secondary" id="again">Начать заново</button><a href="/statistics.html"><button class="secondary">Перейти к статистике</button></a></div>`;
    document.querySelector("#retry").onclick = () =>
      start(
        bad.map((item) => ({
          id: item.wordId,
          original: item.original,
          translation: item.translation,
        })),
      );
    document.querySelector("#again").onclick = () => setup();
  } catch (e) {
    root.innerHTML = `<section class="card"><p class="error">Не удалось сохранить результаты: ${escapeText(e.message)}</p><button onclick="location.reload()">Попробовать снова</button></section>`;
  }
}
function resultList(items, bad) {
  return items.length
    ? `<div class="result-list">${items.map((i) => `<div class="result-item ${bad ? "bad" : ""}"><strong>${escapeText(i.original)}</strong><br><span>${escapeText(i.translation)}</span></div>`).join("")}</div>`
    : '<p class="empty">Нет слов</p>';
}
document.addEventListener("keydown", (e) => {
  if (!deck.length || position >= deck.length) return;
  if (e.code === "Space") {
    e.preventDefault();
    if (!revealed) showTranslation();
  }
  if (revealed && e.key === "ArrowLeft") answer(false);
  if (revealed && e.key === "ArrowRight") answer(true);
});
function filteredReviewWords() {
  try {
    const stored = sessionStorage.getItem("filtered-review-words");
    sessionStorage.removeItem("filtered-review-words");
    const words = stored ? JSON.parse(stored) : null;
    return Array.isArray(words) &&
      words.every(
        (word) =>
          typeof word.id === "string" &&
          typeof word.original === "string" &&
          typeof word.translation === "string",
      )
      ? words
      : null;
  } catch {
    return null;
  }
}
function filteredReviewDirection() {
  const direction = sessionStorage.getItem("filtered-review-direction");
  sessionStorage.removeItem("filtered-review-direction");
  return direction === "original-to-translation" ||
    direction === "translation-to-original"
    ? direction
    : undefined;
}
setup();
const selectedWords = filteredReviewWords();
const selectedDirection = filteredReviewDirection();
if (selectedWords?.length) start(selectedWords, selectedDirection);
