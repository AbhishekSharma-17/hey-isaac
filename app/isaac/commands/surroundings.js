// The variables a program gets. Named one by one, so none of Isaac's own, such
// as a key, can slip in (CMD-11).
const { userInfo } = require("node:os");
const { forReading, staysHere } = require("./git");

const all =
  "LANG LC_ALL LC_CTYPE TMPDIR XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS";
// Only for programs that you allowed: your keys for git, and the screen of Linux.
const more = "SSH_AUTH_SOCK DISPLAY WAYLAND_DISPLAY XAUTHORITY";

/**
 * surroundings({ home, dirs, reads, repo }) -> env
 * repo: the git project that was checked, so git may use no other.
 */
function surroundings({ home, dirs, reads = false, repo }, from = process.env) {
  const passed = `${all} ${reads ? "" : more}`.split(" ");
  const user = userInfo().username;
  return {
    LANG: "en_US.UTF-8",
    ...Object.fromEntries(
      passed.filter((name) => from[name]).map((name) => [name, from[name]]),
    ),
    HOME: home,
    USER: user,
    LOGNAME: user,
    SHELL: "/bin/sh",
    // Volta's programs let a folder say what really starts.
    PATH: dirs.filter((d) => !reads || !d.includes("/.volta/")).join(":"),
    TERM: "dumb",
    NO_COLOR: "1",
    // Nobody is there to answer or to turn a page.
    PAGER: "cat",
    GIT_PAGER: "cat",
    GIT_TERMINAL_PROMPT: "0",
    GH_PAGER: "cat",
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    PIP_DISABLE_PIP_VERSION_CHECK: "1",
    HOMEBREW_NO_ENV_HINTS: "1",
    npm_config_update_notifier: "false",
    ...(reads && {
      HOMEBREW_NO_AUTO_UPDATE: "1",
      // A folder's own settings could say where npm writes these.
      npm_config_logs_max: "0",
      npm_config_logs_dir: home + "/.npm/_logs",
      npm_config_timing: "false",
      npm_config_cache: home + "/.npm",
      npm_config_ignore_scripts: "true",
    }),
    ...(repo && (reads ? forReading(repo) : staysHere(repo))),
  };
}

module.exports = { surroundings };
