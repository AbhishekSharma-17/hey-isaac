// Loudness, who plays and who uses the microphone, from the sound service of the
// desktop (PulseAudio or PipeWire, both through `pactl`), and the media keys.
const { execFile, spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { openBus } = require("./dbus");
const { pause } = require("./input");
const { fault } = require("./x11");

const MPRIS = "org.mpris.MediaPlayer2";
const keep = 15 * 60_000; // how far back Isaac can be asked about sound
const fresh = 150;

const run = (file, args) =>
  new Promise((resolve, reject) =>
    execFile(
      file,
      args,
      {
        timeout: 2000,
        maxBuffer: 4 << 20,
        env: { ...process.env, LC_ALL: "C" },
      },
      (error, out) =>
        error
          ? reject(fault("not_available", "the sound service did not answer"))
          : resolve(out),
    ),
  );
const whereIs = (name) =>
  (process.env.PATH ?? "/usr/bin")
    .split(":")
    .map((folder) => join(folder, name))
    .find((path) => existsSync(path));

/** When sound played, with holes where nobody looked. */
function createLog() {
  let spans = []; // { playing, from, to }, `to` is missing for the last one
  return {
    /** From now on it is so. null: nobody looks any more. */
    note(playing, at) {
      const last = spans.at(-1);
      if (last && last.to == null) {
        if (last.playing === playing) return;
        last.to = at;
      }
      if (playing != null) spans.push({ playing, from: at, to: null });
      spans = spans.filter((s) => s.to == null || s.to > at - keep);
    },
    /** null if a part of the time was not watched. */
    played(from, to) {
      const hits = spans.filter(
        (s) => (s.to ?? Infinity) >= from && s.from <= to,
      );
      if (hits.some((s) => s.playing)) return true;
      let at = from;
      for (const s of hits) {
        if (s.from > at) return null;
        at = Math.max(at, s.to ?? Infinity);
      }
      return at >= to ? false : null;
    },
  };
}

function createSound({
  apps,
  own = () => false,
  pactl = whereIs("pactl"),
  exec = run,
}) {
  const log = createLog();
  const watchers = new Set();
  let watching = null; // the process that tells of changes
  let looking = null;

  const ask = (...args) => {
    if (!pactl)
      throw fault("not_available", "pactl is missing, it controls the sound");
    return exec(pactl, args);
  };
  /** The programs that play, or that listen, without Isaac. */
  async function users(kind) {
    const all = JSON.parse(await ask("-f", "json", "list", kind));
    const found = new Map();
    for (const one of all) {
      const about = one.properties ?? {};
      const pid = Number(about["application.process.id"]);
      // The meter of a loudness window listens to what is played.
      const isMeter = about["media.role"] === "abstract" || one.monitor_of_sink;
      if (one.corked || isMeter || own(pid)) continue;
      const app = pid ? await apps.about(pid).catch(() => null) : null;
      found.set(pid || about["application.name"], {
        pid,
        name: about["application.name"] ?? app?.name ?? "",
        bundle: app?.bundle ?? "",
      });
    }
    return [...found.values()];
  }
  const playing = () => users("sink-inputs");

  async function look() {
    // One look at a time, and another one if something changed meanwhile.
    if (looking) return void (looking = "again");
    looking = "now";
    const at = Date.now();
    const now = await playing().then(
      (all) => all.length > 0,
      () => null,
    );
    if (watching) log.note(now, now ? at : Date.now());
    const again = looking === "again";
    looking = null;
    if (again) await look();
  }
  function listen() {
    const child = spawn(pactl, ["subscribe"], {
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, LC_ALL: "C" },
    });
    watching = child;
    child.stdout.on("data", (text) => {
      if (/sink-input/.test(text)) void look();
    });
    const over = () => {
      if (watching !== child) return;
      watching = null;
      log.note(null, Date.now());
    };
    child.on("error", over);
    child.on("exit", over);
    void look();
  }
  async function watch(on, who = "") {
    if (on) watchers.add(who);
    else watchers.delete(who);
    if (!watchers.size && watching) {
      const child = watching;
      watching = null;
      log.note(null, Date.now());
      child.kill();
    } else if (watchers.size && !watching) {
      if (!pactl) throw fault("not_available", "pactl is missing");
      listen();
    }
    return {};
  }
  async function playedBetween(from, to) {
    if (!(from <= to)) throw fault("bad_request", "'from' must be before 'to'");
    // What began a moment ago may still be on its way.
    if (to > Date.now() - fresh) await pause(fresh);
    return log.played(from, to);
  }

  async function volume(call, level, muted) {
    if (level != null && !(level >= 0 && level <= 100))
      throw fault("bad_request", "'level' must be between 0 and 100");
    const now = async () => {
      const [loud, mute] = await Promise.all([
        ask("get-sink-volume", "@DEFAULT_SINK@"),
        ask("get-sink-mute", "@DEFAULT_SINK@"),
      ]);
      const found = /(\d+)%/.exec(loud);
      if (!found) throw fault("not_available", "there is no loudspeaker");
      return { level: Number(found[1]), muted: /yes/.test(mute) };
    };
    const before = await now();
    if (level == null && muted == null) return before;
    call.mayAct();
    call.sent = true;
    if (level != null)
      await ask("set-sink-volume", "@DEFAULT_SINK@", `${Math.round(level)}%`);
    // A louder level is meant to be heard.
    const quiet = muted ?? (level > 0 && before.muted ? false : null);
    if (quiet != null) {
      call.mayAct();
      await ask("set-sink-mute", "@DEFAULT_SINK@", quiet ? "1" : "0");
    }
    const after = await now();
    const isSo =
      level == null
        ? after.muted === muted
        : Math.abs(after.level - level) <= 3;
    return { status: isSo ? "done" : "unsure", ...after, before };
  }

  // ---- Players tell what they do and take orders, over the desktop's own bus

  async function players(bus) {
    const [names] = await bus.ask("ListNames");
    const found = names.filter((name) => name.startsWith(`${MPRIS}.`));
    return Promise.all(
      found.map(async (name) => {
        const get = (face, property) =>
          bus.get(name, "/org/mpris/MediaPlayer2", face, property, 1000);
        const status = await get(`${MPRIS}.Player`, "PlaybackStatus").catch(
          () => null,
        );
        const title = await get(MPRIS, "Identity").catch(() => name);
        return { name, title, status };
      }),
    );
  }
  async function media(call, action) {
    if (!["play", "pause", "next", "previous"].includes(action))
      throw fault(
        "bad_request",
        "'action' must be play, pause, next or previous",
      );
    const address = process.env.DBUS_SESSION_BUS_ADDRESS;
    if (!address) throw fault("not_available", "no player can be reached");
    const bus = await openBus(address);
    try {
      return await order(bus, call, action);
    } finally {
      bus.close();
    }
  }
  async function order(bus, call, action) {
    const all = await players(bus);
    const busy = all.filter((p) => p.status === "Playing");
    const titles = (list) => list.map((p) => p.title);
    if (action === "play" && busy.length)
      throw fault(
        "not_available",
        `already playing: ${titles(busy).join(", ")}`,
      );
    if (action === "pause" && !busy.length) {
      if (pactl && (await playing().catch(() => [])).length)
        throw fault("not_available", "what plays takes no orders from outside");
      return { status: "done", via: "system", changed: false };
    }
    const quiet = all.filter((p) => p.status === "Paused");
    const chosen = busy.length ? busy : quiet.length ? quiet : all;
    if (!chosen.length) throw fault("not_available", "no player is open");
    if (chosen.length > 1 && action !== "pause")
      throw fault(
        "ambiguous",
        `more than one player: ${titles(chosen).join(", ")}`,
      );
    call.mayAct();
    call.sent = true;
    const method = action[0].toUpperCase() + action.slice(1);
    await Promise.all(
      chosen.map((p) =>
        bus.call(p.name, "/org/mpris/MediaPlayer2", `${MPRIS}.Player`, method),
      ),
    );
    const isSo = async () => {
      const now = (await players(bus)).filter((p) => p.status === "Playing");
      if (action === "play") return now.length > 0;
      return action !== "pause" || now.length === 0;
    };
    for (let n = 0; n < 15; n++) {
      if (await isSo())
        return {
          status: "done",
          via: "system",
          changed: true,
          playing: titles(
            all.filter((p) => busy.includes(p) && action !== "pause"),
          ),
        };
      await pause(100);
    }
    return { status: "unsure", via: "system", changed: true };
  }

  return {
    hasSound: !!pactl,
    listening: () => users("source-outputs"),
    media,
    playedBetween,
    volume,
    watch,
    close: () => watching?.kill(),
  };
}

module.exports = { createLog, createSound };
