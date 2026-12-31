// The clipboard. On X11 it belongs to the app that copied, and everyone asks that
// app. Isaac keeps its own text ready the same way, so it knows when an app took it.
const { pause } = require("./input");
const { bytes, fault, pack, request } = require("./x11");

const longest = 200_000;
const most = 256 << 20; // what can be kept to put it back later
const chunk = 200_000;
const SECRET = "x-kde-passwordManagerHint";
const TEXTS = ["UTF8_STRING", "text/plain;charset=utf-8", "STRING"];

async function createClipboard(x, { screen, apps }) {
  const fixes = await x.extension("XFIXES");
  await x.ask(request(fixes.major, 0, "4 4", 5, 0));
  const names = [
    ...["CLIPBOARD", "TARGETS", "TIMESTAMP", "MULTIPLE", "SAVE_TARGETS"],
    ...["INCR", "ATOM", "INTEGER", "ISAAC", SECRET, "text/uri-list", ...TEXTS],
  ];
  const atom = Object.fromEntries(
    await Promise.all(names.map(async (n) => [n, await x.atom(n)])),
  );
  const { CLIPBOARD, TARGETS, INCR } = atom;
  const me = x.id();
  x.send(
    pack(
      1,
      0,
      bytes(
        "4 4 -2 -2 2 2 2 2 4 4 4",
        me,
        x.root,
        -9,
        -9,
        1,
        1,
        0,
        2,
        0,
        0x800,
        0x400000,
      ),
    ),
  );
  x.send(request(fixes.major, 2, "4 4 4", me, CLIPBOARD, 1));
  await x.done();

  let count = 0; // how often somebody copied
  let from = null; // who, since Isaac looks: { bundle, isSecret }
  let mine = null; // what Isaac offers: { data: Map(atom -> { type, format, value }), taken }
  const waiting = []; // for answers and pieces: { is(event), resolve }
  const sending = new Map(); // window:property -> the rest of a long text

  const once = (is, ms) =>
    new Promise((resolve, reject) => {
      const one = { is, resolve };
      waiting.push(one);
      one.timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(one), 1);
        reject(fault("timeout", "the app that copied did not answer"));
      }, ms);
    });

  /** Gives what Isaac offers to an app that asks. */
  function give(event) {
    const [requestor, , target, asked] = [12, 16, 20, 24].map((at) =>
      event.readUInt32LE(at),
    );
    const property = asked || target;
    const held = mine?.data.get(target);
    const answer = (isDone) => {
      const note = Buffer.alloc(32);
      note[0] = 31;
      event.copy(note, 4, 4, 8);
      [requestor, CLIPBOARD, target, isDone ? property : 0].forEach((v, i) =>
        note.writeUInt32LE(v, 8 + i * 4),
      );
      x.send(pack(25, 0, bytes("4 4", requestor, 0), note));
    };
    if (target === TARGETS && mine) {
      put(
        requestor,
        property,
        atom.ATOM,
        32,
        numbers([TARGETS, ...mine.data.keys()]),
      );
      return answer(true);
    }
    if (!held) return answer(false);
    if (target !== atom[SECRET]) mine.taken = true;
    if (held.value.length <= chunk) {
      put(requestor, property, held.type, held.format, held.value);
      return answer(true);
    }
    // Long ones go piece by piece, as fast as the app reads.
    x.send(request(2, 0, "4 4 4", requestor, 0x800, 0x400000));
    sending.set(`${requestor}:${property}`, { ...held, at: 0 });
    put(requestor, property, INCR, 32, numbers([held.value.length]));
    answer(true);
  }
  function more(window, property) {
    const rest = sending.get(`${window}:${property}`);
    if (!rest) return;
    const piece = rest.value.subarray(rest.at, rest.at + chunk);
    rest.at += piece.length;
    put(window, property, rest.type, rest.format, piece);
    if (!piece.length) sending.delete(`${window}:${property}`);
  }
  const numbers = (list) => {
    const all = Buffer.alloc(list.length * 4);
    list.forEach((n, i) => all.writeUInt32LE(n >>> 0, i * 4));
    return all;
  };
  const put = (window, property, type, format, value) =>
    x.send(
      pack(
        18,
        0,
        bytes(
          "4 4 4 1 x x x 4",
          window,
          property,
          type,
          format,
          (value.length * 8) / format,
        ),
        value,
      ),
    );

  x.on((event) => {
    const kind = event[0] & 127;
    for (const one of [...waiting])
      if (one.is(kind, event)) {
        clearTimeout(one.timer);
        waiting.splice(waiting.indexOf(one), 1);
        one.resolve(event);
      }
    if (kind === 30 && event.readUInt32LE(8) === me) give(event);
    else if (kind === 29 && event.readUInt32LE(12) === CLIPBOARD) mine = null;
    else if (kind === 28 && event[16] === 1)
      more(event.readUInt32LE(4), event.readUInt32LE(8));
    else if (kind === fixes.event) {
      count++;
      const owner = event.readUInt32LE(8);
      if (owner === me) return;
      const now = (from = { bundle: null, isSecret: null });
      void whose(owner).then(
        (found) => Object.assign(now, found),
        () => {},
      );
    }
  });
  async function whose(owner) {
    const pid = owner && (await screen.pidOf(owner));
    if (!pid) return {};
    const [app, isSecret] = await Promise.all([
      apps.about(pid),
      apps.isPrivate(pid),
    ]);
    return { bundle: app.bundle, isSecret };
  }

  /** What is on it in this form, or null: { type, format, value }. */
  async function ask(target, ms = 1500) {
    x.send(request(19, 0, "4 4", me, atom.ISAAC));
    const answer = once(
      (kind, e) =>
        kind === 31 &&
        e.readUInt32LE(8) === me &&
        e.readUInt32LE(16) === target,
      ms,
    );
    x.send(request(24, 0, "4 4 4 4 4", me, CLIPBOARD, target, atom.ISAAC, 0));
    if (!(await answer).readUInt32LE(20)) return null;
    const isNext = (kind, e) =>
      kind === 28 &&
      e.readUInt32LE(4) === me &&
      e.readUInt32LE(8) === atom.ISAAC &&
      e[16] === 0;
    let next = once(isNext, ms);
    next.catch(() => {});
    const first = await x.property(me, atom.ISAAC, { remove: true });
    if (first?.type !== INCR) return first;
    const pieces = [];
    let sum = 0;
    for (;;) {
      await next;
      next = once(isNext, ms);
      next.catch(() => {});
      const piece = await x.property(me, atom.ISAAC, { remove: true });
      if (!piece?.value.length) break;
      pieces.push(piece);
      sum += piece.value.length;
      if (sum > most) throw fault("refused", "the clipboard holds too much");
    }
    return pieces.length
      ? { ...pieces[0], value: Buffer.concat(pieces.map((p) => p.value)) }
      : null;
  }
  let line = Promise.resolve();
  /** One after the other, because all answers come in the same place. */
  const alone = (work) => {
    const mine = line.then(work);
    line = mine.catch(() => {});
    return mine;
  };
  async function owner() {
    return (await x.ask(request(23, 0, "4", CLIPBOARD))).readUInt32LE(8);
  }
  async function targets() {
    if (!(await owner())) return [];
    const found = await ask(TARGETS);
    if (found?.format !== 32) return [];
    return Array.from({ length: found.value.length / 4 }, (_, i) =>
      found.value.readUInt32LE(i * 4),
    );
  }
  /** Marked as secret, or copied from a password manager. */
  async function isSecret(offered) {
    if (from?.isSecret) return true;
    const window = await owner();
    if (window && window !== me && (await whose(window)).isSecret) return true;
    return offered.includes(atom[SECRET]);
  }
  async function textOf(offered) {
    const target = TEXTS.map((n) => atom[n]).find((t) => offered.includes(t));
    const found = target && (await ask(target));
    if (!found) return null;
    return found.value.toString(target === atom.STRING ? "latin1" : "utf8");
  }
  const answer = (text, list) => ({
    text: text == null ? null : [...text.slice(0, longest)].join(""),
    whole: (text?.length ?? 0) <= longest,
    files: list
      .split(/\r?\n/)
      .filter((line) => line.startsWith("file://"))
      .map((line) => decodeURIComponent(new URL(line).pathname)),
  });
  async function read() {
    // While Isaac pastes, its own text lies there. The user's is what counts.
    if (mine?.kept) return fromKept(mine.kept);
    return alone(async () => {
      const offered = await targets();
      if (await isSecret(offered))
        throw fault("refused", "the clipboard holds something secret");
      const list = offered.includes(atom["text/uri-list"])
        ? (await ask(atom["text/uri-list"]))?.value.toString("utf8")
        : null;
      return answer(await textOf(offered), list ?? "");
    });
  }
  function fromKept(kept) {
    const of = (name) => kept.get(atom[name])?.value;
    const text =
      (of("UTF8_STRING") ?? of(TEXTS[1]))?.toString("utf8") ??
      of("STRING")?.toString("latin1");
    return answer(text, of("text/uri-list")?.toString("utf8") ?? "");
  }

  async function offer(data, kept) {
    const next = { data, kept, taken: false };
    mine = next;
    x.send(request(22, 0, "4 4 4", me, CLIPBOARD, 0));
    await x.done();
    if ((await owner()) !== me)
      throw fault("failed", "the clipboard did not take it");
    return next;
  }
  const asText = (text) =>
    new Map(
      TEXTS.slice(0, 2).map((name) => [
        atom[name],
        { type: atom[name], format: 8, value: Buffer.from(text) },
      ]),
    );
  async function write(call, text) {
    if (typeof text !== "string")
      throw fault("bad_request", "'text' is missing");
    call.mayAct();
    call.sent = true;
    await alone(() => offer(asText(text), null));
    from = null;
    return { status: "done", via: "system" };
  }

  /** Everything the user has on it, so that it can come back whole. */
  async function keep() {
    const offered = await targets();
    if (await isSecret(offered))
      throw fault(
        "refused",
        "the clipboard holds something secret, so Isaac leaves it alone",
      );
    const kept = new Map();
    const skipped = ["TARGETS", "TIMESTAMP", "MULTIPLE", "SAVE_TARGETS"].map(
      (n) => atom[n],
    );
    let sum = 0;
    for (const target of offered) {
      if (skipped.includes(target)) continue;
      const found = await ask(target).catch(() => null);
      if (!found) continue;
      sum += found.value.length;
      if (sum > most)
        throw fault(
          "refused",
          "the clipboard holds too much to put it back afterwards",
        );
      kept.set(target, found);
    }
    return kept;
  }
  /**
   * Puts `text` on the clipboard while `press` pastes it, and then the user's own
   * back. Too early, and a slow app would paste the user's own into the box.
   */
  const lend = (call, text, { press, landed }) =>
    alone(async () => {
      const kept = mine ? (mine.kept ?? mine.data) : await keep();
      const before = count;
      call.mayAct();
      if (count !== before)
        throw fault("not_available", "something was copied at the same moment");
      const paper = await offer(
        // Clipboard managers leave alone what is marked like this.
        new Map([
          ...asText(text),
          [
            atom[SECRET],
            { type: atom.STRING, format: 8, value: Buffer.from("secret") },
          ],
        ]),
        kept,
      );
      const giveBack = async () => {
        if (mine !== paper) return; // somebody copied something meanwhile
        if (kept.size) return void (await offer(kept, null));
        mine = null;
        x.send(request(22, 0, "4 4 4", 0, CLIPBOARD, 0));
      };
      try {
        await press();
      } catch (error) {
        await giveBack();
        throw error;
      }
      const end = performance.now() + Math.min(3000, call.left() - 300);
      let since = null;
      while (performance.now() < end && !call.isStopped()) {
        await pause(20);
        if (paper.taken) since ??= performance.now();
        // Another program may have looked, so the text itself is the better sign.
        if (
          since != null &&
          ((await landed()) || performance.now() - since > 1500)
        )
          break;
      }
      const isIn = since != null || call.isStopped();
      if (isIn) return giveBack();
      setTimeout(() => void giveBack().catch(() => {}), 10_000);
      throw fault("timeout", "the app has not taken the text yet");
    });

  async function info() {
    const isHidden = mine
      ? false
      : await alone(async () => isSecret(await targets()));
    return { secret: isHidden, copiedFrom: from?.bundle ?? null, count };
  }
  return { info, lend, read, write };
}

module.exports = { createClipboard };
