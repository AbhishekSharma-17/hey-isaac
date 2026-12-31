// Recordings with the real Tasks and the real files. The computer that is
// watched, the red sign, the AI and the bar are made up.
const { part } = require("../../../app/isaac/parts");
const { createOrders } = require("../../../app/isaac/orders");
const { createRecordings } = require("../../../app/isaac/recordings");
const { english: tr } = require("../../../app/isaac/personal/texts");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");
const personalWorld = require("../personal/setup-parts");
const { stage } = require("./stage");

/** together(t, { watches, mayLeave, write, writer, decide, retry, …what stage() takes }) */
function together(
  t,
  {
    watches = true,
    mayLeave = async () => true,
    write,
    writer,
    decide,
    retry,
    ...more
  } = {},
) {
  const { personal, again, book } = personalWorld.start(t);
  const mac = computer({ watches });
  const sign = {
    isShown: false,
    shows: 0,
    async show(act) {
      Object.assign(sign, { isShown: true, act, shows: sign.shows + 1 });
    },
    warn: (text) => void Object.assign(sign, { isShown: true, says: text }),
    hide: () => void Object.assign(sign, { isShown: false, says: null }),
  };
  const brains = pretend("brains", {
    write,
    writer: writer ?? { service: "OpenAI", model: "gpt-deep" },
    decide: decide ?? { failed: "none" },
  });
  const notes = [];
  const offers = [];
  const bar = pretend("show", {
    start: () => {},
    end: () => {},
    append: (_, text) => void notes.push(text),
    choose: (offer, choose) => void offers.push({ ...offer, choose }),
  });
  let recordings, orders;
  const s = stage({
    obeyed: (final) => orders.obey(final),
    recorded: (text) => recordings.ready(text),
    isRecording: () => recordings.state().isOn,
    ...more,
  });
  const { tasks } = s.w;
  let pages = 0;
  recordings = part(
    "recordings",
    createRecordings({
      computer: mac,
      tasks,
      personal,
      brains,
      show: bar,
      sign,
      own: ["Isaac"],
      mayLeave,
      note: (text) => void notes.push(text),
      openPage: () => pages++,
      tr,
      again: retry,
    }),
  );
  orders = createOrders({ personal, recordings, tasks, show: bar, tr });
  return Object.assign(s, {
    recordings,
    personal,
    again,
    book,
    mac,
    sign,
    brains,
    notes,
    offers,
    pages: () => pages,
    /** The user does this on the watched computer. */
    does: (...events) => events.forEach((e) => mac.now().watch?.on(e)),
    task: () => tasks.list().at(-1),
  });
}

module.exports = { together };
