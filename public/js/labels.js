const dictionaryLabels = Object.freeze({
  original: "Эсперанто", // 'Изучаемый язык'
  originalLower: "эсперанто", // 'изучаемый язык'
  originalPrepositional: "эсперанто", //"изучаемом языке"
  translation: "Русский", // "Перевод"
  translationLower: "русский", // "перевод"
});

if (typeof module !== "undefined") module.exports = dictionaryLabels;
else globalThis.dictionaryLabels = dictionaryLabels;
