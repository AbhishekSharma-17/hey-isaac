// What a message or a form would send, and to whom, as it stands on the screen.
const { isEngine, webAddress } = require("./address");
const { isSearch, messageBoxes, middle } = require("./facts");
const { isBox } = require("./risk");
const { named, said, saidWords } = require("./words");

/** The box one writes a message in: the lowest that isn’t a search. */
const messageBox = ({ controls }) =>
  controls
    .filter((c) => isBox(c) && c.role !== "password box" && !isSearch(c))
    .toSorted((a, b) => b.y - a.y)[0] ?? null;

/** Who a chat is with, as its window says it above the message box. */
function headerOf({ window, texts, controls }) {
  const box = messageBox({ controls });
  const top = (window.y ?? 0) + 130;
  const above = texts
    .filter((t) => t.y < top && (!box || middle(t).x >= box.x - 60))
    .toSorted((a, b) => a.y - b.y || a.x - b.x);
  return above[0]?.text ?? "";
}

const isTo = ({ name }) =>
  /^(?:to|cc|bcc|recipients?|an|à|para|destinatario)(?!\p{L})/iu.test(name);

const incomplete = {
  label: "Careful",
  value: "I couldn’t read the whole window, so something may be missing here.",
};

function createOutgoing({ textOf }) {
  /**
   * The full text, who gets it, and whether both are the user's own. Only a
   * real messenger or mail app can say who gets it. A page writes what it likes.
   */
  async function sent(facts, me, boxes) {
    const read = await Promise.all(
      (boxes ?? messageBoxes(facts).filter((c) => !isSearch(c))).map(
        async (c) => ({
          name: c.name,
          text: await textOf(c.ref, facts.app.pid),
        }),
      ),
    );
    const filled = read.filter((b) => b.text.trim());
    const content = filled.filter((b) => !isTo(b));
    const texts = content.map((b) => b.text);
    const chat = facts.app.kind === "messenger";
    const real = chat || facts.app.kind === "mail";
    const to =
      filled
        .filter(isTo)
        .map((b) => b.text)
        .join(", ") || (chat ? headerOf(facts) : "");
    const files = me.attached(facts);
    return {
      content:
        content.length === 1
          ? texts[0]
          : content.map((b) => `${b.name || "Text"}: ${b.text}`).join("\n") ||
            "I can’t read what would be sent.",
      receipt: [
        ...(real
          ? [{ label: "To", value: to || "I can’t read who gets it." }]
          : []),
        ...files,
        ...(facts.complete ? [] : [incomplete]),
      ],
      own:
        real &&
        facts.complete &&
        !files.length &&
        texts.length > 0 &&
        texts.every((t) => said(me.own, t)),
      named: real && named(me.own, to, texts.join(" ")),
    };
  }

  /**
   * Sending a form off. Free only for a search, on a site the user named or
   * opened, with nothing but the user's own words (SAF-6).
   */
  async function submit(facts, me, searches) {
    const site = webAddress(facts.page);
    if (site && searches.length && (isEngine(site) || me.knows(site))) {
      const typed = await Promise.all(
        searches.map((c) => textOf(c.ref, facts.app.pid)),
      );
      if (typed.every((t) => saidWords(me.spoken, t))) return { kinds: [] };
    }
    return {
      kinds: ["send"],
      target: site?.host ?? "a page whose address I can’t read",
      ...(await sent(facts, me, messageBoxes(facts))),
    };
  }
  return { sent, submit };
}

module.exports = { createOutgoing, headerOf, incomplete, messageBox };
