// Is this more than one clear step? Then the stronger model has it from the start.
// The decision model says it better (sort.js). This is for when there is none, or it is late.
// It only saves the quick model's round: that one hands over what is too much for
// it. So other languages lose a second and nothing else.
const { plain } = require("./control");

const LONG = 14; // words
const wants =
  /\b(?:compare|comparison|versus|vs|difference|find out|look (?:up|into|for)|search|research|summar\w+|read|check|explain|analy\w+|why|who|whom|whose|how|when|where|which|tell me|list|collect|gather|plan|write|draft|reply|answer|respond|message|email|mail|book|order|buy|fill|organi[sz]e|sort|rename|every|each|all|until|discuss\w*|conversation|chat|details?|remove|drag|move|dock|task ?bar)\b/;
const joins = /\b(?:and|then|after that|also|but)\b/;

function isJob(text) {
  const words = plain(text);
  return (
    wants.test(words) || joins.test(words) || words.split(" ").length > LONG
  );
}

module.exports = { isJob };
