// Steps in Isaac's own browser. They are judged by the same rules as steps on the
// screen: this file only makes the browser look like the computer to them. It
// is the only one that calls browser.act().
const { isEngine, looksLikeAddress, webAddress } = require("./address");
const { controlAt, createFacts, isSearch } = require("./facts");
const { fault, within } = require("./faults");
const { chordMeans, parseChord } = require("./keys");
const { isBox } = require("./risk");
const { maySearch, wrote, wroteWords } = require("./words");
const { createHandles } = require("./handles");
const { createJudge } = require("./judge");
const { createOnScreen } = require("./on-screen");
const { createTouch } = require("./touch");
const { signIn } = require("../sign-in");

const own = "Isaac’s browser";
const search = "https://www.google.com/search?q=";
const onPages = [
  "press",
  "click",
  "fill",
  "press_keys",
  "scroll",
  "read_window",
];
/** With these a task leaves the browser for the user's own screen. */
const leaving = ["open", "open_app"];
const never = ["clipboard"]; // it is the user's, and a page could get it

const text = { type: "string", minLength: 1 };
const free = { kinds: [] };
const noClipboard = async () => {
  throw fault("refused", "Isaac’s own browser never uses the clipboard.");
};

/**
 * The browser, with the functions of a computer that judging and acting need.
 * wanted() -> { may, isOver } of the step that is on now, for each of its events.
 */
function asComputer(browser, wanted) {
  let last = Promise.resolve(null); // what the gate judges by, as it was read
  /** Like the computer, it throws if it knows that nothing happened. */
  async function act(step) {
    const result = await browser.act(step, wanted());
    if (["failed", "refused"].includes(result.status))
      throw fault(result.status, result.message);
    return result;
  }
  /** The page and the control as they were judged. The browser compares them. */
  const judged = async (find = () => undefined) => {
    const seen = await last;
    return {
      page: seen?.webAreas[0].url ?? "",
      was: find(seen?.controls ?? []),
    };
  };
  const onControl = async (what, ref, more) => {
    const was = await judged((all) => all.find((c) => c.ref === ref));
    return act({ do: what, ref, ...was, ...more });
  };
  const linkOf = async (ref) =>
    (await last)?.controls.find((c) => c.ref === ref)?.link ?? null;

  return {
    read(_pid, options) {
      const now = browser.read(options);
      if (options.texts) last = now;
      return now;
    },
    readText: (ref) => browser.text(ref),
    page: { address: async () => ({ url: (await last).webAreas[0].url }) },
    links: { addressAt: linkOf },
    press: (ref) => onControl("click", ref),
    setText: (ref, words) => onControl("fill", ref, { text: words }),
    scrollIntoView: (ref) => act({ do: "reveal", ref }),
    async pointer({ kind, ref, x, y, down, right }) {
      if (kind === "scroll") return act({ do: "scroll", x, y, down, right });
      if (ref) return onControl("click", ref);
      const at = { x, y };
      return act({
        do: "click",
        ...at,
        ...(await judged((all) => controlAt(all, at))),
      });
    },
    async keys(chord, { times = 1 }) {
      const { page, was } = await judged((all) =>
        all.find((c) => c.state?.focused),
      );
      return act({ do: "keys", chord, times, page, focused: was?.ref });
    },
    // The computer has no twin for the rest of the browser's steps.
    program: { start: act },
    clipboard: { info: noClipboard, read: noClipboard },
    apps: { front: async () => (await last)?.app ?? null },
    windows: {},
    files: {},
    tabs: {},
    calendar: {},
    reminders: {},
  };
}

/** Pages write spaces as they like, but a lost line break is another text. */
function isSameText(box, there, wanted) {
  const same = (tidy) => tidy(there) === tidy(wanted);
  // A list has its own capitals.
  if (box.role === "combo box")
    return same((t) => t.replace(/\s+/g, " ").trim().toLowerCase());
  return same((t) =>
    t
      .split(/[\r\n\v\f\u0085\u2028\u2029]+/)
      .map((line) => line.replace(/[^\S\t]+/g, " ").trim())
      .filter(Boolean)
      .join("\n"),
  );
}

/**
 * The rules of the screen, and one more: a page gets every letter at once, before
 * anybody presses “Send”. So whatever the user didn't write exactly so asks first.
 */
function stricter(judge) {
  return {
    ...judge,
    async fill(given) {
      const asked = await judge.fill(given);
      const { facts, me, step } = given;
      const site = webAddress(facts.page);
      const isFree = !isSearch(facts.control ?? facts.focused)
        ? wrote(me.own, step.text)
        : wroteWords(me.own, step.text) ||
          (site &&
            (isEngine(site) || me.knows(site)) &&
            maySearch(me.spoken, step.text));
      if (!step.text || isFree) return asked;
      const host = site?.host;
      return {
        ...asked,
        kinds: ["send"],
        target: host ?? "a page whose address I can’t read",
        content: step.text,
        receipt: [{ label: "To", value: host ?? "I can’t read who gets it." }],
      };
    },
    /** Words for the search of the address bar. */
    search: (words, me) =>
      maySearch(me.spoken, words)
        ? free
        : { kinds: ["send"], target: "your search engine", content: words },
    async keys(given) {
      const { focused } = given.facts;
      const chord = parseChord(given.step.text);
      const means = chord && chordMeans(chord);
      if (means === "typing" || (means === "space" && isBox(focused)))
        throw fault("refused", "Use fill to write in a page, and not keys.");
      return judge.keys(given);
    },
  };
}

/** Everything the gate needs to work in the browser. all: its other actions. */
function createOnPages({ browser, eyes, tasks, asks, pause, all, tr }) {
  let wanted; // { may, isOver } of the step in the browser. There is only one
  const computer = asComputer(browser, () => wanted);
  const seeing = {
    latest: () => null, // the page is asked itself which one is in front
    find: (target, frameId, use) => eyes.find(target, frameId, use, "browser"),
    text: (ref) => eyes.text(ref, "browser"),
  };
  const facts = createFacts({ computer, eyes: seeing });
  const judge = stricter(createJudge({ computer, ...facts }));
  const handles = createHandles();
  const touching = createTouch({ computer, tasks, asks });
  const { list } = createOnScreen({ facts, eyes: seeing, judge, isSameText });

  function forStep(step) {
    const { taskId, epoch, frameId } = step;
    const now = { taskId, epoch, ...(frameId != null && { frameId }) };
    const epochNow = () => tasks.list().find((t) => t.id === taskId)?.epoch;
    wanted = {
      may: () => tasks.mayAct(now) === true,
      isOver: () => epochNow() !== epoch,
    };
    return touching.forStep(step);
  }
  /** Taking something back is the user's own click and belongs to no task. */
  function back(...call) {
    wanted = undefined;
    return touching.back(...call);
  }
  const does = (touch, step) => touch("program.start", step);

  // ---- Files that a page wants to give (WEB-6)

  let step = null; // the task whose step may have asked for it
  let file = Promise.resolve(null); // what came of the last one
  async function download({ id, name, size, address }) {
    const { isOver } = (step && wanted) ?? {};
    const drop = () => browser.act({ do: "drop", id });
    const { answer } = await asks
      .ask(
        {
          ...(step && { taskId: step }),
          kind: "download",
          app: own,
          target: URL.parse(address)?.host || "a page",
          content: name,
          receipt: [
            ...(size ? [{ label: "Size", value: size }] : []),
            { label: "From", value: address },
          ],
        },
        {},
      )
      .catch(async (error) => {
        await drop();
        throw error;
      });
    if (answer === "yes") return browser.act({ do: "save", id }, { isOver });
    await drop();
    return { status: "refused", message: `“${name}” wasn’t downloaded.` };
  }
  browser.on("Download", (wanted) => {
    file = download(wanted).catch((error) => {
      console.error("A download failed:", error);
      return { status: "failed", message: "The download didn’t work." };
    });
  });
  /** A step that starts a download is over when that is. */
  const withFile = (action) => ({
    ...action,
    async plan(ctx) {
      const plan = await action.plan(ctx);
      const act = async (given) => {
        step = ctx.taskId;
        file = Promise.resolve(null);
        try {
          const result = await plan.act(given);
          const got = await file;
          return got ? { ...result, ...got, via: "browser" } : result;
        } finally {
          step = null;
        }
      };
      return { ...plan, act };
    },
  });

  // ---- What only the browser has

  /** Words are searched for, like in the address bar of any browser. */
  function browse({ me, input }) {
    const given = input.address.trim();
    const isAddress = looksLikeAddress(given);
    const url = webAddress(
      isAddress ? given : search + encodeURIComponent(given),
    );
    if (!url)
      throw fault("refused", "Isaac’s own browser opens only websites.");
    if (url.protocol === "http:") url.protocol = "https:";
    const asked = isAddress
      ? judge.typed(url.href, me)
      : judge.search(given, me);
    return {
      content: url.href,
      target: url.host,
      ...asked,
      opens: own,
      act: async ({ touch }) => {
        const result = await does(touch, { do: "open", url: url.href });
        // Seeing it is an extra, so the step counts also without.
        if (input.window != null)
          await browser.show(input.window).catch(() => {});
        return result;
      },
    };
  }
  async function tab({ input }) {
    if (input.do === "back")
      return {
        ...free,
        again: true,
        act: ({ touch }) => does(touch, { do: "back" }),
      };
    if (input.do !== "list") {
      const { id } = handles.get("tab", input.tab ?? "");
      const what = { do: input.do, tab: id };
      return { ...free, again: true, act: ({ touch }) => does(touch, what) };
    }
    const act = async () => {
      const results = (await within(5000, browser.tabs())).map(
        ({ id, title }) =>
          handles.keep("tab", title, { id }, (a, b) => a.id === b.id),
      );
      return { status: "done", via: "browser", data: { results } };
    };
    return { ...free, act };
  }
  const extra = [
    {
      name: "browse",
      description:
        "Open a web address in Isaac’s own browser, or search the web there. address: an address, or the words to search for. window: true if the person wants to watch it, false if it stays hidden.",
      input: { address: text, window: { type: "boolean" } },
      required: ["address"],
      risk: 1,
      lock: "none",
      plan: async (ctx) => browse(ctx),
    },
    {
      name: "look_at_browser",
      description:
        "Go to Isaac’s own browser, which is open on the screen, to see and use the page in it.",
      risk: 0,
      lock: "none",
      available: () => !!browser.shown(),
      plan: async () => ({
        ...free,
        act: async () => ({ status: "done", via: "browser" }),
      }),
    },
    {
      // Its lock brings the task to the screen, so there is nothing to do here.
      name: "look_at_screen",
      description:
        "Leave Isaac’s own browser and go on with the person’s apps and windows.",
      risk: 0,
      lock: "screen",
      plan: async () => ({ ...free, act: async () => ({ status: "done" }) }),
    },
    {
      name: "browser_tab",
      description:
        "List the tabs of Isaac’s own browser, switch to one, close one, or go back a page.",
      input: {
        do: { type: "string", enum: ["list", "switch", "close", "back"] },
        tab: text,
      },
      required: ["do"],
      risk: 1,
      lock: "app",
      plan: tab,
    },
    {
      name: "use_login",
      description:
        "Let the user sign in on this page. Isaac never fills in passwords in its own browser.",
      risk: 1,
      lock: "app",
      plan: async ({ taskId }) => ({
        ...free,
        again: true,
        act: async ({ touch }) => {
          await does(touch, { do: "signIn" });
          pause("login", taskId);
          return { status: "refused", message: tr(signIn) };
        },
      }),
    },
  ];

  const mine = [
    ...list
      .filter(({ name }) => onPages.includes(name))
      .map((action) => ({
        ...action,
        lock: action.lock === "none" ? "none" : "app",
      })),
    ...extra,
  ].map(withFile);
  const others = [...all.values()].filter(
    ({ name, lock }) =>
      !mine.some((m) => m.name === name) &&
      !never.includes(name) &&
      (lock === "none" || leaving.includes(name)),
  );
  return {
    all: new Map([...mine, ...others].map((action) => [action.name, action])),
    own: new Set(mine),
    /** With these a task on the screen goes there. */
    ways: mine.filter(({ name }) =>
      ["browse", "look_at_browser"].includes(name),
    ),
    forStep,
    back,
  };
}

module.exports = { createOnPages };
