// One question to one chat model, whatever its service's format is.
const { Failure } = require("./failure");
const { mustAct, thinking } = require("./models");
const { plainRule, fromPlain } = require("./format");
const formats = {
  anthropic: require("./anthropic").ask,
  chat: require("./chat").ask,
  responses: require("./responses").ask,
};

/**
 * ask({ request, line, model, level, system, history, text, picture, tools, plain, signal, silence, onText })
 * history: the conversation so far. It stands before the text, where services can cache it.
 * `line` is a connection from keyring.js with its key. plain: the model has no tools.
 * -> { text, calls: [{ name, input }], usage }, where usage is true if nobody said it.
 */
async function ask({ line, level, tools = [], plain, onText, ...rest }) {
  const answer = await formats[line.format]({
    ...rest,
    ...line,
    service: line.name,
    think: rest.think ?? thinking(line.id, rest.model, level),
    system:
      plain && tools.length ? [...rest.system, plainRule(tools)] : rest.system,
    tools: plain ? [] : tools,
    must: mustAct(line.id, rest.model, level),
    // What a model without tools writes is JSON and not for reading.
    onText: plain && tools.length ? undefined : onText,
  });
  const calls = answer.calls.map(({ name, json }) => {
    try {
      return { name, input: JSON.parse(json || "{}") };
    } catch {
      throw new Failure("unreadable", line.name, answer.usage);
    }
  });
  return plain && tools.length
    ? fromPlain({ ...answer, calls })
    : { ...answer, calls };
}

module.exports = { ask };
