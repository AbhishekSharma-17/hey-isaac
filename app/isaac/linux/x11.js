// A small connection to this computer's X server. Windows, keys, the mouse, the
// clipboard and pictures all go over it, and many questions can be under way at
// once. The way in, with its cookie, is from Opensky.
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { readFile } = require("node:fs/promises");

const padded = (buffer) =>
  Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4)]);
const cookieName = "MIT-MAGIC-COOKIE-1";
const fault = (code, message) => Object.assign(Error(message), { code });

// Only a server on this computer.
const displayOf = (name) => /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(name ?? "")?.[1];

// The proof that this user may talk to that display, as xdotool uses it.
function cookieFor(file, display, host) {
  let at = 0,
    found = null;
  const field = () => {
    const from = at + 2;
    at = from + file.readUInt16BE(at);
    if (at > file.length) throw RangeError("Incomplete file");
    return file.subarray(from, at);
  };
  while (at + 2 <= file.length) {
    const family = file.readUInt16BE(at);
    at += 2;
    const [address, number, name, data] = [field(), field(), field(), field()];
    if (name.toString() !== cookieName) continue;
    if (number.length && number.toString() !== display) continue;
    // Any host, or this one by its name. It can have had another name before.
    if (family === 0xffff || address.toString() === host) return data;
    if (family === 256) found ??= data;
  }
  return found;
}

/** Numbers as bytes: bytes("4 2 -2 1 x", …values), where x is a gap of one byte. */
function bytes(sizes, ...values) {
  const parts = sizes.split(" ").filter(Boolean);
  const body = Buffer.alloc(
    parts.reduce((sum, s) => sum + (s === "x" ? 1 : Math.abs(Number(s))), 0),
  );
  let at = 0;
  for (const size of parts) {
    if (size === "x") at++;
    else {
      const count = Math.abs(Number(size));
      const value = values.shift();
      if (size[0] === "-") body.writeIntLE(value, at, count);
      else body.writeUIntLE(value, at, count);
      at += count;
    }
  }
  return body;
}
const request = (code, extra, sizes = "", ...values) =>
  pack(code, extra, bytes(sizes, ...values));
function pack(code, extra, ...bodies) {
  const body = padded(Buffer.concat(bodies));
  const units = 1 + body.length / 4;
  // Longer ones have their length in a field of its own.
  const head = Buffer.alloc(units > 0xffff ? 8 : 4);
  head[0] = code;
  head[1] = extra;
  if (units > 0xffff) head.writeUInt32LE(units + 1, 4);
  else head.writeUInt16LE(units, 2);
  return Buffer.concat([head, body]);
}

/** Everything that comes from the server, cut into its messages. */
function createReader({ onHello, onMessage }) {
  let pieces = [];
  let have = 0;
  let need = 8;
  let greeted = false;
  const sizeOf = (data) => {
    if (!greeted) return data.length < 8 ? 8 : 8 + data.readUInt16LE(6) * 4;
    if (data.length < 32) return 32;
    const isLong = data[0] === 1 || (data[0] & 127) === 35;
    return 32 + (isLong ? data.readUInt32LE(4) * 4 : 0);
  };
  return (more) => {
    pieces.push(more);
    have += more.length;
    // A picture comes in many pieces. Joining them only once keeps it fast.
    if (have < need) return;
    let data = Buffer.concat(pieces);
    while ((need = sizeOf(data)) <= data.length) {
      const message = data.subarray(0, need);
      data = data.subarray(need);
      if (greeted) onMessage(message);
      else {
        greeted = true;
        onHello(message);
      }
    }
    pieces = [data];
    have = data.length;
  };
}

async function openX11({
  env = process.env,
  connect = (display) => net.connect("/tmp/.X11-unix/X" + display),
  limitMs = 2000,
} = {}) {
  const display = displayOf(env.DISPLAY);
  if (!display) throw fault("not_available", "There is no X11 screen here.");
  const file = env.XAUTHORITY || path.join(os.homedir(), ".Xauthority");
  let cookie = null;
  try {
    cookie = cookieFor(await readFile(file), display, os.hostname());
  } catch {
    // Some servers need none.
  }
  const socket = connect(display);
  const waiting = []; // the questions, in the order in which they are answered
  const listeners = new Set();
  const closing = new Set();
  const hello = Promise.withResolvers();
  let sent = 0;
  let isOpen = true;

  function close(
    error = fault("gone", "The connection to the screen is gone"),
  ) {
    if (!isOpen) return;
    isOpen = false;
    socket.destroy();
    hello.reject(error);
    for (const { reject, timer } of waiting.splice(0)) {
      clearTimeout(timer);
      reject(error);
    }
    for (const told of closing) told();
  }
  const read = createReader({
    onHello: (welcome) =>
      welcome[0] === 1
        ? hello.resolve(welcome)
        : hello.reject(Error("The X server refused.")),
    onMessage(message) {
      if (message[0] > 1) {
        for (const told of [...listeners]) told(message);
        return;
      }
      const number = message.readUInt16LE(2);
      // The server answers in order. What comes before it had no answer.
      const at = waiting.findIndex((w) => (w.number & 0xffff) === number);
      if (at < 0) return;
      const [{ resolve, reject, timer }] = waiting.splice(at, 1);
      clearTimeout(timer);
      if (message[0] === 1) resolve(message);
      else
        reject(
          Object.assign(fault("x11", `The X server says no (${message[1]}).`), {
            number: message[1],
          }),
        );
    },
  });
  socket.on("data", (more) => {
    try {
      read(more);
    } catch (error) {
      close(error);
    }
  });
  socket.on("error", () => close());
  socket.on("close", () => close());

  function send(message) {
    if (!isOpen) throw fault("gone", "The connection to the screen is gone");
    socket.write(message);
    return ++sent;
  }
  /** The answer to a question, or an error. */
  const ask = (question, ms = limitMs) =>
    new Promise((resolve, reject) => {
      const number = send(question);
      const one = { number, resolve, reject };
      one.timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(one), 1);
        reject(fault("timeout", "The screen did not answer."));
      }, ms);
      waiting.push(one);
    });
  /** Resolves once the server has done everything that was sent before. */
  const done = () => ask(request(43, 0));
  /** For a request without an answer: rejects if the server didn't take it. */
  function check(message) {
    const { promise, resolve, reject } = Promise.withResolvers();
    waiting.push({ number: send(message), resolve, reject });
    const mine = waiting.at(-1);
    done().then(() => {
      const at = waiting.indexOf(mine);
      if (at >= 0) waiting.splice(at, 1);
      resolve();
    }, reject);
    return promise;
  }

  const timer = setTimeout(() => close(Error("Too slow")), limitMs);
  let welcome;
  try {
    const name = Buffer.from(cookie ? cookieName : "");
    const greeting = Buffer.alloc(12);
    greeting.write("l");
    greeting.writeUInt16LE(11, 2);
    greeting.writeUInt16LE(name.length, 6);
    greeting.writeUInt16LE(cookie?.length ?? 0, 8);
    socket.write(
      Buffer.concat([
        greeting,
        padded(name),
        padded(cookie ?? Buffer.alloc(0)),
      ]),
    );
    welcome = await hello.promise;
  } catch (error) {
    close(error);
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const vendor = Math.ceil(welcome.readUInt16LE(24) / 4) * 4;
  const screen = 40 + vendor + welcome[29] * 8;

  const atoms = new Map();
  const names = new Map();
  let lastId = 0;
  const x = {
    root: welcome.readUInt32LE(screen),
    width: welcome.readUInt16LE(screen + 20),
    height: welcome.readUInt16LE(screen + 22),
    depth: welcome[screen + 38],
    keys: [welcome[34], welcome[35]], // the numbers its keys can have
    id: () => (welcome.readUInt32LE(12) | ++lastId) >>> 0,
    send,
    ask,
    done,
    check,
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onClose: (told) => closing.add(told),
    isOpen: () => isOpen,
    close: () => close(),
    unref: () => socket.unref?.(),
    async atom(name) {
      if (!atoms.has(name)) {
        const text = Buffer.from(name);
        const reply = await ask(
          pack(16, 0, Buffer.from([text.length, 0, 0, 0]), text),
        );
        atoms.set(name, reply.readUInt32LE(8));
        names.set(reply.readUInt32LE(8), name);
      }
      return atoms.get(name);
    },
    async nameOf(atom) {
      if (!names.has(atom)) {
        const reply = await ask(request(17, 0, "4", atom));
        const length = reply.readUInt16LE(8);
        names.set(atom, reply.toString("latin1", 32, 32 + length));
      }
      return names.get(atom);
    },
    /** { major, event }. Throws if this server doesn't have it. */
    async extension(name) {
      const text = Buffer.from(name);
      const reply = await ask(
        pack(98, 0, Buffer.from([text.length, 0, 0, 0]), text),
      );
      if (!reply[8])
        throw fault("not_available", `This screen has no ${name}.`);
      return { major: reply[9], event: reply[10] };
    },
    /** { type, format, value } of a window's property, or null. */
    async property(window, name, { remove = false } = {}) {
      const atom = typeof name === "number" ? name : await x.atom(name);
      const read = (longest) =>
        ask(
          request(20, remove ? 1 : 0, "4 4 4 4 4", window, atom, 0, 0, longest),
        );
      const reply = await read(0x1000000);
      const format = reply[1];
      if (!format) return null;
      const count = reply.readUInt32LE(16);
      return {
        type: reply.readUInt32LE(8),
        format,
        value: reply.subarray(32, 32 + (count * format) / 8),
      };
    },
    /** The whole numbers in a property, or []. */
    async numbers(window, name) {
      const found = await x.property(window, name);
      if (found?.format !== 32) return [];
      return Array.from({ length: found.value.length / 4 }, (_, i) =>
        found.value.readUInt32LE(i * 4),
      );
    },
    async text(window, name) {
      const found = await x.property(window, name);
      return found?.format === 8 ? found.value.toString("utf8") : null;
    },
  };
  x.send(pack((await x.extension("BIG-REQUESTS")).major, 0));
  return x;
}

module.exports = { bytes, cookieFor, displayOf, fault, openX11, pack, request };
