// Brains: which model answers what, in which words, with which key and for how
// much. It decides nothing about the computer. app/isaac/parts.js lists what it offers.
const { files } = require("./files");
const { lock } = require("./lock");
const { keyring } = require("./keyring");
const { chatgpt, usagePage } = require("./chatgpt");
const { costs } = require("./cost");
const { decide } = require("./decisions");
const { listModels, listSpeech } = require("./catalog");
const { listenAlong, canListen } = require("./live-speech");
const { listen, speechModels, wake } = require("./speech");
const { speechLimit } = require("./speech-limit");
const { tryout, verdict } = require("./tryout");
const { thinking } = require("./think");
const { services, builtIn, isDecider, known, startWith } = require("./models");
const { writing } = require("./write");
const { createLive } = require("./live");
const { headers } = require("./chat");
const { responsesAt } = require("./responses");
const { Failure } = require("./failure");

const minute = 60_000;
const rest = 5 * minute;

const lines = (v) => [v].flat().filter(Boolean).join("\n\n");
const monthDay = (at) => new Date(at).toDateString();

/**
 * createBrains({ request, openSocket?, storage, openPage, folder, gate, personal, commands, now })
 * request: like the browser's own, with the system's proxy. storage: Electron's safeStorage.
 * openPage(url) opens the user's normal browser. folder: where Brains keeps its files.
 *
 * Settings it reads: models { decide, fast, deep: { connection, model, thinking } },
 * decisions: whether the decision model is on, hurry: the plan's faster lane,
 * decisionModels [model, …] that passed the test on 150 screens, monthlyLimit in dollars or null,
 * whenPlanIsUp { fast, deep } for the time after the ChatGPT plan's limit.
 *
 * think(role, input): input { taskId, epoch, request, corrections?, words?, view or null, held?,
 * playbookId?, plan?, stepId?, last?, talk?, read?, results?, failed? }. words: only what the person said,
 * because Isaac writes some corrections. talk: the conversation so far, also of other requests. held: why there is no view. last: what just happened.
 * read: [{ what, text }], what the last steps read.
 * failed: the `usage.role` of the answer that changed nothing.
 */
function createBrains({
  request,
  openSocket,
  storage,
  openPage,
  folder,
  gate,
  personal,
  commands,
  compare,
  now = Date.now,
}) {
  const store = files(folder);
  const safe = lock(storage);
  const open = openSocket && createLive({ request, open: openSocket });
  const listeners = [];
  const tell = (event, ...args) => {
    for (const [wanted, listener] of [...listeners])
      if (wanted === event) listener(...args);
  };
  const ring = keyring({ files: store, lock: safe });
  const plan = chatgpt({ request, files: store, lock: safe, openPage, now });
  const money = costs({
    files: store,
    now,
    limit: () => personal.get("monthlyLimit") ?? null,
    tell,
  });
  /** Books one request of ours. usage: its counts, or true if nobody said them. */
  function spent({ line, model, role, taskId, playbookId }, usage) {
    const lost = usage === true;
    const one = {
      connection: line.id,
      model,
      role,
      ...(taskId && { taskId }),
      ...(playbookId && { playbookId }),
      ...(lost ? { newIn: 0, cacheRead: 0, cacheWrite: 0, out: 0 } : usage),
    };
    money.book(one, lost);
    return one;
  }

  // What the one-time tests found: { "connection/model": { chat, decide } }
  let profiles = store.read("models") ?? {};
  const saveProfiles = (next) => {
    store.write("models", next);
    profiles = next;
  };
  const tested = (connection, model) => profiles[`${connection}/${model}`];

  const isReady = (id) =>
    id === "chatgpt"
      ? plan.signedIn()
      : ring.list().some((c) => c.id === id && c.ready);
  const canThink = (id) => isReady(id) && !services[id]?.speechOnly;
  // Which of OpenRouter's models answer questions with fixed answers, from its list.
  let deciders = store.read("deciders") ?? [];
  const line = async (id) => {
    const live = open && services[id]?.live && { request: open.ask };
    if (id === "chatgpt")
      return {
        id,
        ...services.chatgpt,
        ...live,
        key: await plan.access(),
        hurry: personal.get("hurry"),
      };
    const own = { ...ring.line(id), ...live };
    return id === "openrouter" ? { ...own, deciders } : own;
  };
  /** Opens a connection ahead, where the service offers that. */
  async function ready() {
    const use = open && chosenNow("deep");
    if (!use || !services[use.connection]?.live || !canThink(use.connection))
      return;
    const { base, key } = await line(use.connection);
    open.ready(responsesAt(base), headers(key));
  }

  /** What someone chose for a role: in the playbook, in Settings, or by the keys they have. */
  function chosen(role, playbookId) {
    const own =
      playbookId &&
      personal.playbooks().find((p) => p.id === playbookId)?.models?.[role];
    const choice = own ?? personal.get("models")?.[role];
    if (choice) return choice;
    const ready = [
      ...ring
        .list()
        .filter((c) => c.ready)
        .map((c) => c.id),
    ];
    if (plan.signedIn()) ready.push("chatgpt");
    const start = startWith(
      role,
      ready,
      role === "decide" ? personal.get("decisionModels") : undefined,
    );
    if (start?.connection !== "chatgpt") return start;
    const model = plan.notHeavier(start.model);
    return model && { ...start, model };
  }

  let planUpUntil = 0;
  /** The same, but for a while after the plan's limit what someone chose for that time. */
  function chosenNow(role, playbookId) {
    const use = chosen(role, playbookId);
    return use?.connection === "chatgpt" && now() < planUpUntil
      ? (personal.get("whenPlanIsUp")?.[role] ?? use)
      : use;
  }
  async function resolve(role, { taskId, playbookId }, planUp) {
    if (planUp) {
      if (!personal.get("whenPlanIsUp")?.[role]) throw planUp;
      planUpUntil = now() + rest;
      await withinLimit({ taskId, playbookId }); // from here on it costs money
    }
    let use = chosenNow(role, playbookId);
    if (!use && plan.signedIn() && !plan.models().length) {
      await plan.update(); // it failed at the sign-in
      use = chosen(role, playbookId);
    }
    if (!use || !canThink(use.connection)) throw new Failure("not_connected");
    const { connection, model, thinking: level = "quick" } = use;
    return {
      line: await line(connection),
      model,
      level,
      profile: tested(connection, model)?.chat ??
        known(model) ?? { positions: "none" },
    };
  }

  const sameUse = (a, b) =>
    a?.connection === b?.connection && a?.model === b?.model;
  /** The model for questions with fixed answers. Without one that is on, Fast answers them. */
  const deciding = (playbookId) => {
    const use = personal.get("decisions") && chosen("decide", playbookId);
    return use && canThink(use.connection) ? "decide" : "fast";
  };

  let troubles = []; // when the decision model failed
  let restsUntil = 0;
  /**
   * decide(questions, evidence, { signal, timeoutMs, quick }) -> { answers, usage } | { failed }
   * quick: only a model made for this is asked. A chat model takes too long for it.
   */
  async function ask(questions, evidence, options = {}) {
    const { signal, timeoutMs = 600, taskId, playbookId, quick } = options;
    if (now() < restsUntil) return { failed: "none" };
    let use;
    const bill = (usage) =>
      spent({ ...use, role: "decide", taskId, playbookId }, usage);
    try {
      use = await resolve(deciding(playbookId), { taskId, playbookId });
      if (quick && !isDecider(use.line, use.model)) return { failed: "none" };
      if (use.line.id !== "chatgpt" && money.reached() && !allowed(taskId))
        return { failed: "limit" };
      const { answers, usage } = await decide({
        request,
        line: use.line,
        model: use.model,
        questions,
        evidence,
        signal,
        ms: timeoutMs,
      });
      troubles = [];
      return { answers, usage: bill(usage) };
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      if (error.usage) bill(error.usage);
      if (error.code !== "stopped" && error.code !== "blocked") {
        troubles = [...troubles.filter((at) => now() - at < minute), now()];
        if (troubles.length >= 3) {
          restsUntil = now() + rest;
          troubles = [];
        }
      }
      return { failed: error.code === "not_connected" ? "none" : error.code };
    }
  }

  /** It may act only after it passed (BRN-6), and never beside itself. */
  function decider(playbookId) {
    const use = chosen("decide", playbookId);
    return Boolean(
      use &&
      personal.get("decisions") &&
      now() >= restsUntil &&
      canThink(use.connection) &&
      personal.get("decisionModels")?.includes(use.model) &&
      !sameUse(use, chosen("fast", playbookId)),
    );
  }

  // Who may go on after the monthly limit: single tasks, or all of them today.
  // Speech asks for itself.
  const yes = { tasks: new Set(), day: null };
  const allowed = (taskId) =>
    yes.tasks.has(taskId) || yes.day === monthDay(now());
  /** Pauses the task with a question when the monthly limit is reached (CST-3). */
  async function withinLimit({ taskId, playbookId }, ahead) {
    const costly = [
      "fast",
      "deep",
      ...(decider(playbookId) ? ["decide"] : []),
    ].some((role) => {
      const use = chosenNow(role, playbookId);
      return use && use.connection !== "chatgpt";
    });
    if (!costly || !money.reached() || allowed(taskId)) return;
    if (ahead) throw new Failure("over_limit");
    const { answer, lasts } = await askOverLimit({
      taskId,
      content: "Your monthly limit for AI is reached. Go on with this task?",
      offers: ["today"],
    });
    if (answer !== "yes") throw new Failure("over_limit");
    if (lasts === "today") yes.day = monthDay(now());
    else yes.tasks.add(taskId);
  }
  async function askOverLimit(question) {
    const { usd, unknown } = money.month();
    return gate.ask({
      ...question,
      kind: "over_limit",
      app: "Isaac",
      target: "Monthly limit",
      receipt: [
        { label: "Used this month", value: `$${usd.toFixed(2)}` },
        {
          label: "Your limit",
          value: `$${personal.get("monthlyLimit").toFixed(2)}`,
        },
        ...(unknown
          ? [{ label: "Requests with an unknown price", value: `${unknown}` }]
          : []),
      ],
    });
  }
  const maySend = speechLimit({
    async ask(question) {
      let isShown = false;
      const off = gate.on("ask", ({ kind, taskId }) => {
        isShown ||= kind === "over_limit" && !taskId;
      });
      const given = await askOverLimit(question).finally(off);
      return isShown && !given.aside ? given : null;
    },
    day: () => monthDay(now()),
  });

  const answer = thinking({
    request,
    resolve,
    decide: ask,
    decider,
    actions: (where) => gate.actions(where),
    async saved(role, { taskId, playbookId, request: text, corrections }) {
      const [mine, tools] = await Promise.all([
        personal.context(role, playbookId, {
          id: taskId,
          request: text,
          corrections,
        }),
        commands.tools(),
      ]);
      return {
        stable: lines([commands.brief(tools), mine?.stable]),
        perRequest: lines(mine?.perRequest),
      };
    },
    compare,
    spent,
  });

  const write = writing({ request, resolve, spent });

  const bookSound = (connection, model, more) =>
    money.book({
      connection,
      model,
      role: "speech",
      newIn: 0,
      cacheRead: 0,
      cacheWrite: 0,
      out: 0,
      ...more,
    });
  /** The service that gets sound now, or a refusal at the monthly limit. */
  function soundLine(id) {
    if (id === "chatgpt") throw new Failure("not_connected"); // the plan has no speech
    const where = ring.line(id);
    if (money.reached() && !maySend(where.name)) throw new Failure("limit");
    return where;
  }

  /**
   * sound(connectionId, { path, form, model, audioSec }, { signal }) -> the service's JSON.
   * At the monthly limit it refuses at once, because Ear can read the sentence itself,
   * and asks the user if the next ones may be sent.
   */
  async function sound(id, { path, form, model, audioSec }, { signal } = {}) {
    const where = soundLine(id);
    const bill = (more) => bookSound(id, model, { audioSec, ...more });
    try {
      const { answer, ...charged } = await listen({
        request,
        line: where,
        path,
        form,
        signal,
      });
      bill(charged);
      return answer;
    } catch (error) {
      // It was sent, so it may be on the bill.
      if (error.usage) bill();
      throw error;
    }
  }

  /** For a model that writes along: see live-speech.js for what comes back. */
  function listenTo(use, { language, onText }) {
    if (!openSocket || !canListen(use)) throw new Failure("not_connected");
    const { key } = soundLine(use.connection);
    const line = listenAlong({
      open: openSocket,
      key,
      use,
      language,
      onText,
      now,
      bill(more) {
        bookSound(use.connection, use.model, more);
        if (money.reached()) line.leave(); // the next sentence asks first
      },
    });
    return line;
  }

  let wokenAt = 0;
  async function wakeSpeech(id) {
    if (now() - wokenAt < 20_000 || money.reached() || !isReady(id)) return;
    wokenAt = now();
    await wake({ request, line: ring.line(id) }).catch(() => {}); // the sentence itself will tell
  }

  return {
    ready,
    sound,
    listen: listenTo,
    wake: wakeSpeech,
    speechModels: async (id) => speechModels(id),
    async listSpeech(id) {
      const priced = speechModels(id) ?? [];
      const found = await listSpeech({ request, line: await line(id) });
      return found.map(({ isFree, ...m }) => {
        const { usdPerHour, isByTime } =
          priced.find((p) => p.id === m.id) ?? {};
        return {
          ...m,
          usdPerHour: isFree ? 0 : usdPerHour,
          ...(isByTime && !isFree && { isByTime }),
        };
      });
    },
    decide: (questions, evidence, options) => ask(questions, evidence, options),
    async think(role, input, options) {
      await withinLimit(input, options?.ahead);
      // One model for both never hands over to itself. It gets the whole job at once.
      const [fast, deep] = ["fast", "deep"].map((r) =>
        chosenNow(r, input.playbookId),
      );
      const level = (use) => use?.thinking ?? "quick";
      const later = personal.get("whenPlanIsUp");
      const isOne =
        sameUse(fast, deep) &&
        level(fast) === level(deep) &&
        sameUse(later?.fast, later?.deep);
      const only = isOne && !decider(input.playbookId) ? "deep" : role;
      return answer(only, input, options);
    },
    async write(question, options) {
      await withinLimit(question);
      return write(question, options);
    },
    async writer(playbookId) {
      const use = chosenNow("deep", playbookId);
      if (!use || !canThink(use.connection)) return null;
      const { connection: id, model } = use;
      const own = ring.list().find((c) => c.id === id)?.name;
      return { service: own ?? services[id].name, model };
    },
    async connections() {
      const own = ring.list();
      const open = builtIn
        .filter((id) => !ring.has(id))
        .map((id) => ({ id, name: services[id].name, ready: false }));
      const signedIn = plan.signedIn();
      return [
        ...[...own, ...open].map((c) =>
          services[c.id]?.speechOnly ? { ...c, speechOnly: true } : c,
        ),
        {
          id: "chatgpt",
          name: "ChatGPT plan",
          ready: signedIn,
          ...(signedIn && { usagePage }),
        },
      ];
    },
    uses: async () =>
      Object.fromEntries(
        ["decide", "fast", "deep"].flatMap((role) => {
          const use = chosen(role);
          if (!use) return [];
          const { connection, model } = use;
          return [[role, { connection, model }]];
        }),
      ),
    async connect({ anyway, ...connection }) {
      const next = ring.prepare(connection);
      // A key that works must not be lost to one that nobody has tried.
      if (next.replaces && !anyway)
        await listModels({ request, line: next.line(), tested });
      const shown = next.save();
      // Another key or address may reach other models under the same names.
      forgetProfiles(shown.id);
      return shown;
    },
    async disconnect(id) {
      ring.disconnect(id);
      forgetProfiles(id);
    },
    signIn: () => plan.signIn(),
    signOut: () => plan.signOut(),
    async test(id, model, role) {
      if (services[id]?.speechOnly) return verdict({ cannot: true }, role);
      const kind = role === "decide" ? "decide" : "chat";
      const before = tested(id, model)?.[kind];
      if (before) return verdict(before, role);
      let where;
      try {
        where = isReady(id) && (await line(id));
        if (!where) throw new Failure("not_connected");
      } catch (error) {
        if (!(error instanceof Failure)) throw error;
        return { result: "bad_key", message: error.message };
      }
      const { test, profile } = await tryout({
        request,
        line: where,
        model,
        role,
        now,
        used: (usage) => spent({ line: where, model, role }, usage),
      });
      if (profile)
        saveProfiles({
          ...profiles,
          [`${id}/${model}`]: { ...tested(id, model), [kind]: profile },
        });
      return test;
    },
    async models(id) {
      if (id === "chatgpt")
        return plan.marked(
          await plan.update(),
          (model) => tested("chatgpt", model)?.chat?.ms,
        );
      const found = await listModels({ request, line: await line(id), tested });
      if (id === "openrouter") {
        deciders = found
          .filter((m) => m.marks.includes("decides"))
          .map((m) => m.id);
        store.write("deciders", deciders);
      }
      return found;
    },
    cost: async (query) => money.totals(query),
    async book(usage) {
      money.book(usage);
    },
    on(event, listener) {
      const entry = [event, listener];
      listeners.push(entry);
      return () => {
        const at = listeners.indexOf(entry);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
  };

  function forgetProfiles(id) {
    saveProfiles(
      Object.fromEntries(
        Object.entries(profiles).filter(([key]) => !key.startsWith(id + "/")),
      ),
    );
  }
}

module.exports = { createBrains };
