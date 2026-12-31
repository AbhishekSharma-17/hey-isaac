// Opening a page, and waiting for one that a click asked for.
const { no, stopped } = require("./input");

const MOST_TABS = 5;
const loadMs = 15_000;
const answerMs = 10_000; // for a page or file that a click asked for

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** newTab(now) -> a tab in front. activate(now, tab). See index.js. */
function createGoing({ activate, newTab }) {
  /**
   * Call it before a step in a page. What it answers with waits until the page or
   * file that the step asked for is there. False if that takes too long.
   */
  function answering(now, tab, isOver) {
    const [since, files] = [Date.now(), now.files.count()];
    const { id } = tab.contents;
    const isOpen = () =>
      !isOver() &&
      now.files.count() === files &&
      (tab.isAsking() || now.guard.asksForFile(id, since));
    return async () => {
      // The word that it goes somewhere can come a moment after the click.
      await wait(100);
      const start = Date.now();
      while (isOpen() && Date.now() - start < answerMs) await wait(20);
      return !isOpen();
    };
  }

  /** Where a page goes: a tab of its own while there is room. */
  async function goTo(now, url, { may, isOver }) {
    const { active } = now;
    const isRoom = now.tabs.length < MOST_TABS;
    const tab = isRoom && active?.url() ? await newTab(now) : active;
    if (now.active !== tab) activate(now, tab);
    now.note = null;
    const { id } = tab.contents;
    const [from, files] = [tab.url(), now.files.count()];
    if (!may()) throw stopped();
    const answered = answering(now, tab, isOver);
    const end = tab.load(url).then(
      () => ({}),
      (error) => ({ error }),
    );
    const until = Date.now() + loadMs;
    let got;
    while (!(got = await Promise.race([end, wait(50)]))) {
      if (isOver()) {
        if (!tab.contents.isDestroyed()) tab.contents.stop();
        throw stopped();
      }
      if (Date.now() > until) return { message: "It is still loading." };
    }
    const why = now.guard.refusal(id);
    if (why) throw no(why);
    if (got.error) {
      // A file is no page, and a page may go on to another before it is there.
      const { code, message } = got.error;
      const isOther =
        /ERR_ABORTED|ERR_FAILED/.test(code ?? message) &&
        (await answered()) &&
        (now.files.count() > files || tab.url() !== from);
      if (!isOther) throw no("This page didn’t open.");
    }
    const page = tab.url();
    return page && (!got.error || page !== from) ? { data: { page } } : {};
  }

  return { answering, goTo };
}

module.exports = { MOST_TABS, createGoing };
