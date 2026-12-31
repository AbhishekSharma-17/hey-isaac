const { whisperLanguage } = require("./languages");
const { cleanTranscript } = require("../brains/rules");
const { translate } = require("../show/i18n");
// The only configurable part of a local endpoint is its TCP port. Never follow
// redirects, send API credentials or route local requests through a hosted fallback.
const ports = { whisper: 8178 };
function endpoint(name, env = process.env) {
  if (!Object.hasOwn(ports, name)) throw Error("Unknown local service.");
  const port =
    env["ISAAC_" + name.toUpperCase() + "_PORT"] || String(ports[name]);
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw Error("Invalid local port for " + name + ".");
  return "http://127.0.0.1:" + port;
}
// The speech server packaged with Isaac. Without it, people run their own.
let packaged = null;
function usePackagedWhisper(server) {
  packaged = server;
}
function canPreviewSpeech(intervalMs) {
  // The packaged server transcribes silence at startup. Use its time until
  // a real clip gives us a better estimate. Keep neither clip.
  return (packaged?.inferenceMs ?? 0) < intervalMs;
}
class WhisperUnavailable extends Error {
  constructor(
    text = "The service at {url} did not report ready. Check the whisper-server port and model.",
  ) {
    super(translate("en", text, { url: endpoint("whisper") }));
    this.text = text;
  }
}
const probeTimeout = 3000;
async function get(service, path, request = fetch, signal) {
  const res = await request(endpoint(service) + path, {
    redirect: "error",
    signal: AbortSignal.any([
      AbortSignal.timeout(probeTimeout),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!res.ok) throw new WhisperUnavailable();
  return res.json();
}
async function ready(name, request = fetch, signal) {
  if (packaged) {
    // Never look for another speech server when this installation is damaged.
    if (packaged.incomplete)
      throw new WhisperUnavailable(
        "Part of Isaac’s voice is missing. Install Isaac again to use it. You can still type.",
      );
    const url = await packaged.start().catch(() => {
      throw new WhisperUnavailable(
        "Voice couldn’t start. Try again, or reopen Isaac. You can still type.",
      );
    });
    signal?.throwIfAborted();
    return url;
  }
  const health = await get(name, "/health", request, signal).catch((error) => {
    signal?.throwIfAborted();
    if (error instanceof WhisperUnavailable) throw error;
    if (error instanceof SyntaxError) throw new WhisperUnavailable();
    throw new WhisperUnavailable(
      error.name === "TimeoutError"
        ? "whisper-server at {url} timed out. Wait for the model to load, then refresh."
        : "Cannot reach whisper-server at {url}. Start it on this computer. You can still type.",
    );
  });
  if (health?.status !== "ok") throw new WhisperUnavailable();
}
function whisperReady(request) {
  return ready("whisper", request).then(
    () => true,
    () => false,
  );
}
/**
 * The server that people start themselves, as on Linux. It has the functions of
 * a WhisperServer that Ear uses, but `available` answers later. Nobody but the
 * user may end it.
 */
const ownWhisper = (request) => ({
  available: () => whisperReady(request),
  async start() {
    if (await whisperReady(request)) return endpoint("whisper");
    throw Object.assign(new WhisperUnavailable(), { code: "no_speech" });
  },
  close() {},
});
// Short utterances in these scripts are prone to homophones and romanization.
// Use nouns only. An echoed hint must never be an executable command. Words of
// one language pull a clip towards it, so they only go with that language.
const vocabulary = {
  en: "Chrome, Gmail, Google Docs, Excel, Slack, YouTube, Spotify, browser, tab, window, folder, desktop, spreadsheet, document, calendar, settings, button, workflow.",
  ar: "الحاسوب، الآلة الحاسبة، المتصفح، البريد، الإعدادات، التقويم.",
  hi: "डेस्कटॉप, कैलकुलेटर, ब्राउज़र, ईमेल, सेटिंग्स, कैलेंडर।",
  ja: "デスクトップ、電卓、ブラウザ、メール、設定、カレンダー。",
  ko: "데스크톱, 계산기, 브라우저, 메일, 설정, 달력.",
};
// A request that hit its own deadline, not a turn the person cancelled.
// The message reports the limit, so it can't drift from the timer.
function timeoutError(error, signal, ms, text, tr) {
  if (error?.name !== "TimeoutError" || signal?.aborted) return error;
  const values = { seconds: ms / 1000 };
  return Error(tr ? tr(text, values) : translate("en", text, values), {
    cause: error,
  });
}
const whisperTimeout = 30000;
// Whisper normally encodes up to 30 seconds, even for a short command.
// Keep the whole clip plus at least 512 positions of padding on slower
// machines. Only shorten the bundled server's window for our mono PCM16.
function speechWindow(audio) {
  if (
    audio.length <= 44 ||
    audio.toString("latin1", 0, 4) !== "RIFF" ||
    audio.toString("latin1", 8, 16) !== "WAVEfmt " ||
    audio.readUInt32LE(16) !== 16 ||
    audio.readUInt16LE(20) !== 1 ||
    audio.readUInt16LE(22) !== 1 ||
    audio.readUInt32LE(24) !== 16000 ||
    audio.readUInt16LE(34) !== 16 ||
    audio.toString("latin1", 36, 40) !== "data" ||
    audio.readUInt32LE(40) !== audio.length - 44
  )
    return;
  // One position per 20 ms at 16 kHz.
  const positions = Math.max(1024, Math.ceil((audio.length - 44) / 640) + 512);
  if (positions < 1500) return String(positions);
}
// The languages this computer is set to, as Whisper names them.
let own = [];
function expectLanguages(tags) {
  const known = tags.map((tag) => whisperLanguage(tag.split("-")[0]));
  own = [...new Set(known)].filter((token) => token && token !== "auto");
}
// The small model easily takes a short request for another language: it hears
// Polish in "Abre Chrome". So this computer's own languages count for ten times
// as much, and English for three times, since most apps have English names. On
// an English computer that would drown out every other language.
function likeliest(odds) {
  const weighed = own.some((token) => token !== "en");
  const weight = (token) =>
    !weighed ? 1 : token === "en" ? 3 : own.includes(token) ? 10 : 1;
  let best = null,
    most = 0;
  for (const [token, odd] of Object.entries(odds ?? {}))
    if (odd * weight(token) > most) {
      best = token;
      most = odd * weight(token);
    }
  return best;
}
async function transcribe(wav, request, signal, language, tr) {
  const token = whisperLanguage(language);
  if (!token)
    throw Error(
      "Whisper has no speech model for this language. Type a command or choose another connection.",
    );
  // Start the server before the time limit for this clip begins.
  const server = packaged;
  const url = server
    ? await ready("whisper", request, signal)
    : endpoint("whisper");
  const audio = Buffer.from(wav.split(",")[1], "base64");
  const window = server?.inferenceMs >= 300 && speechWindow(audio);
  async function read(spoken, report) {
    const form = new FormData();
    form.append(
      "file",
      new Blob([audio], { type: "audio/wav" }),
      "command.wav",
    );
    if (window) form.append("audio_ctx", window);
    form.append("response_format", report ? "verbose_json" : "json");
    form.append("temperature", "0");
    form.append("language", spoken);
    form.append("translate", "false");
    const hint = vocabulary[spoken];
    if (hint) form.append("prompt", hint);
    const requestSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(whisperTimeout),
    ]);
    const timeout = (error) => {
      if (server && !signal.aborted && error?.name === "TimeoutError")
        server.inferenceMs = whisperTimeout;
      return timeoutError(
        error,
        signal,
        whisperTimeout,
        "Local Whisper took more than {seconds} seconds. Try a shorter command or a smaller Whisper model.",
        tr,
      );
    };
    const res = await request(url + "/inference", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: requestSignal,
    }).catch((error) => {
      if (error.message === "fetch failed")
        throw Error(
          server
            ? "Voice stopped unexpectedly. Try again."
            : "Local Whisper disconnected. Restart whisper-server and try again.",
        );
      throw timeout(error);
    });
    if (requestSignal.aborted) throw timeout(requestSignal.reason);
    if (!res.ok)
      throw Error("Local speech recognition failed. Check whisper-server.");
    const data = await res.json().catch((error) => {
      if (requestSignal.aborted || error?.name === "TimeoutError")
        throw timeout(requestSignal.reason ?? error);
      throw Error("Local speech recognition failed. Check whisper-server.");
    });
    if (requestSignal.aborted) throw timeout(requestSignal.reason);
    if (typeof data?.text !== "string")
      throw Error("Missing local transcript.");
    // A longer request can come back in several lines.
    const line = data.text.replace(/\s+/g, " ");
    const trimmed = cleanTranscript(line, language);
    const empty =
      (hint && hint.replace(/[.。]+$/u, "") === trimmed) ||
      /^(?:\[.*\]|\(.*\)|\*.*\*|♪.*|you|thank you|thanks for watching)$/i.test(
        trimmed,
      );
    return { text: empty ? "" : trimmed, odds: data.language_probabilities };
  }
  const started = performance.now();
  let text;
  if (server && token === "auto") {
    // Whisper can write one language and say how likely each one is, for the
    // same work as finding the language first. Start with the one that was
    // spoken last, and read again only if it was another.
    const guess = server.spoken ?? own[0] ?? "en";
    const first = await read(guess, true);
    const spoken = likeliest(first.odds);
    text =
      spoken === guess
        ? first.text
        : (await read(spoken ?? "auto", false)).text;
    if (text && spoken) server.spoken = spoken;
  } else ({ text } = await read(token, false));
  if (server) server.inferenceMs = performance.now() - started;
  return text;
}
module.exports = {
  WhisperUnavailable,
  usePackagedWhisper,
  expectLanguages,
  canPreviewSpeech,
  endpoint,
  ready,
  ownWhisper,
  whisperReady,
  transcribe,
  timeoutError,
};
