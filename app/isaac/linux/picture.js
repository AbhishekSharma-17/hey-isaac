// Pictures of the screen, put together from the windows that may be in them. Each
// window is asked for by itself, so Isaac's own and password managers are never
// in a picture, also when they lie on top. Nothing is written to disk.
const { join } = require("node:path");
const { Worker } = require("node:worker_threads");
const { holds, shared } = require("./screen");
const { fault, request } = require("./x11");

const EDGE = 3; // blacked out around every secret
const BACK = 0xff303030; // where no window is

const isArea = (a) =>
  a && [a.x, a.y, a.w, a.h].every(Number.isFinite) && a.w > 0 && a.h > 0;
const cut = (a, b) => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};
const whole = (a) => {
  const [x, y] = [Math.floor(a.x), Math.floor(a.y)];
  return { x, y, w: Math.ceil(a.x + a.w) - x, h: Math.ceil(a.y + a.h) - y };
};

/** Lays the pixels of one window over the picture. Both are BGRA. */
function lay(picture, area, pixels, part, isGlassy) {
  const to = new Uint32Array(
    picture.buffer,
    picture.byteOffset,
    area.w * area.h,
  );
  // The answer of the server can lie at any place in memory.
  const from = new Uint32Array(part.w * part.h);
  pixels.copy(Buffer.from(from.buffer), 0, 0, from.byteLength);
  for (let row = 0; row < part.h; row++) {
    const start = (part.y - area.y + row) * area.w + (part.x - area.x);
    for (let col = 0; col < part.w; col++) {
      const above = from[row * part.w + col];
      const alpha = isGlassy ? above >>> 24 : 255;
      if (alpha === 0) continue;
      if (alpha === 255) {
        to[start + col] = (above | 0xff000000) >>> 0;
        continue;
      }
      const below = to[start + col];
      const rest = 255 - alpha;
      let mixed = 0xff000000;
      for (const shift of [0, 8, 16]) {
        const sum =
          ((above >>> shift) & 255) + (((below >>> shift) & 255) * rest) / 255;
        mixed |= Math.min(255, Math.round(sum)) << shift;
      }
      to[start + col] = mixed >>> 0;
    }
  }
}
function blacken(picture, area, box) {
  const grown = whole({
    x: box.x - EDGE,
    y: box.y - EDGE,
    w: box.w + 2 * EDGE,
    h: box.h + 2 * EDGE,
  });
  const part = cut(grown, area);
  if (!part) return false;
  const to = new Uint32Array(
    picture.buffer,
    picture.byteOffset,
    area.w * area.h,
  );
  for (let row = 0; row < part.h; row++) {
    const start = (part.y - area.y + row) * area.w + (part.x - area.x);
    to.fill(0xff000000, start, start + part.w);
  }
  return true;
}

const plain = (text) =>
  String(text)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

async function createPicture(x, { screen, apps }) {
  const composite = await x.extension("Composite");
  await x.ask(request(composite.major, 0, "4 4", 0, 4));
  // From now on every window keeps its own pixels, also where others cover it.
  await x.check(request(composite.major, 2, "4 1 x x x", x.root, 0));

  async function pixels(w, part) {
    const pixmap = x.id();
    try {
      await x.check(request(composite.major, 6, "4 4", w.outer, pixmap));
      const reply = await x.ask(
        request(
          73,
          2,
          "4 -2 -2 2 2 4",
          pixmap,
          part.x - w.full.x,
          part.y - w.full.y,
          part.w,
          part.h,
          0xffffffff,
        ),
      );
      const found = reply.subarray(32, 32 + part.w * part.h * 4);
      if (found.length < part.w * part.h * 4 || ![24, 32].includes(reply[1]))
        throw fault("not_available", "this screen has colours of another kind");
      return found;
    } finally {
      x.send(request(54, 0, "4", pixmap));
    }
  }
  async function secrets(windows) {
    const all = await Promise.all(windows.map((w) => apps.isPrivate(w.pid, w)));
    return windows.filter((_, i) => all[i]);
  }

  async function attempt({ area, mask, withoutIsaac }, call) {
    const [windows, monitors] = await Promise.all([
      screen.windows(),
      screen.monitors(),
    ]);
    const hidden = await secrets(windows);
    const front = await screen.front();
    const wanted =
      area ??
      (front &&
        monitors.find((m) =>
          holds(m, { x: front.x + front.w / 2, y: front.y + front.h / 2 }),
        )) ??
      monitors[0];
    const display = monitors.toSorted(
      (a, b) => shared(b, wanted) - shared(a, wanted),
    )[0];
    const crop = cut(whole(wanted), display);
    if (!crop) throw fault("bad_request", "this area is on no screen");
    const picture = Buffer.alloc(crop.w * crop.h * 4);
    new Uint32Array(picture.buffer, picture.byteOffset, crop.w * crop.h).fill(
      BACK,
    );
    for (const w of windows.toReversed()) {
      if (w.clear || hidden.includes(w) || (withoutIsaac && w.isOurs)) continue;
      const part = cut(w.full, crop);
      if (!part) continue;
      if (call.left() < 300)
        throw fault("timeout", "the picture took too long");
      try {
        lay(picture, crop, await pixels(w, part), part, w.depth === 32);
      } catch (error) {
        // It closed in the meantime.
        if (error.code !== "x11") throw error;
      }
    }
    // A password manager can open meanwhile. Then this picture is thrown away.
    const after = await secrets(await screen.windows());
    if (after.some((w) => !hidden.some((h) => h.pid === w.pid))) return null;
    const black = [
      ...mask,
      ...hidden.map((w) => w.full),
      ...after.map((w) => w.full),
    ];
    const count = black.filter((box) => blacken(picture, crop, box)).length;
    return { picture, area: crop, hidden: count };
  }
  async function take(call, { area, mask = [], withoutIsaac = true }) {
    if ((area && !isArea(area)) || !mask.every(isArea))
      throw fault("bad_request", "an area needs x, y, w and h");
    for (let n = 0; n < 2; n++) {
      const shot = await attempt({ area, mask, withoutIsaac }, call);
      if (shot) return shot;
    }
    throw fault("refused", "a password manager is just opening");
  }

  async function capture(
    call,
    { longest = 1600, quality = 0.8, ...what } = {},
  ) {
    const began = performance.now();
    const shot = await take(call, what);
    const { nativeImage } = require("electron");
    const { w, h } = shot.area;
    let image = nativeImage.createFromBitmap(shot.picture, {
      width: w,
      height: h,
    });
    const size = Math.min(1, longest / Math.max(w, h));
    if (size < 1)
      image = image.resize({
        width: Math.max(1, Math.round(w * size)),
        height: Math.max(1, Math.round(h * size)),
        quality: "best",
      });
    const { width, height } = image.getSize();
    return {
      picture: image.toJPEG(Math.round(quality * 100)),
      width,
      height,
      area: shot.area,
      hidden: shot.hidden,
      ms: Math.round(performance.now() - began),
    };
  }

  // ---- Words, read by the engine that Isaac brings along. It knows Latin letters.

  let worker = null;
  let next = 1;
  const asked = new Map();
  function readAll(job, ms) {
    if (!worker) {
      worker = new Worker(join(__dirname, "../eyes/label-worker.js"));
      worker.unref();
      worker.on("message", ({ id, words }) => asked.get(id)?.resolve(words));
      const over = () => {
        worker = null;
        for (const one of asked.values())
          one.reject(fault("failed", "the reading of words stopped"));
      };
      worker.on("error", over);
      worker.on("exit", over);
    }
    const id = next++;
    return new Promise((resolve, reject) => {
      asked.set(id, { resolve, reject });
      setTimeout(
        () => reject(fault("not_ready", "reading words takes longer")),
        ms,
      );
      worker.postMessage({ id, plain: true, ...job });
    }).finally(() => asked.delete(id));
  }
  /** Whole words only, so “Send” is not found in “Sender”. */
  async function findWords(call, wanted, area, { mask } = {}) {
    const parts = plain(wanted).split(" ").filter(Boolean);
    if (!parts.length || String(wanted).length > 200)
      throw fault("bad_request", "'words' must be 1 to 200 characters");
    const shot = await take(call, { area, mask });
    const { nativeImage } = require("electron");
    const { x: left, y: top, w, h } = shot.area;
    // Small letters are read better at twice the size.
    const scale = Math.max(w, h) <= 2000 ? 2 : 1;
    let image = nativeImage.createFromBitmap(shot.picture, {
      width: w,
      height: h,
    });
    if (scale > 1)
      image = image.resize({
        width: w * scale,
        height: h * scale,
        quality: "best",
      });
    const { width, height } = image.getSize();
    const words = await readAll(
      { data: image.toBitmap(), width, height },
      call.left() - 200,
    );
    return matches(words, parts).map(({ rect, text, sure }) => ({
      x: Math.round(left + rect.left / scale),
      y: Math.round(top + rect.top / scale),
      w: Math.round((rect.right - rect.left) / scale),
      h: Math.round((rect.bottom - rect.top) / scale),
      text,
      sure,
    }));
  }
  return { capture, findWords, close: () => worker?.terminate() };
}

/** Where these words stand one after the other in one line. */
function matches(words, parts) {
  const found = [];
  for (let i = 0; i + 1 <= words.length; i++) {
    const run = [];
    let n = 0;
    for (let j = i; j < words.length && n < parts.length; j++) {
      const now = words[j];
      const last = run.at(-1)?.rect;
      const height = now.rect.bottom - now.rect.top;
      const isNext =
        !last ||
        (Math.abs(now.rect.top - last.top) < height &&
          now.rect.left >= last.left &&
          now.rect.left - last.right < 2 * height);
      const pieces = plain(now.text).split(" ").filter(Boolean);
      if (
        !isNext ||
        !pieces.length ||
        pieces.some((p, k) => p !== parts[n + k])
      )
        break;
      run.push(now);
      n += pieces.length;
    }
    if (n !== parts.length) continue;
    const of = (key, pick) => pick(...run.map((w) => w.rect[key]));
    found.push({
      rect: {
        left: of("left", Math.min),
        top: of("top", Math.min),
        right: of("right", Math.max),
        bottom: of("bottom", Math.max),
      },
      text: run.map((w) => w.text).join(" "),
      sure: Math.round(Math.min(...run.map((w) => w.confidence)) * 100) / 100,
    });
  }
  return found;
}

module.exports = { blacken, createPicture, lay, matches };
