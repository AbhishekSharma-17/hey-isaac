// What the gate can have done in the browser. Each step looks once more: if the
// address or the control isn't what the gate judged, nothing happens.
const { controlAt } = require("../hands/facts");
const { signIn } = require("../sign-in");
const { createInput, no, stopped } = require("./input");
const { isOnTop } = require("./page");

const lineEnd = /[\r\n\v\f\u0085\u2028\u2029]/;
const noPasswords = "Isaac never types into a password box.";

const print = (c) =>
  c
    ? JSON.stringify([c.ref, c.role, c.name, c.link, !!c.state?.disabled])
    : "nothing";

/**
 * The page as it is now, if it still is what the gate judged. page: its address.
 * was: the control as the gate saw it, found by its ref or by a place.
 */
async function same(now, { page, was, ref, x, y }) {
  const seen = await now.look.read();
  if (seen.url !== (page ?? ""))
    throw no("The address changed, so nothing was done. Look again.");
  const control = ref
    ? seen.controls.find((c) => c.ref === ref)
    : controlAt(seen.controls, { x, y });
  if ((ref && !control) || print(control) !== print(was))
    throw no("It has changed, so nothing was done. Look again.");
  if (control?.state?.disabled) throw no("It is greyed out right now.");
  return { seen, control };
}

/** The same, and a click at this place reaches it. at: null for its middle. */
async function reachable(now, given, at) {
  const { seen, control } = await same(now, given);
  if (!control) return { seen, frames: seen.frames };
  const where = seen.where.get(control.ref);
  if (where.how === "pick")
    throw no("Use fill with the words of the choice, or with the value.");
  if (!(await isOnTop(seen.tab, seen, control.ref, at)))
    throw no("Something else is on top of it.");
  return { seen, control, frames: [where] };
}

/** Each step gets { may, isOver }: is it still wanted, and is its task over? */
function createSteps({
  open,
  goTo,
  answering,
  activate,
  closeTab,
  changed,
  tr,
}) {
  const allow = (may) => {
    if (!may()) throw stopped();
  };
  /** Does the step in this tab, and waits for the page or file it asked for. */
  async function withAnswer(now, tab, isOver, act) {
    const answered = answering(now, tab, isOver);
    const result = await act();
    if (result?.status || (await answered())) return result;
    return { status: "unsure", message: "The website hasn’t answered yet." };
  }
  return {
    async open(old, { url }, task) {
      const address = await old.guard.check(url);
      allow(task.may);
      // Meanwhile its last page can have closed itself, and the window with it.
      const now = await open();
      now.isOver = task.isOver;
      return goTo(now, address, task);
    },
    async back(now, _given, { may }) {
      const { navigationHistory } = now.active.contents;
      if (!navigationHistory.canGoBack())
        throw no("There is nothing to go back to.");
      allow(may);
      navigationHistory.goBack();
    },
    async switch(now, { tab: id }, { may }) {
      const tab = now.tabs.find((t) => t.id === id);
      if (!tab) throw no("There is no such tab.");
      allow(may);
      activate(now, tab);
    },
    async close(now, { tab: id }, { may }) {
      allow(may);
      now.byIsaac = now.tabs.length === 1 && now.tabs[0].id === id;
      closeTab(now, id);
    },
    /**
     * A page can put something else under the pointer as soon as that comes. So
     * it goes there first, and everything is checked once more before the press.
     */
    async click(now, given, { may, isOver }) {
      const { ref, x, y } = given;
      const first = await reachable(now, given, ref ? null : { x, y });
      const { tab, area } = first.seen;
      const input = createInput(tab, may);
      const at = ref ? input.middleOf(first.control, area) : { x, y };
      await input.moveTo(at, first.frames);
      const { seen, frames } = await reachable(now, given, at);
      if (seen.tab !== tab) throw no("Another tab is open now. Look again.");
      return withAnswer(now, tab, isOver, () => input.press(at, frames));
    },
    async fill(now, given, { may }) {
      const { seen, control } = await same(now, given);
      if (control.role === "password box") throw no(noPasswords);
      const input = createInput(seen.tab, may);
      const where = seen.where.get(given.ref);
      if (where.how === "pick") return input.pickValue(where, given.text);
      if (where.node.tag === "INPUT" && lineEnd.test(given.text))
        throw no("This box takes no text with several lines.");
      await input.focus(where);
      const { control: box } = await same(now, given);
      if (!box.state?.focused) throw no("The cursor isn’t in that box.");
      return input.replace(given.text);
    },
    /** focused: the ref of what had the cursor when the gate judged it. */
    async keys(now, { page, chord, times, focused }, { may, isOver }) {
      const seen = await now.look.read();
      const [at, other] = seen.controls.filter((c) => c.state?.focused);
      if (other) throw no("I can’t tell where the cursor is.");
      if (seen.url !== (page ?? "") || at?.ref !== focused)
        throw no("The cursor is somewhere else now. Look again.");
      if (at?.role === "password box") throw no(noPasswords);
      return withAnswer(now, seen.tab, isOver, () =>
        createInput(seen.tab, may).chord(chord, times),
      );
    },
    async scroll(now, given, { may }) {
      const { tab, frames } = await now.look.read();
      return createInput(tab, may).scroll(given, frames);
    },
    async reveal(now, { ref }, { may }) {
      const { tab, where } = await now.look.read();
      if (!where.has(ref)) throw no("It isn’t there any more.");
      return createInput(tab, may).reveal(where.get(ref));
    },
    /** The user signs in, in the window itself. */
    async signIn(now, _given, { may }) {
      allow(may);
      now.note = tr(signIn);
      changed(now);
      now.window.show();
    },
    async save(now, { id }, { isOver }) {
      const { name, isOneOfSeveral } = await now.files.save(id, isOver);
      const saved = tr("“{name}” is in Downloads.", { name });
      const more = tr("The page offered more files, but I took only this one.");
      return { message: isOneOfSeveral ? `${saved} ${more}` : saved };
    },
    drop: async (now, { id }) => now.files.drop(id),
  };
}

module.exports = { createSteps };
