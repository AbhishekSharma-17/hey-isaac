// One question to the Deep model for words about words: no picture, no actions
// and nothing that Isaac knows about the user. For wording a recording (REC-4).
const { ask } = require("./ask");

const patience = 60_000; // how long it may say nothing

/** writing({ request, resolve, spent }) -> write({ system, text, playbookId }, { signal }) */
const writing = ({ request, resolve, spent }) =>
  async function write({ system, text, playbookId }, { signal } = {}) {
    const { line, model, level } = await resolve("deep", { playbookId });
    const bill = (usage) =>
      spent({ line, model, role: "deep", playbookId }, usage);
    try {
      const answer = await ask({
        request,
        line,
        model,
        level,
        system: [system],
        text,
        signal,
        silence: patience,
      });
      bill(answer.usage);
      return answer.text;
    } catch (error) {
      if (error.usage) bill(error.usage);
      // From now on writer() names who comes next. Nobody else gets the list
      // before the user has read that.
      if (error.code === "plan_limit")
        await resolve("deep", { playbookId }, error);
      throw error;
    }
  };

module.exports = { writing };
