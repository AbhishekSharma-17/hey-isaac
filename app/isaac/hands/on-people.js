// Steps about people: find someone, open a chat, attach a file, send a message.
const { isSearch } = require("./facts");
const { fault, later } = require("./faults");
const { goToFolder } = require("./keys");
const { headerOf, incomplete, messageBox } = require("./outgoing");
const { isBox, money, passive, risks } = require("./risk");
const { named, plain, said } = require("./words");

const text = { type: "string", minLength: 1 };
// The whole name, because “Send money” is another button.
const sendButton =
  /^(?:send|senden|envoyer|enviar|invia|verzenden|发送|發送|送信|보내기|भेजें)(?: (?:message|now|nachricht|mensaje))?$/iu;
const attachButton =
  /attach|choose file|upload|add file|anh[aä]ng|datei(?:en)? (?:aus|hinzu|hoch)|joindre|adjuntar|allega|附件|添付|첨부|संलग्न/i;

/** Nothing but an amount, as in “Priya: €500”. */
const isBare = (rest) => !/\p{L}{2,}/u.test(rest);
const isPerson = (shown, name) => {
  const [a, b] = [plain(shown), plain(name)];
  return b !== "" && ` ${a} `.includes(` ${b} `);
};

function createOnPeople({ computer, handles, facts, write, memos }) {
  const { letOut, look, textOf } = facts;
  const here = (ctx, pid) => look({ step: {}, frameId: ctx.frameId, pid });

  /** Looks again until something is there, for about three seconds. */
  async function wait(get) {
    for (let i = 0; i < 10; i++) {
      const found = await get();
      if (found) return found;
      await later(300);
    }
    return null;
  }

  async function chatWith(ctx, name, touch) {
    const seen = await here(ctx);
    if (seen.app.kind !== "messenger")
      throw fault("failed", "This isn’t an app for messages.");
    const isOpen = (s) => messageBox(s) && isPerson(headerOf(s), name);
    if (isOpen(seen)) return { status: "done", via: "accessibility" };
    const { pid } = seen.app;
    // A chat is a row, or a button that begins with the name. “Call Priya” isn't.
    // What follows is the last message or, if it is short, what a button does.
    const begins = (c) => {
      const [all, start] = [plain(c.name), plain(name)];
      const rest = all.slice(start.length).trim();
      const [kinds, isShort] = [risks(rest), rest.split(" ").length <= 3];
      // After “Priya:” or “Priya,” somebody says something.
      const isSaid = /^[:,]/.test(c.name.trim().slice(name.trim().length));
      const isGrave = (kind) => ["pay", "delete"].includes(kind);
      const hasMoney = money.test(c.name);
      const acts = isSaid
        ? (hasMoney && (kinds.includes("pay") || isBare(rest))) ||
          (isShort && kinds.some(isGrave))
        : hasMoney || kinds.some((k) => isShort || isGrave(k));
      return `${all} `.startsWith(`${start} `) && !acts;
    };
    const rows = (s) =>
      s.controls.filter(
        (c) =>
          !isBox(c) &&
          isPerson(c.name, name) &&
          (passive.includes(c.role) || begins(c)),
      );
    let found = rows(seen);
    if (!found.length) {
      const search = seen.controls.find(isSearch);
      if (!search)
        throw fault("failed", "I don’t see a chat or a search here.");
      const typed = await write({
        box: search,
        text: name,
        app: seen.app,
        touch,
      });
      if (typed.status !== "done") return typed;
      found =
        (await wait(async () => {
          const now = rows(await here(ctx, pid));
          return now.length ? now : null;
        })) ?? [];
    }
    if (found.length > 1)
      throw fault("ambiguous", "Several chats have this name.");
    if (!found.length)
      throw fault("not_found", "I found no chat with this name.");
    const pressed = await touch("press", found[0].ref);
    const opened = await wait(async () => isOpen(await here(ctx, pid)));
    return opened
      ? { status: "done", via: "accessibility" }
      : {
          status: pressed.status === "unsure" ? "unsure" : "failed",
          message: "The chat didn’t open.",
        };
  }

  async function planMessage(ctx) {
    const { step, input, me } = ctx;
    if (!step.text?.trim()) throw fault("failed", "The text is missing.");
    const seen = await here(ctx, ctx.pid);
    if (seen.app.kind !== "messenger")
      throw fault("failed", "Open the chat first.");
    if (seen.window.modal)
      throw fault("failed", "A window is open there. Answer that first.");
    const box = messageBox(seen);
    const to = headerOf(seen);
    if (!box) throw fault("failed", "I don’t see where to write.");
    if (input.person) {
      const { label } = handles.get("person", input.person);
      if (!isPerson(to, label))
        throw fault("failed", `This isn’t the chat with ${label}.`);
    }
    const draft = await textOf(box.ref, seen.app.pid);
    if (draft.trim() && draft.trim() !== step.text.trim())
      throw fault(
        "failed",
        "Another text is already waiting there. Look at it.",
      );
    const files = me.attached(seen);
    return {
      kinds: ["send"],
      target: seen.app.name,
      content: step.text,
      receipt: [
        { label: "To", value: to || "I can’t read who gets it." },
        ...files,
        ...(seen.complete ? [] : [incomplete]),
      ],
      own: seen.complete && !files.length && said(me.own, step.text),
      named: named(me.own, to, step.text),
      seen,
      act: async ({ touch }) => {
        const { app } = seen;
        const written = await write({ box, text: step.text, app, touch });
        if (written.status !== "done")
          return {
            ...written,
            status: "failed",
            message:
              "I didn’t send it, because the text in the box isn’t right.",
          };
        // The last look before nothing can be taken back.
        const now = await here(ctx, app.pid);
        if (
          now.window.modal ||
          headerOf(now) !== to ||
          messageBox(now)?.ref !== box.ref
        )
          throw fault("stale", "Another chat is open now. Nothing was sent.");
        const send = now.controls.find(
          (c) => c.role === "button" && sendButton.test(plain(c.name)),
        );
        const focused = now.controls.find((c) => c.state?.focused);
        if (!send && focused?.ref !== box.ref) {
          const at = { kind: "click", ref: box.ref };
          const { status } = await touch("pointer", at);
          if (status === "unsure")
            throw fault("failed", "The cursor isn’t in that box.");
        }
        const result = send
          ? await touch("press", send.ref)
          : await touch("keys", "return", { app: app.pid });
        const gone =
          result.status === "done" &&
          (await wait(
            async () => (await textOf(box.ref, app.pid)) === "",
          ).catch(() => false));
        if (!gone)
          return {
            status: "unsure",
            via: result.via,
            message:
              "I pressed Send, but I can’t tell if the message went out.",
          };
        return { status: "done", via: result.via };
      },
    };
  }

  async function planFile(ctx) {
    const { path, label } = handles.get("file", ctx.input.file);
    const seen = await here(ctx, ctx.pid);
    // Somebody may have pressed the button already.
    const isThere = seen.window.choosing === "open";
    const buttons = seen.controls.filter(
      (c) =>
        !isBox(c) &&
        attachButton.test(c.name) &&
        risks(c.name).every((kind) => kind === "share"),
    );
    if (!isThere && buttons.length !== 1)
      throw fault(
        "failed",
        "I don’t see one button for files. Press the right one, and then use attach_file again while the window for choosing a file is open.",
      );
    const { app } = seen;
    const inDialog = async () => {
      const now = await here(ctx, app.pid);
      return now.window.modal ? now : null;
    };
    return {
      // A page has the file as soon as it is chosen. In an app for messages it
      // still has to be sent, and that question names the file.
      kinds:
        !isThere && !seen.web && ["messenger", "mail"].includes(app.kind)
          ? []
          : ["share"],
      target: label,
      content: path,
      receipt: isThere ? [] : [{ label: "Button", value: buttons[0].name }],
      seen,
      act: async ({ touch }) => {
        const keys = (chord) => touch("keys", chord, { app: app.pid });
        if (!isThere) await touch("press", buttons[0].ref);
        const first = await wait(inDialog);
        if (!first)
          throw fault("failed", "No window for choosing a file came up.");
        const parts = new Set(first.controls.map((c) => c.ref));
        const isSame = (now) => now?.controls.some((c) => parts.has(c.ref));
        await keys(goToFolder);
        await later(400);
        const focused = (await inDialog())?.controls.find(
          (c) => c.state?.focused,
        );
        if (!isBox(focused) || focused.role === "password box")
          throw fault("failed", "I can’t type the file’s place there.");
        const typed = await touch("type", path, { app: app.pid });
        // Half a path may be another file.
        if (typed.status !== "done")
          throw fault("failed", "I couldn’t type the file’s place completely.");
        // From here on it may be attached, whatever the window says later.
        memos.attach(seen, label);
        const unsure = (message) => ({ status: "unsure", message });
        try {
          await keys("return");
          await later(400);
          // An app is busy while its window closes, so one look without an answer says nothing.
          const after = () =>
            inDialog().then(
              (now) => ({ now }),
              () => null,
            );
          // Another window may ask something by now, and that isn't Isaac's to answer.
          const next = await wait(async () => {
            const seen = await after();
            // “Open” is grey until the folder is loaded, and then Enter does nothing.
            const isGrey = (c) => c.default && c.state?.disabled;
            return seen?.now?.controls.some(isGrey) ? null : seen;
          });
          if (isSame(next?.now)) await keys("return");
          return (await wait(async () => (await after())?.now === null))
            ? { status: "done", via: "input" }
            : unsure("Another window is still open there.");
        } catch {
          return unsure("The file may be attached, but I can’t tell.");
        }
      },
    };
  }

  const list = [
    {
      name: "find_person",
      description: "Find someone in the contacts by name.",
      input: { name: text },
      required: ["name"],
      risk: 0,
      lock: "none",
      plan: async ({ input: { name } }) => ({
        kinds: [],
        act: async () => {
          const from = Date.now();
          const people = await computer.people.find(name);
          await letOut(
            null,
            from,
            people.map((p) => p.name),
          );
          const results = people.map((p) =>
            handles.keep("person", p.name, p, (a, b) => a.id === b.id),
          );
          return results.length
            ? { status: "done", via: "system", data: { results } }
            : {
                status: "failed",
                message: "Nobody in the contacts has this name.",
              };
        },
      }),
    },
    {
      name: "open_chat",
      description:
        "Open the chat with a person that find_person found, in the messaging app in front.",
      input: { person: text },
      required: ["person"],
      risk: 1,
      lock: "screen",
      plan: async (ctx) => {
        const { label } = handles.get("person", ctx.input.person);
        return {
          kinds: [],
          again: true,
          act: ({ touch }) => chatWith(ctx, label, touch),
        };
      },
    },
    {
      name: "attach_file",
      description:
        "Attach a file that find_files found to the message or page in front. If several buttons could take it, press the right one first: this also works in the window for choosing a file that opens then.",
      input: { file: text },
      required: ["file"],
      risk: 2,
      lock: "screen",
      plan: planFile,
    },
    {
      name: "send_message",
      description:
        "Send text in the chat that is open. person: who it must be, from find_person.",
      input: { person: text },
      risk: "ask",
      lock: "screen",
      plan: planMessage,
    },
  ];
  return { list };
}

module.exports = { createOnPeople };
