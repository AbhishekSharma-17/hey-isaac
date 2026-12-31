// Steps that need no aim: apps, files, addresses, sound, windows, tabs,
// reminders, events and the clipboard.
const { webAddress, siteOf, mayOpen } = require("./address");
const { fault, later, within } = require("./faults");
const { whichApp } = require("./which-app");

const text = { type: "string", minLength: 1 };
const free = { kinds: [] };

// Files that can only be looked at. Everything else might be a program.
const documents =
  /\.(?:pdf|txt|md|rtf|docx?|xlsx?|pptx?|pages|numbers|key|csv|png|jpe?g|gif|heic|webp|svg|tiff?|mp[34]|m4[av]|mov|wav|epub)$/i;

const isDay = (value) => /^\d{4}-\d\d-\d\d$/.test(value);
/** A time as models write it: 2027-01-05T15:00, on this computer's clock. */
function timeOf(value, allDay) {
  if (value === undefined) return undefined;
  if (allDay) return value.slice(0, 10);
  // JavaScript reads a day alone in London's time.
  const time = Date.parse(isDay(value) ? `${value}T00:00` : value);
  if (Number.isNaN(time)) throw fault("failed", `“${value}” isn’t a time.`);
  return time;
}

function createOnSystem({ computer, handles, judge, eyes, letOut, mayLeave }) {
  const front = async () => {
    // Nobody is in front while Isaac's own window is. Then the last picture counts.
    const pid = (await computer.apps.front())?.pid ?? eyes.latest()?.app.pid;
    if (pid == null) throw fault("failed", "No app is in front.");
    return pid;
  };
  const isApp = (app, wanted) =>
    [app?.name, app?.bundle].some(
      (n) => n?.toLowerCase() === wanted.toLowerCase(),
    );

  const listed = (names) => names.map((name) => `“${name}”`).join(", ");
  function unknown(wanted, near = []) {
    const nearest = near.length ? ` The nearest: ${listed(near)}.` : "";
    return fault("failed", `I know no app called “${wanted}”.${nearest}`);
  }
  const isExact = (app) => /^\/|^[\w-]+(?:\.[\w-]+){2,}$/.test(app);

  /** Something new with an id, which can be removed again. */
  const adding = (name, place, description, fields) => ({
    name,
    description,
    input: {
      title: text,
      allDay: { type: "boolean" },
      notes: text,
      ...Object.fromEntries(fields.map((f) => [f, text])),
    },
    required: ["title", ...(name === "add_event" ? ["start"] : [])],
    risk: 1,
    lock: "none",
    undo: true,
    plan: async ({ input }) => {
      const given = ["start", "end", "due"].filter((key) => input[key]);
      const allDay =
        input.allDay ??
        (given.length > 0 && given.every((key) => isDay(input[key])));
      const times = given.map((key) => [key, timeOf(input[key], allDay)]);
      const item = { ...input, allDay, ...Object.fromEntries(times) };
      return {
        ...free,
        content: `Add ${JSON.stringify(input)}`,
        act: async ({ touch }) => {
          const result = await touch(place + ".add", item);
          return {
            ...result,
            ...(result.status === "done" && {
              undo: (back) => back(place + ".remove", result.id),
            }),
          };
        },
      };
    },
  });

  function openAddress(address, { me }) {
    const url = webAddress(address);
    if (!url)
      throw fault("refused", "Isaac opens only http and https addresses.");
    const asked = mayOpen(url, me) ? free : judge.addressQuestion(url);
    return {
      content: url.href,
      target: url.host,
      ...asked,
      act: async ({ touch }) => {
        const result = await touch("tabs.open", url.href);
        // A page may send one on to another address, so say where it ended.
        for (let i = 0; i < 10; i++) {
          const from = Date.now();
          const page = await within(3000, computer.page.address()).catch(
            () => null,
          );
          const at = webAddress(page?.url);
          if (at && siteOf(at) === siteOf(url))
            return {
              status: "done",
              via: "system",
              ...((await mayLeave(page.app?.pid ?? null, from, [page.url])) && {
                data: { page: page.url },
              }),
            };
          await later(300);
        }
        return {
          status: "unsure",
          via: result.via,
          message: "I opened the address, but I don’t see that page yet.",
        };
      },
    };
  }
  function openFile(id) {
    const { path, label, isFolder } = handles.get("file", id);
    // An app is a folder too, but it has an ending.
    const isPlain = isFolder && !/\.\p{L}[^/ ]*$/u.test(path);
    return {
      kinds: isPlain || documents.test(path) ? [] : ["run"],
      target: label,
      content: path,
      act: ({ touch }) => touch("files.open", path),
    };
  }

  const list = [
    {
      name: "open_app",
      description: "Open an app by its name, or bring it to the front.",
      input: { app: text },
      required: ["app"],
      risk: 1,
      lock: "screen",
      plan: async ({ input: { app: wanted } }) => {
        const all = isExact(wanted)
          ? []
          : await computer.apps.list().catch(() => []);
        const meant = whichApp(wanted, all);
        const app = meant.app?.name ?? wanted;
        return {
          ...free,
          opens: app,
          content: `Open ${app}`,
          act: async ({ touch }) => {
            const result = await touch("apps.open", app).catch((error) => {
              throw error.code === "not_found"
                ? unknown(wanted, meant.near)
                : error;
            });
            const now = await computer.apps.front().catch(() => null);
            if (isApp(now, app) || (now && now.pid === result.pid))
              return { status: "done", via: "system" };
            return {
              ...result,
              status: "unsure",
              message: "The app was opened, but it isn’t in front.",
            };
          },
        };
      },
    },
    {
      name: "quit_app",
      description:
        "Close an app, like Quit in its menu. An app with unsaved work asks the person first.",
      input: { app: text },
      required: ["app"],
      risk: 1,
      lock: "screen",
      plan: async ({ input: { app: wanted } }) => {
        const all = await computer.apps.list();
        const meant = isExact(wanted) ? {} : whichApp(wanted, all);
        const name = meant.app?.name ?? wanted;
        const running = all.filter((app) => app.pid && isApp(app, name));
        return {
          ...free,
          again: true,
          opens: name,
          content: `Close ${name}`,
          act: async ({ touch }) => {
            if (meant.near) throw unknown(wanted, meant.near);
            for (const { pid } of running) {
              const result = await touch("apps.quit", pid);
              if (result.status !== "done")
                return {
                  ...result,
                  message: `${name} is still open. It may be asking about unsaved work.`,
                };
            }
            return {
              status: "done",
              via: "system",
              ...(!running.length && { message: `${name} wasn’t open.` }),
            };
          },
        };
      },
    },
    {
      name: "list_apps",
      description:
        "Names of all apps on this computer, the open ones first. Only if open_app didn’t find it, or to see which app could do something.",
      input: {},
      risk: 0,
      lock: "none",
      plan: async () => ({
        ...free,
        act: async () => {
          const from = Date.now();
          const all = await computer.apps.list();
          const names = (some) => some.map((app) => app.name).join(", ");
          const [open, others] = [
            all.filter((a) => a.pid),
            all.filter((a) => !a.pid),
          ];
          const said = `Open: ${names(open)}\nNot open: ${names(others)}`;
          await letOut(null, from, [said]);
          return { status: "done", via: "system", data: { text: said } };
        },
      }),
    },
    {
      name: "menu_bar_icon",
      description:
        "The icons at the right end of the menu bar, of programs such as a VPN. Without app: which there are. With app: what is in its menu. With path too: choose that item, by its names.",
      available: () => !!computer.supports?.("icons.menu"),
      input: {
        app: text,
        path: { type: "array", items: { type: "string" }, minItems: 1 },
      },
      risk: 1,
      lock: "screen",
      plan: async ({ input: { app: wanted, path }, step, me }) => {
        if (!wanted && path) throw fault("failed", "Say which app’s icon.");
        const all = await computer.icons.list();
        const read = (said) => ({
          status: "done",
          via: "system",
          data: { text: said },
        });
        if (!wanted)
          return {
            ...free,
            act: async () => read(listed(all.map((app) => app.name))),
          };
        const { app, near } = whichApp(wanted, all);
        if (!app)
          throw fault(
            "failed",
            `No icon belongs to “${wanted}”. There are: ${listed(near)}.`,
          );
        const readable = async (titles) =>
          (await eyes.titles("icon", app.pid, titles)).titles;
        const asked = path
          ? await judge.menu({
              step,
              me,
              facts: { app: { name: app.name, kind: "other" }, web: false },
            })
          : free;
        return {
          ...asked,
          act: async ({ touch }) => {
            try {
              const got = path
                ? await touch("icons.menu", path, app.pid)
                : await computer.icons.menu([], app.pid);
              if (!got.titles) return got;
              const titles = await readable(got.titles);
              if (!titles)
                throw fault("refused", "What this icon shows is private.");
              return read(titles.join("\n"));
            } catch (error) {
              if (error.code === "not_available")
                throw fault(
                  "failed",
                  "This icon has no menu that I can read. Try open_app with its name, or System Settings.",
                );
              if (!error.titles) throw error;
              const titles = await readable(error.titles);
              return {
                status: "failed",
                message: "There is no such item.",
                ...(titles?.length && { data: { text: titles.join("\n") } }),
              };
            }
          },
        };
      },
    },
    {
      name: "open",
      description:
        "Open a web address in the browser, or a file that find_files found. Give address or file.",
      input: { address: text, file: text },
      risk: 1,
      lock: "screen",
      plan: async (ctx) => {
        const { address, file } = ctx.input;
        if (!address === !file)
          throw fault("failed", "Give an address or a file, and not both.");
        return address ? openAddress(address, ctx) : openFile(file);
      },
    },
    {
      name: "find_files",
      description: "Find files by words in their name.",
      input: {
        words: text,
        kind: {
          type: "string",
          enum: "folder pdf picture film sound text presentation spreadsheet archive".split(
            " ",
          ),
        },
      },
      required: ["words"],
      risk: 0,
      lock: "none",
      plan: async ({ input: { words, kind } }) => ({
        ...free,
        act: async () => {
          const from = Date.now();
          const found = await computer.files.find(words, { kind, max: 20 });
          await letOut(
            null,
            from,
            found.map((f) => f.path),
          );
          const results = found.map(({ path, name }) =>
            handles.keep(
              "file",
              name,
              { path, isFolder: kind === "folder" },
              (a, b) => a.path === b.path && a.isFolder === b.isFolder,
            ),
          );
          return results.length
            ? { status: "done", via: "system", data: { results } }
            : {
                status: "failed",
                message: "I found no file with these words.",
              };
        },
      }),
    },
    {
      name: "show_file",
      description: "Show a found file in its folder.",
      input: { file: text },
      required: ["file"],
      risk: 1,
      lock: "screen",
      plan: async ({ input }) => {
        const { path } = handles.get("file", input.file);
        return { ...free, act: ({ touch }) => touch("files.show", path) };
      },
    },
    {
      name: "media",
      description:
        "Play or pause music and video, or go to the next or previous.",
      input: {
        do: { type: "string", enum: ["play", "pause", "next", "previous"] },
      },
      required: ["do"],
      risk: 1,
      lock: "none",
      plan: async ({ input }) => ({
        ...free,
        again: true,
        act: async ({ touch }) => {
          const result = await touch("media", input.do).catch((error) => {
            if (input.do !== "play" || error.code !== "not_available")
              throw error;
            throw fault("failed", "Something else is already playing.");
          });
          return result.changed === false
            ? { ...result, message: "Nothing was playing." }
            : result;
        },
      }),
    },
    {
      name: "volume",
      description:
        "Set the volume with level, from 0 to 100, or change it. Give one of the two.",
      input: {
        level: { type: "number", minimum: 0, maximum: 100 },
        change: { type: "string", enum: ["up", "down", "mute", "unmute"] },
      },
      risk: 1,
      lock: "none",
      undo: true,
      plan: async ({ input: { level, change } }) => {
        if ((level === undefined) === (change === undefined))
          throw fault("failed", "Give a level or a change, and not both.");
        const by = { up: 15, down: -15 }[change];
        const muted = { mute: true, unmute: false }[change];
        return {
          ...free,
          again: true,
          act: async ({ touch }) => {
            const to = by
              ? Math.min(100, Math.max(0, (await touch("volume")).level + by))
              : level;
            const { before, ...result } = await touch("volume", to, muted);
            return {
              ...result,
              ...(before && {
                undo: (back) => back("volume", before.level, before.muted),
              }),
            };
          },
        };
      },
    },
    {
      name: "arrange_windows",
      description: "Move the window in front.",
      input: {
        how: {
          type: "string",
          enum: "left right top bottom fill center minimize restore".split(" "),
        },
      },
      required: ["how"],
      risk: 1,
      lock: "app",
      undo: true,
      plan: async ({ input: { how } }) => {
        const app = await front();
        return {
          ...free,
          again: true,
          act: async ({ touch }) => {
            // After “minimize” another window is in front, so undo needs this one.
            const all = await computer.windows.list(app).catch(() => []);
            const ref = all.find((w) => w.main && !w.minimized)?.ref;
            const at = ref && how !== "restore" ? { ref } : { app };
            const result = await touch("windows.arrange", { ...at, how });
            const to = result.before;
            const old = how === "minimize" ? { how: "restore" } : { to };
            return {
              ...result,
              ...(to && {
                undo: (back) =>
                  back("windows.arrange", { ...at, ...old }).catch((error) => {
                    // A window with a new title has a new ref.
                    if (error.code !== "stale") throw error;
                    return back("windows.arrange", { app, ...old });
                  }),
              }),
            };
          },
        };
      },
    },
    {
      name: "browser_tab",
      description: "List the browser’s tabs, or switch to one of them.",
      input: { do: { type: "string", enum: ["list", "switch"] }, tab: text },
      required: ["do"],
      risk: 1,
      lock: "app",
      plan: async ({ input }) => {
        if (input.do === "switch") {
          const { ref } = handles.get("tab", input.tab ?? "");
          return {
            ...free,
            again: true,
            act: ({ touch }) => touch("tabs.switch", ref),
          };
        }
        const app = await front();
        return {
          ...free,
          act: async () => {
            const tabs = await computer.tabs.list(app);
            const names = tabs.map((t) => t.title);
            const { titles, message, held } = await eyes.titles(
              "tabs",
              app,
              names,
            );
            if (held === "password") throw fault("held_back", "");
            if (!titles) return { status: "refused", message };
            const results = tabs
              .filter((t) => titles.includes(t.title))
              .map(({ ref, title }) =>
                handles.keep("tab", title, { ref }, (a, b) => a.ref === b.ref),
              );
            return { status: "done", via: "system", data: { results } };
          },
        };
      },
    },
    adding(
      "add_reminder",
      "reminders",
      "Add a reminder. due: a time such as 2027-01-05T15:00.",
      ["due", "list"],
    ),
    adding(
      "add_event",
      "calendar",
      "Add an event to the calendar. start and end: times such as 2027-01-05T15:00.",
      ["start", "end", "place", "calendar"],
    ),
    {
      name: "clipboard",
      description: "Read the clipboard, or put text on it.",
      input: { do: { type: "string", enum: ["read", "write"] } },
      required: ["do"],
      risk: 1,
      lock: "none",
      waits: true, // for the step before it, so that a paste gets what it showed
      undo: true,
      plan: async ({ input, step }) => {
        if (input.do === "read")
          return {
            ...free,
            act: async () => {
              const copiedFrom = await judge.notSecret();
              if (copiedFrom && (await eyes.permission(copiedFrom)) === "no")
                throw fault(
                  "refused",
                  "You chose not to share what is in the app this was copied from.",
                );
              const from = Date.now();
              const { text: held } = await computer.clipboard.read();
              await letOut(null, from, [held]);
              return {
                status: "done",
                via: "system",
                data: { text: held ?? "" },
              };
            },
          };
        if (!step.text) throw fault("failed", "The text is missing.");
        return {
          ...free,
          again: true,
          act: async ({ touch }) => {
            // A secret is neither read nor put back.
            const old = await judge
              .notSecret()
              .then(() => computer.clipboard.read())
              .catch(() => null);
            const result = await touch("clipboard.write", step.text);
            return {
              ...result,
              ...(old?.text && {
                undo: (back) => back("clipboard.write", old.text),
              }),
            };
          },
        };
      },
    },
  ];
  return { list };
}

module.exports = { createOnSystem };
