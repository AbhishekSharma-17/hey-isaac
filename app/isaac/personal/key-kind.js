// Whose key this is, seen from how it begins. Nothing is sent to find out, so a
// key never reaches the wrong company.
const kinds = [
  ["anthropic", /^sk-ant-/],
  ["openrouter", /^sk-or-/],
  ["openai", /^sk-(?:proj|svcacct|admin)-/],
  ["elevenlabs", /^sk_/],
  ["google", /^(?:AIza|AQ\.)/],
];

/** -> the id of the service, or undefined if the key doesn't tell. */
const keyKind = (key) =>
  kinds.find(([, pattern]) => pattern.test(key.trim()))?.[0];

module.exports = { keyKind };
