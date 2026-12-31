// Speech past the monthly limit (CST-3). Ear can read every sentence on this
// computer, so nobody waits for the answer: until there is one, nothing is sent.

/**
 * speechLimit({ ask, day }) -> maySend(name): may this sentence go to that service?
 * ask(question) of the gate, without what it says about the money. null: nobody
 * could choose, because another question was there. day() -> today.
 */
function speechLimit({ ask, day }) {
  // is: "open" while the question is there, then what was answered to it
  let last = {};
  return function maySend(name) {
    if (last.day !== day()) last = { day: day() };
    const { is } = last;
    if (is === "once") last.is = null; // that was this sentence
    if (is) return is === "once" || is === "today";
    const mine = last;
    mine.is = "open";
    ask({
      content: `Your monthly limit is reached, so Isaac now reads your voice on this computer. Send what you say next to ${name} again? You can also raise the limit in Settings, under Costs.`,
      offers: ["today"],
    }).then(
      (given) => {
        // Who doesn't answer or presses Stop has said no, like anywhere else.
        mine.is = given && (given.answer === "yes" ? given.lasts : "no");
      },
      (error) => {
        mine.is = "no";
        console.error("The question about the limit failed:", error);
      },
    );
    return false;
  };
}

module.exports = { speechLimit };
