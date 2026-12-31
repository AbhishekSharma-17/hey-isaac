// A small D-Bus client: calls, answers and signals over the user's own socket.
// Accessibility, media keys and notifications of a Linux desktop all speak it, and
// many questions can be under way at once, which makes reading a window fast.
const net = require("node:net");

const LONGEST = 32 * 2 ** 20; // one message. The standard allows 128 MB
const aligned = { y: 1, g: 1, v: 1, n: 2, q: 2, b: 4, i: 4, u: 4, s: 4, o: 4 };
Object.assign(aligned, { a: 4, h: 4, x: 8, t: 8, d: 8, "(": 8, "{": 8 });

/** The end of the one complete type that begins here. */
function typeEnd(signature, at) {
  const c = signature[at];
  if (c === "a") return typeEnd(signature, at + 1);
  if (c !== "(" && c !== "{") {
    if (!Object.hasOwn(aligned, c ?? "")) throw Error("Bad D-Bus signature");
    return at + 1;
  }
  const close = c === "(" ? ")" : "}";
  let end = at + 1;
  while (signature[end] !== close) end = typeEnd(signature, end);
  return end + 1;
}
function typesOf(signature) {
  const types = [];
  for (let at = 0; at < signature.length;) {
    const end = typeEnd(signature, at);
    types.push(signature.slice(at, end));
    at = end;
  }
  return types;
}

/** Bytes for these values. A variant is given as [type, value]. */
function encode(signature, values) {
  let bytes = Buffer.alloc(256);
  let size = 0;
  const room = (more) => {
    if (size + more > bytes.length)
      bytes = Buffer.concat([bytes, Buffer.alloc(bytes.length + more)]);
  };
  const pad = (to) => {
    room(8);
    while (size % to) bytes[size++] = 0;
  };
  const number = (count, write, value) => {
    room(count);
    bytes[write](value, size);
    size += count;
  };
  const text = (value, length) => {
    const raw = Buffer.from(String(value));
    number(length, length === 1 ? "writeUInt8" : "writeUInt32LE", raw.length);
    room(raw.length + 1);
    raw.copy(bytes, size);
    size += raw.length;
    bytes[size++] = 0;
  };
  function put(type, value) {
    const c = type[0];
    pad(aligned[c]);
    if (c === "y") return number(1, "writeUInt8", value);
    if (c === "b") return number(4, "writeUInt32LE", value ? 1 : 0);
    if (c === "n") return number(2, "writeInt16LE", value);
    if (c === "q") return number(2, "writeUInt16LE", value);
    if (c === "i") return number(4, "writeInt32LE", value);
    if (c === "u") return number(4, "writeUInt32LE", value);
    if (c === "x") return number(8, "writeBigInt64LE", BigInt(value));
    if (c === "t") return number(8, "writeBigUInt64LE", BigInt(value));
    if (c === "d") return number(8, "writeDoubleLE", value);
    if (c === "s" || c === "o") return text(value, 4);
    if (c === "g") return text(value, 1);
    if (c === "v") {
      text(value[0], 1);
      return put(value[0], value[1]);
    }
    if (c === "a") {
      const inner = type.slice(1);
      const items = Array.isArray(value) ? value : Object.entries(value);
      const length = size;
      number(4, "writeUInt32LE", 0);
      pad(aligned[inner[0]]);
      const from = size;
      for (const item of items) put(inner, item);
      bytes.writeUInt32LE(size - from, length);
      return;
    }
    typesOf(type.slice(1, -1)).forEach((t, i) => put(t, value[i]));
  }
  typesOf(signature).forEach((type, i) => put(type, values[i]));
  return bytes.subarray(0, size);
}

/** The values in these bytes. A variant comes back as its value alone. */
function decode(signature, bytes, from = 0) {
  let at = from;
  const take = (count) => {
    const from = at;
    at += count;
    if (at > bytes.length) throw RangeError("Cut D-Bus message");
    return from;
  };
  const text = (length) => {
    const from = take(length + 1);
    return bytes.toString("utf8", from, from + length);
  };
  function get(type, depth = 0) {
    if (depth > 64) throw Error("Bad D-Bus message");
    const c = type[0];
    at = Math.ceil(at / aligned[c]) * aligned[c];
    if (c === "y") return bytes.readUInt8(take(1));
    if (c === "b") return bytes.readUInt32LE(take(4)) === 1;
    if (c === "n") return bytes.readInt16LE(take(2));
    if (c === "q") return bytes.readUInt16LE(take(2));
    if (c === "i") return bytes.readInt32LE(take(4));
    if (c === "u" || c === "h") return bytes.readUInt32LE(take(4));
    if (c === "x") return Number(bytes.readBigInt64LE(take(8)));
    if (c === "t") return Number(bytes.readBigUInt64LE(take(8)));
    if (c === "d") return bytes.readDoubleLE(take(8));
    if (c === "s" || c === "o") return text(bytes.readUInt32LE(take(4)));
    if (c === "g") return text(bytes.readUInt8(take(1)));
    if (c === "v") {
      const inner = text(bytes.readUInt8(take(1)));
      if (typeEnd(inner, 0) !== inner.length) throw Error("Bad D-Bus variant");
      return get(inner, depth + 1);
    }
    if (c === "a") {
      const inner = type.slice(1);
      const length = bytes.readUInt32LE(take(4));
      at = Math.ceil(at / aligned[inner[0]]) * aligned[inner[0]];
      const end = at + length;
      if (end > bytes.length) throw RangeError("Cut D-Bus message");
      const items = [];
      while (at < end) items.push(get(inner, depth + 1));
      return inner[0] === "{" ? Object.fromEntries(items) : items;
    }
    return typesOf(type.slice(1, -1)).map((t) => get(t, depth + 1));
  }
  return typesOf(signature).map((type) => get(type));
}

/** The sockets in an address such as "unix:path=/run/user/1000/bus,guid=…;…". */
const placesIn = (address) =>
  String(address)
    .split(";")
    .flatMap((one) => {
      if (!one.startsWith("unix:")) return [];
      const parts = Object.fromEntries(
        one
          .slice(5)
          .split(",")
          .map((p) => p.split("="))
          .map(([key, value = ""]) => [key, decodeURIComponent(value)]),
      );
      if (parts.path) return [parts.path];
      return parts.abstract ? ["\0" + parts.abstract] : [];
    });

const lost = () =>
  Object.assign(Error("The connection to the desktop is gone"), {
    code: "gone",
  });

/** Opens one bus. Rejects if nobody is there. */
async function openBus(
  address,
  { uid = process.getuid(), limitMs = 3000 } = {},
) {
  const [place] = placesIn(address);
  if (!place) throw Error("There is no D-Bus here");
  const socket = net.connect({ path: place });
  const waiting = new Map();
  const listeners = new Set();
  const closing = new Set();
  let serial = 0;
  let isOpen = true;
  let greeted = null; // until the text part of the greeting is over
  let data = Buffer.alloc(0);

  function close(error = lost()) {
    if (!isOpen) return;
    isOpen = false;
    socket.destroy();
    greeted?.reject(error);
    for (const { reject, timer } of waiting.values()) {
      clearTimeout(timer);
      reject(error);
    }
    waiting.clear();
    for (const told of closing) told();
  }
  function receive(message) {
    const size = message.readUInt32LE(12);
    const fields = Object.fromEntries(
      decode("a(yv)", message.subarray(0, 16 + size), 12)[0],
    );
    const body = () =>
      decode(fields[8] ?? "", message.subarray(Math.ceil((16 + size) / 8) * 8));
    const type = message[1];
    if (type === 4) {
      const signal = { path: fields[1], face: fields[2], name: fields[3] };
      for (const told of listeners)
        told({ ...signal, from: fields[7], args: body() });
      return;
    }
    const asked = waiting.get(fields[5]);
    if (!asked || (type !== 2 && type !== 3)) return;
    waiting.delete(fields[5]);
    clearTimeout(asked.timer);
    if (type === 2) {
      try {
        return asked.resolve(body());
      } catch (error) {
        return asked.reject(error);
      }
    }
    // The text of an error can hold words of the app, so only its name goes on.
    asked.reject(Object.assign(Error(fields[4]), { code: fields[4] }));
  }
  function read() {
    while (isOpen && data.length >= 16) {
      if (data[0] !== 0x6c) throw Error("Unknown D-Bus byte order");
      const head = Math.ceil((16 + data.readUInt32LE(12)) / 8) * 8;
      const size = head + data.readUInt32LE(4);
      if (size > LONGEST) throw Error("D-Bus message too long");
      if (data.length < size) return;
      const message = data.subarray(0, size);
      data = data.subarray(size);
      receive(message);
    }
  }
  // A long message comes in many pieces. Joining them only once keeps it fast.
  let pieces = [];
  let have = 0;
  let need = 0;
  socket.on("data", (more) => {
    try {
      if (greeted) return greeted.hear(more);
      pieces.push(more);
      have += more.length;
      if (have < need) return;
      data = Buffer.concat([data, ...pieces]);
      pieces = [];
      read();
      have = data.length;
      need =
        have >= 16
          ? Math.ceil((16 + data.readUInt32LE(12)) / 8) * 8 +
            data.readUInt32LE(4)
          : 0;
    } catch (error) {
      close(error);
    }
  });
  socket.on("error", () => close());
  socket.on("close", () => close());

  /** call(who, path, interface, method, signature, values) -> the values of the answer. */
  function call(to, path, face, method, types = "", values = [], ms = limitMs) {
    return new Promise((resolve, reject) => {
      if (!isOpen) return reject(lost());
      const id = (serial = (serial % 0xffffffff) + 1);
      const body = encode(types, values);
      const fields = [
        [1, ["o", path]],
        [2, ["s", face]],
        [3, ["s", method]],
        [6, ["s", to]],
        ...(types ? [[8, ["g", types]]] : []),
      ];
      const head = encode("yyyyuua(yv)", [
        0x6c,
        1,
        0,
        1,
        body.length,
        id,
        fields,
      ]);
      const gap = Buffer.alloc((8 - (head.length % 8)) % 8);
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(Object.assign(Error("no answer"), { code: "timeout" }));
      }, ms);
      waiting.set(id, { resolve, reject, timer });
      socket.write(Buffer.concat([head, gap, body]));
    });
  }

  const greeting = new Promise((resolve, reject) => {
    let said = "";
    greeted = {
      reject,
      hear(more) {
        said += more.toString("latin1");
        if (!said.includes("\r\n")) return;
        if (!said.startsWith("OK ")) return close(Error("D-Bus refused"));
        greeted = null;
        socket.write("BEGIN\r\n");
        resolve();
      },
    };
  });
  const timer = setTimeout(() => close(Error("D-Bus did not answer")), limitMs);
  try {
    const user = Buffer.from(String(uid)).toString("hex");
    socket.write(`\0AUTH EXTERNAL ${user}\r\n`);
    await greeting;
    const BUS = "org.freedesktop.DBus";
    const ask = (method, ...rest) =>
      call(BUS, "/org/freedesktop/DBus", BUS, method, ...rest);
    const [name] = await ask("Hello");
    return {
      name,
      call,
      ask, // the bus itself
      get: async (to, path, face, property, ms) =>
        (
          await call(
            to,
            path,
            BUS + ".Properties",
            "Get",
            "ss",
            [face, property],
            ms,
          )
        )[0],
      isOpen: () => isOpen,
      close: () => close(),
      onClose: (told) => closing.add(told),
      /** Signals that fit the rule go to every listener, which looks at them itself. */
      async listen(rule, listener) {
        listeners.add(listener);
        await ask("AddMatch", "s", [rule]);
        return () => listeners.delete(listener);
      },
      unref: () => socket.unref(),
    };
  } catch (error) {
    close(error);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { decode, encode, openBus, placesIn };
