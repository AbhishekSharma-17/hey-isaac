// The door for other programs on a Mac: a socket in Isaac's own data folder that
// only this user can open. Who is calling comes from macOS, never from the caller.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { StringDecoder } = require("node:string_decoder");

const longest = 1_000_000; // of the options
const most = 200; // calls at once. Each open MCP session is one
const goodbye = 2_000; // for the last words to arrive
const longestGoodbye = 60_000; // for someone who does not read at all
const hurry = 5_000; // to say what it wants

/**
 * folder: Isaac's data folder. messenger: the path of our own hey-isaac.
 * ask(fd): what macOS says about the other end. onCall({ caller, args,
 * onText(listener), onEnd(listener), write(text), end(code) }).
 * onOwn(args): Isaac started this one itself. It is refused like any other.
 */
async function openDoor({ folder, messenger, ask, onCall, onOwn }) {
  const room = path.join(folder, "door");
  const place = path.join(room, "hey");
  fs.mkdirSync(room, { recursive: true, mode: 0o700 });
  const is = fs.lstatSync(room);
  if (!is.isDirectory() || is.uid !== process.getuid())
    throw Error("The folder of the door isn’t Isaac’s.");
  fs.chmodSync(room, 0o700);
  // Left over from a crash. Only one Isaac runs at a time.
  fs.rmSync(place, { force: true });

  const open = new Set();
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    socket.on("error", () => socket.destroy());
    receive(socket).catch(() => refuse(socket));
  });
  server.maxConnections = most;

  const send = (socket, message) =>
    socket.writable && socket.write(JSON.stringify(message) + "\n");
  /** The last words. After them nothing is heard any more, and nobody can keep the place. */
  function finishUp(socket, code) {
    if (socket.isFinished) return;
    socket.isFinished = true;
    send(socket, { end: code });
    socket.removeAllListeners("data");
    socket.resume();
    const leave = (ms) => setTimeout(() => socket.destroy(), ms).unref();
    socket.end(() => leave(goodbye)); // everything is written, also to a slow reader
    leave(longestGoodbye);
  }
  function refuse(socket) {
    if (!socket.isFinished) send(socket, { text: "Refused.\n" });
    finishUp(socket, 3);
  }

  async function receive(socket) {
    // Before anything else, while it surely is still the same program.
    const who = ask(socket._handle.fd, messenger);
    who.catch(() => {}); // its error comes below
    const decoder = new StringDecoder("utf8");
    let early = "";
    let hear = (text) => {
      early += text;
      if (early.length > longest) refuse(socket); // nobody listens
    };
    let isOver = false;
    let over = () => {};
    const finish = () => {
      if (isOver) return;
      isOver = true;
      over();
    };
    const words = new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(Error("no words")), hurry);
      let first = "";
      let isRead = false;
      socket.on("data", (data) => {
        const text = decoder.write(data);
        if (isRead) return void (text && hear(text));
        first += text;
        const at = first.indexOf("\n");
        if (at < 0 && first.length <= longest) return;
        clearTimeout(late);
        if (at < 0) return reject(Error("too long"));
        isRead = true;
        resolve(first.slice(0, at));
        if (first.length > at + 1) hear(first.slice(at + 1));
      });
      socket.on("end", finish);
      socket.on("close", () => {
        clearTimeout(late);
        reject(Error("gone"));
        finish();
      });
    });
    const args = JSON.parse(await words);
    if (!Array.isArray(args) || args.some((a) => typeof a !== "string"))
      throw Error("not a list of words");
    const caller = await who.catch((error) => {
      if (error.code === "own") onOwn?.(args);
      throw error;
    });
    if (socket.destroyed || socket.isFinished) return;
    onCall({
      caller,
      args,
      onText(listener) {
        hear = listener;
        if (early) listener(early);
        early = "";
      },
      onEnd(listener) {
        over = listener;
        if (isOver) listener();
      },
      write: (text) => !socket.isFinished && send(socket, { text }),
      end: (code) => finishUp(socket, code),
    });
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(place, resolve);
  });
  server.on("error", (error) => console.error("The door:", error));
  function close() {
    server.close(); // this also removes the socket
    for (const socket of open) socket.destroy();
  }
  try {
    fs.chmodSync(place, 0o600);
  } catch (error) {
    close(); // better no door than one that others may use
    throw error;
  }
  return close;
}

module.exports = { openDoor };
