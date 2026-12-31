// The program: makes the parts and connects them. It holds no logic of its own.
// What each part offers is in parts.js, what they say to each other in contracts.js.
const { homedir, totalmem } = require("node:os");
const { join } = require("node:path");
const { onUnknown } = require("./parts");
const { functions, later } = require("./platform");
const { standIns } = require("./stand-in");
const { createAwake } = require("./awake");
const { createOrders } = require("./orders");
const { createBrains } = require("./brains");
const { createBrowser } = require("./browser");
const { createCommands } = require("./commands");
const { createEar } = require("./ear");
const { ownWhisper } = require("./ear/local-services");
const { WhisperServer } = require("./ear/whisper");
const { createEyes } = require("./eyes");
const { createGate } = require("./hands");
const { createQuestionWindow } = require("./hands/question-window");
const { createPlaces, disk } = require("./commands/places");
const { createAgents } = require("./outside/agents");
const { createDoorway } = require("./outside/doorway");
const { createPersonal, openSaved } = require("./personal");
const { createAccess } = require("./personal/access");
const { createDesk } = require("./personal/desk");
const { english: tr } = require("./personal/texts");
const { createWindows } = require("./personal/windows");
const { createLog } = require("./log");
const { createLogins } = require("./logins");
const { createTasks } = require("./tasks");
const { createStore } = require("./tasks/crash-note");
const { themeCss, themes } = require("./show/design/themes");
const { createRecordings } = require("./recordings");
const { createSign } = require("./recordings/sign");
const { Login, LOGIN_FLAG } = require("../login");

// Each part gets only the functions of the computer that it needs. Only Eyes can
// take pictures and read words in them, and only the gate can act.
const seeing = ["capture", "findWords"];
const uses = {
  eyes: [
    ...seeing,
    "read",
    "readText",
    "frame",
    "windows.list",
    "page.address",
    "apps.front",
    "apps.list",
    "icons.list",
  ],
  gate: [
    ...functions.filter(
      (name) =>
        ![...seeing, "askPermission", "door", "program.startAsAdmin"].includes(
          name,
        ),
    ),
    "icons.list",
    "icons.menu",
    "files.binAsks",
  ],
  tasks: [
    "apps.list",
    "pauseWindow.show",
    "pauseWindow.hide",
    "hotkeys.register",
    "hotkeys.release",
    "releaseAll",
    "macQuestion.read",
    "macQuestion.answer",
  ],
  ear: [
    "apps.front",
    "hotkeys.register",
    "hotkeys.release",
    "listenKeys",
    "lockState",
    "mic.usedByOthers",
    "sound.watch",
    "sound.playedBetween",
    "sound.voiceOnly",
  ],
  commands: functions.filter((name) => name.startsWith("program.")),
  outside: ["lockState", "program.owns"],
  recordings: ["watch.start", "watch.stop", "lockState"],
  logins: ["lockState", ...later.filter((name) => name.startsWith("logins."))],
};
/** The computer with these functions and no others. */
function only(computer, names) {
  const some = {
    on: computer.on,
    supports: (name) => names.includes(name) && computer.supports(name),
  };
  for (const name of names) {
    const [group, inner] = name.split(".");
    if (!inner) some[group] = computer[group];
    else some[group] = { ...some[group], [inner]: computer[group]?.[inner] };
  }
  return some;
}

/** What each part may do with Isaac's own browser. Only the gate can act in it. */
const inBrowser = {
  gate: ["read", "text", "tabs", "show", "shown", "act", "on"],
  eyes: ["capture", "find", "text", "shown", "same"],
  tasks: ["on", "shown"],
};
/** Only the gate can have a login filled in. */
const withLogins = {
  gate: ["isOn", "isWatching", "fill", "save", "mayLeave"],
  desk: ["state", "window", "lock"],
};
const some = (part, names) =>
  Object.fromEntries(names.map((name) => [name, part[name]]));

/** The program that turns speech into text on this computer. On Linux it's the user's. */
const speech = (request) =>
  process.platform === "linux"
    ? ownWhisper(request)
    : new WhisperServer(
        require("electron").app.isPackaged
          ? join(process.resourcesPath, "whisper")
          : join(__dirname, "../../vendor/whisper", `mac-${process.arch}`),
      );

/** Without a menu of its own, no window on the Mac could copy or paste. */
const macMenu = (settings) => [
  {
    label: "Isaac",
    submenu: [
      { role: "about" },
      { type: "separator" },
      { label: tr("Settings…"), accelerator: "Cmd+,", click: settings },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { type: "separator" },
      { role: "quit" },
    ],
  },
  { role: "editMenu" },
  { role: "windowMenu" },
];

/** connect({ computer, request, … }) once Electron is ready. The rest is for tests. */
function connect({
  computer,
  request,
  openSocket,
  openMicrophone,
  whisper = speech(request),
}) {
  const electron = require("electron");
  const { app, dialog, Menu, safeStorage, shell, systemPreferences } = electron;
  // These two need Electron as soon as they are loaded.
  const { createShow } = require("./show");
  const { everywhere } = require("./show/visibility");
  const { Presence } = require("./show/presence");

  const login = new Login({ app });
  login.repair();
  const data = app.getPath("userData");
  const openPage = (address) => shell.openExternal(address);
  const { all: isaac, fill: put } = standIns();
  const log = createLog({ file: join(data, "isaac.log") });
  onUnknown(log.trouble);
  const fill = (name, made) => put(name, log.timed(name, made));
  const { tasks, ear, eyes, brains, gate, commands, personal, show } = isaac;
  const { browser, logins, recordings } = isaac;
  const orders = createOrders({ personal, recordings, tasks, show, tr });
  const started = new Set(); // the programs that Isaac started itself

  const saved = openSaved({
    folder: join(data, "personal"),
    cipher: safeStorage,
  });
  fill("personal", createPersonal({ saved, tasks, brains, tr }));
  fill(
    "brains",
    createBrains({
      request,
      openSocket,
      storage: safeStorage,
      openPage,
      folder: join(data, "brains"),
      gate,
      personal,
      commands,
    }),
  );
  fill(
    "eyes",
    createEyes({
      computer: only(computer, uses.eyes),
      gate,
      store: personal,
      browser: some(browser, inBrowser.eyes),
      mayLeave: logins.mayLeave,
      // On Linux nobody can say for sure what lies behind the window in front.
      ...(process.platform === "darwin" && {
        displays: () => electron.screen.getAllDisplays().map((d) => d.bounds),
      }),
    }),
  );
  const dress = ({ webContents: page }) =>
    page.on("did-finish-load", () =>
      page
        .insertCSS(themeCss(personal.get("theme")))
        .catch((error) => console.error("Theme:", error)),
    );
  // Electron's own answer can come from any program that reads windows. A Mac
  // knows about VoiceOver itself.
  let hasVoiceOver = null;
  if (computer.supports("voiceOver")) {
    computer.on("voiceOver", ({ on }) => (hasVoiceOver = on));
    computer.voiceOver().then(
      (on) => (hasVoiceOver ??= on),
      (error) => console.error("VoiceOver:", error),
    );
  }
  const openQuestion = createQuestionWindow({
    everywhere,
    dress,
    // SET-5. It only gives the question the keyboard and never lets anything allow.
    byKeyboard: () => hasVoiceOver ?? app.accessibilitySupportEnabled,
    tr,
  });
  const web = createBrowser({
    folder: join(data, "browser"),
    cipher: safeStorage,
    openPage,
    dress,
    onOpen: () => presence.refresh(),
    tr,
  });
  fill("browser", web.part);
  fill(
    "gate",
    createGate({
      browser: some(browser, inBrowser.gate),
      logins: some(logins, withLogins.gate),
      computer: only(computer, uses.gate),
      tasks,
      eyes,
      commands,
      personal,
      ear,
      tr,
      openWindow: openQuestion,
    }),
  );
  fill(
    "logins",
    createLogins({
      computer: only(computer, uses.logins),
      gate,
      personal,
      tell: orders.note,
      tr,
    }),
  );
  fill(
    "commands",
    createCommands({
      computer: only(computer, uses.commands),
      tasks,
      gate,
      personal,
      storage: safeStorage,
      folder: data,
      own: { app: app.getAppPath(), data },
      mayLeave: logins.mayLeave,
      started,
    }),
  );
  fill(
    "tasks",
    createTasks({
      brains,
      gate,
      eyes,
      computer: only(computer, uses.tasks),
      show,
      ear,
      personal,
      commands,
      browser: some(browser, inBrowser.tasks),
      obeyed: orders.obey,
      recorded: recordings.ready,
      isRecording: () => recordings.state().isOn,
      store: createStore({
        file: join(data, "unfinished-work"),
        cipher: safeStorage,
      }),
    }),
  );
  fill(
    "recordings",
    createRecordings({
      computer: only(computer, uses.recordings),
      tasks,
      personal,
      brains,
      show,
      sign: createSign({ everywhere, dress, tr }),
      own: ["Isaac", app.getName()],
      mayLeave: logins.mayLeave,
      note: orders.note,
      openPage: () => windows.settings("recording"),
      tr,
    }),
  );
  const access = createAccess({
    system: systemPreferences,
    openPage,
    ...(computer.supports("askPermission") && {
      askScreen: () => computer.askPermission("screen"),
    }),
  });
  if (personal.get("isSetUp") && !personal.get("whenOpened"))
    personal.set("whenOpened", access.whenOpened());
  fill(
    "show",
    createShow({
      mayListen: access.mayListen,
      toQuestion: openQuestion.focus,
      tasks,
      ear,
      eyes,
      brains,
      gate,
      personal,
      recordings,
      // Two threads on the Mac's clipboard at once crash the program, so
      // nothing here uses Electron's own.
      clipboard: { writeText: (text) => computer.clipboard.write(text) },
    }),
  );
  fill(
    "ear",
    createEar({
      computer: only(computer, uses.ear),
      tasks,
      personal,
      brains,
      whisper,
      request,
      folder: join(data, "speech"),
      onNoise: (isOut) => log.write("ear.noise", { out: isOut }),
      ...(openMicrophone && { open: openMicrophone }),
    }),
  );
  ear.on("Final", (final) => {
    tasks
      .offer(final)
      .catch(() => orders.note(tr("That didn’t reach Isaac. Say it again.")));
  });
  ear.on("Call", ({ action, playbookId }) => {
    if (action === "playbook")
      orders.open(playbookId).catch((error) => orders.note(error.message));
  });
  commands.on("progress", orders.progress);
  // The Mac gets its reading of words ready once, which can take a minute.
  if (computer.supports("prepareWords"))
    Promise.resolve(computer.prepareWords()).catch((error) =>
      console.error("Reading words isn’t ready:", error),
    );
  const messenger = join(process.resourcesPath, "hey-isaac");
  const places = createPlaces({ home: homedir(), disk });
  // An older Mac library and Linux have no door. Settings says so then.
  const doorway = computer.supports("door")
    ? createDoorway({
        open: (listeners) =>
          computer.door({ folder: data, messenger, ...listeners }),
        computer: only(computer, uses.outside),
        tasks,
        gate,
        personal,
        started,
      })
    : null;

  const desk = createDesk({
    saved,
    personal,
    recordings,
    brains,
    ear,
    commands,
    ...(computer.supports("logins.fill") && {
      logins: some(logins, withLogins.desk),
    }),
    ...(doorway && {
      outside: {
        state: doorway.state,
        messenger,
        copy: (text) => computer.clipboard.write(text),
        agents: createAgents({
          computer,
          home: homedir(),
          find: async (name) => (await places.find(name))?.path,
          messenger,
          onOwn: doorway.onOwn,
        }),
      },
    }),
    access,
    login,
    openPage,
    async chooseFolder() {
      const chosen = await dialog.showOpenDialog({
        properties: ["openDirectory"],
      });
      return chosen.filePaths[0];
    },
    ...(process.platform === "darwin" && {
      async macShortcuts() {
        const run = await computer.program.start({
          program: "/usr/bin/shortcuts",
          args: ["list"],
          folder: homedir(),
        });
        let names = "";
        run.on((stream, text) => (names += stream === "out" ? text : ""));
        await run.done;
        return names.split("\n").filter(Boolean);
      },
    }),
    supports: computer.supports,
    appName: async (id) =>
      (await computer.apps.list()).find((a) => a.bundle === id)?.name,
    themes,
    memoryGb: Math.round(totalmem() / 2 ** 30),
    tr,
  });
  const windows = createWindows({
    electron,
    personal,
    desk,
    themeCss,
    tr,
    onSetUp: () => personal.get("isSetUp") && show.open(),
  });
  recordings.on("change", () => windows.changed("recordings"));
  const settings = () =>
    personal.get("isSetUp") ? windows.settings() : windows.setup();

  let isListening = false;
  const isOn = (task) => ["running", "waiting", "paused"].includes(task.state);
  const open = () => (personal.get("isSetUp") ? show.open() : settings());
  const act = {
    show: open,
    stop: () =>
      isListening && !tasks.list().some(isOn)
        ? ear.mic(false)
        : tasks.stop("button"),
    listen: () => ear.mic(true),
    browser: () => browser.show(true),
    settings,
    quit: () => app.quit(),
  };
  const presence = new Presence({
    state: () => ({
      tr,
      busy: tasks.list().some(isOn),
      listening: isListening,
      keys:
        personal
          .get("shortcuts")
          .find((s) => s.action === "open")
          ?.keys.split("+") ?? [],
      browser: web.isOpen(),
      settings: true,
    }),
    choose: (id) =>
      Promise.resolve(act[id]()).catch((error) => orders.note(error.message)),
    tr,
  });
  presence.apply("bar");
  // Electron's own menu would let people reload Isaac's windows.
  const isMac = process.platform === "darwin";
  const menu = isMac ? Menu.buildFromTemplate(macMenu(settings)) : null;
  Menu.setApplicationMenu(menu);
  const keepAwake = createAwake(electron.powerSaveBlocker);
  tasks.on("change", () => {
    presence.refresh();
    keepAwake(tasks.list().some((t) => t.state === "running"));
  });
  ear.on("MicState", ({ on }) => {
    isListening = on;
    presence.refresh();
  });
  // The computer started it, so nothing comes to the front.
  const isAtLogin = login.launchedAtLogin();
  // macOS doesn't activate every app that it starts, so nobody waits for that.
  if (!isAtLogin) open();
  // It says so if the way through the Keychain is about to end (PWD-13).
  if (logins.isOn())
    logins.state().catch(({ code }) => console.error("Logins:", code));

  return {
    ...isaac,
    open,
    isAtLogin,
    /** Ends what Isaac started. Nothing may go on without its Stop button. */
    async close() {
      doorway?.close();
      recordings.close();
      const locked = logins
        .lock()
        .catch(({ code }) => console.error("Locking the logins:", code));
      await tasks
        .stop("quit")
        .catch((error) => console.error("Quitting:", error));
      await locked;
      // It closes by itself now that its task is over. will-quit has the limit.
      while (commands.asksPassword())
        await new Promise((resolve) => setTimeout(resolve, 50));
      ear.close();
      whisper.close();
      windows.close();
      await web.close();
    },
  };
}

/** Starts Isaac. Tests give it a pretend computer and pretend services. */
function start(given = {}) {
  const { app, dialog, session } = require("electron");
  const { refusedOption } = require("../launch");
  if (app.isPackaged && refusedOption(process.argv)) return app.exit(1);
  if (!app.requestSingleInstanceLock()) return app.quit();
  app.on("window-all-closed", () => {}); // it stays in the menu bar
  const ready = app.whenReady().then(async () => {
    if (given.request) return connect(given);
    require("./brains/certificates").trustSystem();
    const { followSystemProxy, followFor } = require("./brains/proxy");
    followSystemProxy(session.defaultSession);
    return connect({
      computer: await require("./platform").computer({
        loginsFolder: join(app.getPath("userData"), "logins"),
      }),
      request: (...args) => fetch(...args),
      openSocket: async (url, options) => {
        await followFor(url);
        return new WebSocket(url, options);
      },
      ...given,
    });
  });
  ready.catch((error) => {
    console.error("Isaac couldn’t start:", error);
    dialog.showErrorBox(tr("Isaac couldn’t start"), error.message);
    app.exit(1);
  });
  app.on("second-instance", (_, argv) => {
    if (!argv.includes(LOGIN_FLAG)) ready.then((isaac) => isaac.open());
  });
  // macOS also activates an app that it has just started. The user can't have
  // meant that at login.
  app.on("activate", () => {
    const isEarly = process.uptime() < 10;
    ready.then((isaac) => (isEarly && isaac.isAtLogin) || isaac.open());
  });
  let isClosing = false;
  app.on("will-quit", (event) => {
    if (isClosing) return;
    isClosing = true;
    event.preventDefault();
    const late = new Promise((resolve) => setTimeout(resolve, 3000));
    Promise.race([ready.then((isaac) => isaac.close()), late])
      .catch((error) => console.error("Quitting:", error))
      .finally(() => app.exit());
  });
  return ready;
}

module.exports = { connect, only, start, uses };
