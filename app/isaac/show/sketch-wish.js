// Did the person ask for a sketch (SHW-11)? A rule in words, because the code
// decides that and not a model. English only, like yes-and-no.js.
const { bare } = require("../yes-and-no");

const thing = "(?:sketch|doodle|scribble)";
const kind =
  "(?:(?:quick|rough|little|small|simple|tiny|fast|loose|nice|cute|funny|free ?hand|hand drawn) )*";
// Sketch is also an app, and Doodle makes polls.
const noName =
  "\\b(?! (?:apps?|files?|folders?|polls?|links?|tools?|modes?|is|isnt|was|has|wont|doesnt)\\b)";
const alone = `${noName}(?! (?:and|or)\\b)`; // “Sketch and Figma are open”
// It must be an order to Isaac: “tell Priya to sketch it” is none.
const begin =
  "^(?:(?:hey|ok|okay|now|then|and|so|also|instead|isaac|please|just|quickly|maybe|lets|no|yes|why dont you|why not|can you|could you|would you|will you|(?:i want|i need|id like|id love) you to) )*";
const later = "\\b(?:and|then) (?:(?:please|just|quickly|also) )*";
const order = `(?:${begin}|${later})`;

const wishes = [
  `${begin}${thing}${alone}`,
  `${begin}mind (?:sketch|doodl|scribbl)ing${noName}`,
  `${later}${thing}${alone}(?! for\\b) `, // “open Figma and Sketch” is no order
  `${order}(?:draw|make|do|give|show|explain|mind (?:drawing|making|doing|giving))\\b.* (?:a|an|another|some|one) ${kind}${thing}(?:e?s)?${noName}`,
  `${begin}(?:(?:i want|i need|id like|id love) )?(?:a|an|another) ${kind}${thing}${noName}`,
  `${order}draw\\b.* (?:free ?hand|by hand)${noName}`,
  `${begin}free ?hand${noName} `,
].map((rule) => RegExp(rule));
const refusals = [
  "(?<!\\bwhy )\\b(?:dont|not|never|without) (?:(?!(?:and|then) )\\S+ )*(?:sketch|doodl|scribbl|free ?hand)",
  `\\bno (?:more )?${kind}${thing}(?:e?s)?(?: please)?$`,
  "\\bstop (?:sketching|doodling|scribbling)\\b",
].map((rule) => RegExp(rule));

/** texts: the request, then the corrections. The last word on it counts. */
function asksForSketch(texts) {
  let wish = false;
  for (const text of texts)
    // Words in quotes are to be typed or found, not to be done.
    for (const part of text
      .replace(/["“][^"”]*["”]/g, " x ")
      .split(/[.,;!?\n]/)) {
      const said = bare(part);
      if (refusals.some((r) => r.test(said))) wish = false;
      else if (wishes.some((r) => r.test(said))) wish = true;
    }
  return wish;
}

module.exports = { asksForSketch };
