// A pretend AI service for the whole app. `answers` says what it answers to each
// round with the user's words in it.
const { answerFor } = require("../brains/services");
const { wordsIn } = require("../ear/voice");

function services() {
  const net = {
    calls: [],
    sounds: [], // the addresses that got a sentence as sound
    /** (body, round) -> a value for answerFor(), or a promise. */
    answer: () => ({ text: "Nothing to say." }),
    async request(url, { body, signal } = {}) {
      if (body instanceof FormData) {
        net.sounds.push(url);
        const text = wordsIn(await body.get("file").arrayBuffer());
        return Response.json({ text: text && text + "." });
      }
      if (typeof body !== "string")
        return Response.json({ data: [{ id: "claude-opus-5" }] });
      const asked = JSON.parse(body);
      const text = JSON.stringify(asked.messages);
      // text: this round. all: with what is the same in every round.
      net.calls.push({ url, text, all: body });
      // Questions with fixed answers go without one here, so Tasks asks nobody.
      if (!asked.stream) return new Response("{}", { status: 500 });
      const answer = await net.answer(text, signal);
      signal?.throwIfAborted();
      return answerFor(url, answer);
    },
  };
  return net;
}

module.exports = { services };
