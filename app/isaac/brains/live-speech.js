// Speech services that write along while someone speaks. Each family of models has
// messages of its own, so each has a small translator here, and nothing outside knows
// the difference. A model of a family that is here works without a change. Measured with
// OpenRouter on 31 December 2026: openrouter.ai/docs/guides/overview/multimodal/realtime
const { headers } = require("./chat");
const { livePrice } = require("./prices");

const OPEN = 1; // WebSocket.OPEN
const RATE = 16_000;
const OPENING = 10_000; // ms. It usually takes 1.5 to 3 s
const ANSWER = 2500; // ms. It usually takes 0.4 s
const BEAT = 10_000; // ms
const OLD = 25 * 60_000; // ms. OpenRouter ends a connection after 30 minutes

/**
 * What a family wants and sends. `ask`: give me the rest of the text now, answered
 * exactly once. rest: ms without speech after which the connection isn't worth keeping.
 * beats: it hangs up after 15 s of silence, so a moment of silence is sent now and then.
 */
const families = {
  inworld_stt: {
    rest: 4 * 60_000, // only sound costs. It hangs up after 5 minutes
    first: (language) => ({
      audioProtocol: "JSON",
      transcribeConfig: {
        audioEncoding: "LINEAR16",
        sampleRateHertz: RATE,
        numberOfChannels: 1,
        ...(language && { language }),
        // Without this it also ends a sentence by itself, and nobody can tell which answer is the last.
        inworldSttV1Config: {
          minEndOfTurnSilenceWhenConfident: 1500,
          maxTurnSilence: 3000,
        },
      },
    }),
    sound: (content) => ({ audioChunk: { content } }),
    ask: { endTurn: {} },
    read({ result }) {
      const said = result?.transcription;
      return said && { text: said.transcript ?? "", isLast: !!said.isFinal };
    },
  },
  elevenlabs_scribe: {
    rest: 60_000, // silence costs too
    beats: true,
    query: (language) => ({
      audio_format: "pcm_16000",
      commit_strategy: "manual",
      ...(language && { language_code: language }),
    }),
    sound: (audio_base_64) => ({
      message_type: "input_audio_chunk",
      audio_base_64,
      commit: false,
      sample_rate: RATE,
    }),
    ask: {
      message_type: "input_audio_chunk",
      audio_base_64: "",
      commit: true,
      sample_rate: RATE,
    },
    read({ message_type: type, text = "" }) {
      if (type === "partial_transcript") return { text, isLast: false };
      return type === "committed_transcript" && { text, isLast: true };
    },
  },
};
const isKnown = (family) => Object.hasOwn(families, family);

/** Where a service of ours takes live sound, or undefined. */
const places = { openrouter: "wss://openrouter.ai/api/alpha/realtime" };
const canListen = ({ connection, live }) =>
  Object.hasOwn(places, connection) && isKnown(live);

/**
 * listenAlong({ open, key, use, language, onText, bill, now }) -> {
 *   ready: a promise of true, or of false if it couldn't be opened,
 *   isOpen(), isOver(): it broke, was closed or is too old for another sentence,
 *   send(pcm), ask() -> the text since the last ask, or null if there is none to be had,
 *   leave(): closes as soon as the last answer is there, rest }
 * open(url, options) -> a WebSocket or a promise of one. onText(text): the words since the
 * last ask, which can still change. bill({ audioSec, chargedUsd? }): what it cost so far.
 */
function listenAlong({ open, key, use, language, onText, bill, now }) {
  const { connection, model, live } = use;
  const family = families[live];
  const began = now();
  let ws = null;
  let openedAt = null;
  let isGone = false;
  let isLeaving = false;
  let waiting = []; // what is sent as soon as it is open
  let asked = []; // the questions that have no answer yet
  let sent = 0; // seconds of sound since the last bill
  let charged = 0; // what the service says it cost so far
  let lastSent = now();
  const { promise: ready, resolve: opened } = Promise.withResolvers();

  function hangUp() {
    if (isGone) return;
    isGone = true;
    clearTimeout(opening);
    clearInterval(beat);
    opened(false);
    ws?.close();
    asked.splice(0).forEach((answer) => answer(null));
    pay();
  }
  /** Some services say what it cost. For the others the time counts, or the sound. */
  function pay(total) {
    if (total == null && (charged || !openedAt)) return;
    const { perHour, isByTime } = livePrice(connection, model) ?? {};
    const byTime = isByTime && (perHour * (now() - openedAt)) / 3_600_000;
    const chargedUsd = total != null ? total - charged : byTime || undefined;
    if (total != null) charged = total;
    if (total == null && !sent && !byTime) return;
    bill({ audioSec: sent, ...(chargedUsd != null && { chargedUsd }) });
    sent = 0;
  }
  const put = (message) => {
    if (isGone) return;
    lastSent = now();
    if (openedAt) ws.send(JSON.stringify(message));
    else waiting.push(message);
  };
  const sound = (pcm) => {
    sent += pcm.length / 2 / RATE;
    put(family.sound(pcm.toString("base64")));
  };

  function hear(data) {
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event.type === "openrouter.session.cost")
      return Number.isFinite(event.cost_dollars) && pay(event.cost_dollars);
    if (event.error || /error/i.test(event.message_type ?? "")) return hangUp();
    const said = family.read(event);
    if (!said) return;
    const text = said.text.replace(/\s+/g, " ").trim();
    if (!said.isLast) return onText(text);
    asked.shift()?.(text);
    if (isLeaving && !asked.length) hangUp();
  }

  const opening = setTimeout(hangUp, OPENING);
  const beat = setInterval(() => {
    if (family.beats && openedAt && now() - lastSent >= BEAT)
      sound(Buffer.alloc(RATE / 5)); // 0.1 s
  }, BEAT / 2);
  opening.unref?.();
  beat.unref?.();

  const query = new URLSearchParams({ model, ...family.query?.(language) });
  Promise.resolve()
    .then(() =>
      open(`${places[connection]}?${query}`, {
        headers: headers(key),
        // The first one asks for what it costs, the second is only an accepted name.
        protocols: ["openrouter-events", "realtime"],
      }),
    )
    .then((made) => {
      ws = made;
      if (isGone) return ws.close();
      const start = () => {
        if (isGone || openedAt) return;
        clearTimeout(opening);
        openedAt = now();
        if (family.first) ws.send(JSON.stringify(family.first(language)));
        waiting.splice(0).forEach(put);
        opened(true);
      };
      Object.assign(ws, {
        onopen: start,
        onclose: hangUp,
        onerror: hangUp,
        onmessage: ({ data }) => hear(data),
      });
      if (ws.readyState === OPEN) start();
    })
    .catch(hangUp);

  return {
    ready,
    rest: family.rest,
    isOpen: () => !!openedAt && !isGone,
    isOver: () => isGone || isLeaving || now() - began > OLD,
    send: sound,
    ask() {
      // Nobody waits for an opening. What was said goes another way then.
      if (!openedAt || isGone) {
        waiting = [];
        sent = 0;
        return Promise.resolve(null);
      }
      const { promise, resolve } = Promise.withResolvers();
      // An answer that comes later would be taken for the next one.
      const late = setTimeout(hangUp, ANSWER);
      asked.push((text) => {
        clearTimeout(late);
        resolve(text);
      });
      put(family.ask);
      return promise;
    },
    leave() {
      isLeaving = true;
      if (!asked.length) hangUp();
    },
  };
}

module.exports = { listenAlong, canListen, isKnown };
