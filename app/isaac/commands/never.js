// What Isaac never runs (CMD-9, OUT-9), whoever asks. The user can still do it
// in Terminal. The list can't know every trick, so it is an extra fence: what
// it misses still asks.
const path = require("node:path");
const { fold, isInterpreter, isShell } = require("./pieces");
const { inside } = require("./places");

const calls = "Nothing that Isaac starts may call Isaac.";
const own = "This would change Isaac’s own app or data.";
const guard = "This would switch off a protection of your computer.";
const rights = "This would give out rights behind your back.";
const session =
  "Isaac runs administrator commands only one at a time, each as a plain command.";

const joined = (args) => args.map(fold).join(" ");
const any = (args, pattern) => args.some((a) => pattern.test(fold(a)));

// Program by name: the reason if these options are refused.
const rules = {
  csrutil: (a) =>
    !/^(?:status|authenticated-root(?: status)?)?$/.test(joined(a)) && guard,
  spctl: (a) =>
    !/^(?:--?(?:status|assess|a|v+|verbose|type|t|raw)\b.*)?$/.test(
      joined(a),
    ) && guard,
  tccutil: () => rights,
  bputil: () => guard,
  nvram: (a) => any(a, /=|^-[cdf]/) && guard,
  fdesetup: (a) =>
    /^(?:disable|removerecovery|remove|authrestart)/.test(joined(a)) && guard,
  socketfilterfw: (a) => any(a, /^--(?:set|add|unblock|remove)/) && guard,
  pfctl: (a) => any(a, /^-\w*[df]/) && guard,
  ufw: (a) => any(a, /^(?:disable|reset)$/) && guard,
  systemctl: (a) =>
    any(a, /^(?:stop|disable|mask|kill)$/) &&
    any(a, /^(?:ufw|firewalld|apparmor|nftables|iptables)/) &&
    guard,
  iptables: (a) =>
    // -p is only the protocol, so big letters count here.
    a.some((w) => /^(?:-F|--flush|-P|--policy)$/.test(w)) && guard,
  nft: (a) => any(a, /^flush$/) && guard,
  brew: (a) =>
    (any(a, /^--no-quarantine$/) && guard) ||
    (any(a, /^(?:uninstall|remove|rm|zap)$/) &&
      any(a, /(?:^|\/)(?:hey-)?isaac$/) &&
      own),
  setenforce: () => guard,
  profiles: (a) =>
    !/^(?:-[lpvyh]|list|show|status|help)/.test(joined(a)) && rights,
  xattr: (a) =>
    (any(a, /^-\w*c/) ||
      (any(a, /^-\w*[dw]/) && any(a, /quarantine|provenance/))) &&
    guard,
  security: (a) =>
    any(
      a,
      /^(?:authorizationdb|add-trusted-cert|trust-settings-import|set-key-partition-list|execute-with-privileges)$/,
    ) &&
    !/^authorizationdb read/.test(joined(a)) &&
    rights,
  visudo: () => session,
  dsenableroot: () => session,
  su: () => session,
  sudoedit: () => session,
  dseditgroup: (a) =>
    /-o edit/.test(joined(a)) && any(a, /^(?:admin|wheel|sudo)$/) && rights,
  dscl: (a) =>
    any(a, /^-?(?:append|merge|create|change|passwd)$/) &&
    any(a, /groups\/(?:admin|wheel)|users\/root/) &&
    rights,
  usermod: (a) => any(a, /\b(?:sudo|admin|wheel|root)\b/) && rights,
  gpasswd: (a) => any(a, /^(?:sudo|admin|wheel|root)$/) && rights,
  adduser: (a) => any(a, /^(?:sudo|admin|wheel|root)$/) && rights,
  sysadminctl: (a) =>
    any(a, /^-(?:admin|gatekeeper|securetokenon|autologin|guestaccount)/) &&
    rights,
  launchctl: (a) =>
    any(a, /com\.apple\.(?:tccd|syspolicyd|xprotect|trustd|alf|security)/) &&
    guard,
  defaults: (a) =>
    /^(?:-currenthost |-host \S+ )?(?:write|delete|import)/.test(joined(a)) &&
    any(
      a,
      /com\.apple\.(?:alf|security|loginwindow|screensaver|tcc|xprotect|syspolicy)|lsquarantine|gkautorearm/,
    ) &&
    guard,
  chmod: (a) => any(a, /^(?:[ugoa]*\+[rwxt]*s|0?[2467]\d{3}$)/) && session,
};

/** Administrator rights for more than one plain command. */
function staysOpen({ name, args, admin }) {
  if (name === "sudo" || name === "doas" || name === "pkexec") {
    // Every option of sudo changes who, how long or where. -n only asks nothing.
    const first = args.find((a) => !/^\w+=/.test(a) && a !== "-n");
    return !first || first.startsWith("-") ? session : null;
  }
  if (!admin) return null;
  if (isShell(name))
    return !args.length || args[0].startsWith("-") ? session : null;
  return isInterpreter(name) && !args.length && name !== "make"
    ? session
    : null;
}

// They take a whole folder with everything in it.
const sweeping = new Set(
  "rm rmdir mv trash srm shred chmod chown chgrp chflags chattr".split(" "),
);
/** The words that would take a whole folder away. */
function swept({ name, args }) {
  const plain = args.filter((a) => !a.startsWith("-"));
  // Moving something into a folder leaves the folder alone.
  if (name === "mv") return plain.slice(0, -1);
  if (name === "rsync") return any(args, /^--del/) ? plain.slice(-1) : [];
  if (/^g?find$/.test(name))
    return any(args, /^-(?:delete|exec|ok)/) ? plain : [];
  return sweeping.has(name) ? plain : [];
}
const part = (glob) =>
  new RegExp(
    `^${glob
      .replace(/[.+^${}()|\]\\]/g, "\\$&")
      .replace(/\[.*/, ".*")
      .replace(/\*+/g, ".*")
      .replace(/\?/g, ".")}$`,
  );
/** Whether taking `file` away takes `own` with it. `file` may hold * and ? */
function takes(file, own) {
  const wanted = file.split("/").filter(Boolean);
  const parts = own.split("/").filter(Boolean);
  return (
    wanted.length <= parts.length &&
    wanted.every((glob, i) => glob === parts[i] || part(glob).test(parts[i]))
  );
}
const systemRights =
  /^(?:\/private)?\/etc\/(?:sudoers|pam\.d|authorization)|^\/library\/(?:security\/|preferences\/com\.apple\.(?:alf|security))/;
const mostWords = 500;
const mostFolders = 30;

/** Text that starts or reaches Isaac in the ways of each program. */
function callsIsaac({ name, args }) {
  if (/^(?:hey-)?isaac(?:\.app|@.*)?$/.test(name)) return true;
  if (/^(?:open|xdg-open|gio|gtk-launch)$/.test(name))
    return any(
      args,
      /^(?:hey-)?isaac(?:\.app|\.desktop)?$|(?:^|[/.])isaac(?:\.app)?\/?$|^isaac:/,
    );
  if (/^(?:osascript|osacompile)$/.test(name))
    return any(args, /application\s*(?:id\s*)?["'][^"']*\bisaac\b|hey-isaac/);
  return /^(?:nc|ncat|socat)$/.test(name) && any(args, /isaac\.sock/);
}

/**
 * Why this must never run, or null.
 * list: from pieces(). own: { app, data }, where Isaac itself lives.
 */
async function never({
  list,
  command,
  places: { home, actual, disk },
  own: isaac,
}) {
  const mine = [isaac.app, isaac.data].filter(Boolean).map(fold);
  const expand = (text) =>
    text.replace(/~(?=\/|$)|\$HOME\b|\$\{HOME\}/g, () => home);
  // As written, and as a shell would join it: Isa""c, Isa\c
  const said = fold(
    [command.program, ...command.args, command.line ?? ""]
      .flatMap((t) => [expand(t), expand(t).replace(/["'\\]/g, "")])
      .join("\n"),
  );
  if (/\/tcc\.db|com\.apple\.tcc\b/.test(said)) return rights;

  // Everything that the words could name, also after `cd` in the same line.
  const folders = new Set([command.folder]);
  for (const { name, args } of list) {
    const to = /^(?:cd|pushd)$/.test(name) && args.find((a) => !/^-/.test(a));
    if (to && folders.size < mostFolders)
      for (const f of [...folders]) folders.add(path.resolve(f, expand(to)));
  }
  const real = new Map();
  const wordsOf = ({ args }) =>
    args.flatMap((a) => [a, a.replace(/^-{1,2}[\w-]+=/, "")]).filter(Boolean);
  for (const word of list.flatMap(wordsOf)) {
    if (real.has(word) || real.size > mostWords) continue;
    const plain = expand(word);
    const found = [];
    for (const from of folders) {
      const file = path.resolve(from, plain);
      const linked = path.isAbsolute(plain) ? plain : `${from}/${plain}`;
      // Not being allowed to look there is no reason to stop looking.
      const both = await Promise.all([
        actual(file).catch(() => file),
        disk.real(linked).catch(() => null),
      ]);
      found.push(...[file, ...both].filter(Boolean).map(fold));
    }
    real.set(word, found);
  }
  const files = (piece) => wordsOf(piece).flatMap((w) => real.get(w) ?? []);

  for (const piece of list) {
    if (callsIsaac(piece)) return calls;
    const rule = Object.hasOwn(rules, piece.name) && rules[piece.name];
    const why = staysOpen(piece) || (rule && rule(piece.args));
    if (why) return why;
    if (piece.admin && files(piece).some((f) => systemRights.test(f)))
      return rights;
    const gone = swept(piece).flatMap((w) => real.get(w) ?? []);
    if (gone.some((f) => mine.some((m) => takes(f, m)))) return own;
  }
  const program = fold(path.resolve(command.folder, expand(command.program)));
  if (mine.some((m) => inside(program, m))) return calls;
  const named = (m) =>
    said
      .split(m)
      .slice(1)
      .some((rest) => !/^[\w-]/.test(rest));
  const reached = [...real.values()].flat();
  return mine.some((m) => named(m) || reached.some((f) => inside(f, m)))
    ? own
    : null;
}

module.exports = { never };
