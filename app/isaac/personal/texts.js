// Every sentence goes through tr(text, values), Show's translation. Without one
// it stays English and only its gaps are filled.
const english = (text, values = {}) =>
  text.replace(/\{([a-z]+)\}/g, (gap, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : gap,
  );
/** “1 fact” or “3 facts”: count(tr, 3, "{n} fact", "{n} facts"). */
const count = (tr, n, one, many) => tr(n === 1 ? one : many, { n });

module.exports = { english, count };
