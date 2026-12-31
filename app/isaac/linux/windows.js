// The list of windows for the parts above, and putting one in another place.
const { pause } = require("./input");
const { shared } = require("./screen");
const { fault } = require("./x11");

const places = {
  left: (a) => ({ ...a, w: Math.floor(a.w / 2) }),
  right: (a) => {
    const w = Math.ceil(a.w / 2);
    return { ...a, x: a.x + a.w - w, w };
  },
  top: (a) => ({ ...a, h: Math.floor(a.h / 2) }),
  bottom: (a) => {
    const h = Math.ceil(a.h / 2);
    return { ...a, y: a.y + a.h - h, h };
  },
  fill: (a) => a,
  center: (a, now) => {
    const [w, h] = [Math.min(now.w, a.w), Math.min(now.h, a.h)];
    const middle = (from, all, part) => Math.round(from + (all - part) / 2);
    return { x: middle(a.x, a.w, w), y: middle(a.y, a.h, h), w, h };
  },
};
const box = ({ x, y, w, h }) => ({ x, y, w, h });

function createWindows({ screen, apps }) {
  async function list(app) {
    if (app == null) {
      const all = (await screen.windows()).filter(
        (w) => !w.isOurs && w.layer >= 0,
      );
      return Promise.all(
        all.map(async (w) => ({
          id: w.id,
          layer: w.layer,
          pid: w.pid,
          app: w.pid ? (await apps.about(w.pid, w)).name : "",
          ...box(w),
          ...(w.clear && { clear: true }),
          ...(w.title &&
            !(await apps.isPrivate(w.pid, w)) && { title: w.title }),
        })),
      );
    }
    await apps.mayTouch(app);
    return (await screen.windowsOf(app)).map((w) => ({
      ref: `w${w.id}-${w.pid}`,
      title: w.title,
      pid: w.pid,
      ...box(w),
      ...(w.minimized && { minimized: true }),
      ...(w.main && { main: true }),
    }));
  }

  async function find(ref, app) {
    const [, id, pid] = /^w(\d+)-(\d+)$/.exec(ref ?? "") ?? [];
    if (ref != null && !id) throw fault("bad_request", "this is not a window");
    const owner = Number(pid ?? app);
    if (!Number.isInteger(owner))
      throw fault("bad_request", "'app' is missing");
    await apps.mayTouch(owner);
    const all = await screen.windowsOf(owner);
    if (id) {
      const one = all.find((w) => w.id === Number(id));
      if (!one) throw fault("stale", "this window is gone");
      return one;
    }
    const one =
      all.find((w) => w.main) ?? all.find((w) => !w.minimized) ?? all[0];
    if (!one) throw fault("not_found", "the app has no window");
    return one;
  }
  /** The answer has the area from before, for undo. */
  async function arrange(call, { ref, app, how, to }) {
    const isKnown =
      Object.hasOwn(places, how ?? "") || ["minimize", "restore"].includes(how);
    const isPlace =
      to &&
      [to.x, to.y, to.w, to.h].every(Number.isFinite) &&
      to.w > 0 &&
      to.h > 0;
    if (how != null ? !isKnown || to : !isPlace)
      throw fault("bad_request", "'how' is unknown, or 'to' is no area");
    const window = await find(ref, app);
    const again = async () =>
      (await screen.windowsOf(window.pid)).find((w) => w.id === window.id);
    const before = box(window);
    const act = async (work) => {
      call.mayAct();
      call.sent = true;
      await work();
    };
    if (how === "minimize" || how === "restore") {
      const isDown = how === "minimize";
      await act(() =>
        isDown ? screen.minimize(window.id) : screen.toFront(window.id),
      );
      // Some let it fly to its place, so it has to stand still too.
      let last = null;
      for (let n = 0; n < 30; n++) {
        await pause(50);
        const seen = await again();
        const isSo = !!seen?.minimized === isDown;
        const isStill =
          isDown || (last && seen.x === last.x && seen.h === last.h);
        last = seen;
        if (isSo && isStill) return { status: "done", via: "system", before };
      }
      throw fault("failed", "the window did not say that it is so");
    }
    if (window.states?.includes("_NET_WM_STATE_FULLSCREEN"))
      throw fault("not_available", "this window fills the whole screen");
    const areas = await screen.workAreas();
    const [area] = areas.toSorted(
      (a, b) => shared(b, window) - shared(a, window),
    );
    const goal = to
      ? {
          x: Math.round(to.x),
          y: Math.round(to.y),
          w: Math.round(to.w),
          h: Math.round(to.h),
        }
      : places[how](area, window);
    if (!areas.some((a) => shared(a, goal) > 0))
      throw fault("bad_request", "this area is on no screen");
    await act(() => screen.unlock(window.id)); // a maximised one would stay as it is
    await act(() => screen.move(window.id, goal));
    // Some keep a smallest size or whole lines. The place has to be right.
    let now = before;
    for (let n = 0; n < 12; n++) {
      await pause(50);
      now = box((await again()) ?? window);
      if (Math.abs(now.x - goal.x) < 30 && Math.abs(now.y - goal.y) < 30)
        return { status: "done", via: "system", before, now };
    }
    return { status: "unsure", via: "system", before, now };
  }
  return { arrange, list };
}

module.exports = { createWindows, places };
