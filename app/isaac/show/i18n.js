// Isaac speaks English for now. A translation is one more table here, from the
// English text to the translated one, and a rule for it in language().
const translations = { __proto__: null };

function language(locale) {
  const id = String(locale).split(/[-_]/)[0].toLowerCase();
  return translations[id] ? id : "en";
}

function translate(locale, text, values = {}) {
  if (typeof text !== "string") return text;
  const messages = translations[locale];
  const message =
    messages && Object.hasOwn(messages, text) ? messages[text] : text;
  return message.replace(/\{([a-z]+)\}/g, (token, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : token,
  );
}

// Runs once on the shipped HTML, before provider data or model replies arrive.
// Text nodes are replaced without touching HTML, controls, or command values.
function translateDocument(doc, locale) {
  doc.documentElement.lang = locale;
  if (!Object.hasOwn(translations, locale)) return;
  const nodes = doc.createTreeWalker(doc.body, 4);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    if (node.parentElement?.closest("script, style")) continue;
    const key = node.data.trim().replace(/\s+/g, " ");
    const value = translate(locale, key);
    if (value !== key) node.data = value;
  }
  const attrs = ["title", "aria-label", "placeholder", "label"];
  for (const element of doc.querySelectorAll(
    "[title], [aria-label], [placeholder], optgroup[label]",
  )) {
    for (const attr of attrs) {
      if (element.hasAttribute(attr))
        element.setAttribute(
          attr,
          translate(locale, element.getAttribute(attr)),
        );
    }
  }
}

let uiLanguage = "en";
function tr(text, values) {
  return translate(uiLanguage, text, values);
}

function setUiLanguage(locale) {
  uiLanguage = language(locale);
  translateDocument(document, uiLanguage);
}

if (typeof module !== "undefined")
  module.exports = {
    language,
    translate,
    translateDocument,
    translations,
  };
