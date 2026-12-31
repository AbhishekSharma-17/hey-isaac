// Keys and passwords (CMD-11): blacking them out in what a program printed, and
// knowing the files and commands that are there to hold or print them.
const { fold, isInterpreter } = require("./pieces");

const out = "[blacked out]";

/** Output as a person would see it: no colours, no hidden characters. */
const visible = (text) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\][^\u0007\u001b]{0,2000}(?:\u0007|\u001b\\)/g, "")
    .replace(/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\u001b[ -/]*[0-~]?/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "");

// Keys that say themselves what they are. Joined here in parts, so that this
// file doesn't look like it holds one.
const marked = [
  "[spr]k-[\\w-]{12,}",
  "[spr]k_(?:live|test|prod)_\\w{8,}",
  "gh[a-z]_\\w{16,}",
  "github" + "_pat_\\w{16,}",
  "gl[a-z]{2,8}-[\\w-]{16,}",
  "xox[a-z]-[\\w-]{8,}|xapp-[\\w-]{8,}",
  "(?:AKIA|ASIA|AROA|AIDA)[A-Z0-9]{12,}",
  "AIza[\\w-]{20,}|AQ\\.[\\w-]{16,}|ya29\\.[\\w.-]{16,}|GOCSPX-[\\w-]{16,}",
  "(?:hf|npm|vcp|vck|vca|vci|sbp|sbs|sb_secret|sb_publishable|dop_v1|dckr_pat|dckr_oat|shp[a-z]{2}|lin_api|figd|rnd|nfp|re|glsa|dp\\.\\w+|whsec|rk|sq0\\w{3}|ntn|secret|key|pat|tok|token|fo1|FlyV1)_[\\w-]{16,}",
  "SG\\.[\\w-]{8,}\\.[\\w-]{8,}",
  "pypi-[\\w-]{16,}|AGE-SECRET-KEY-\\w{16,}|EAA[A-Za-z0-9]{30,}",
  "(?<![\\w-])eyJ[\\w-]{6,4000}\\.[\\w-]{6,}(?:\\.[\\w-]*){0,4}", // a signed session
];
const markedKey = new RegExp(`(?<![A-Za-z0-9])(?:${marked.join("|")})`, "g");
const keyBlock =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const blockEnd = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
/** The end of a key whose beginning was cut off. */
function withoutRest(text) {
  if (!blockEnd.test(text)) return text;
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (!blockEnd.test(line)) return;
    lines[i] = out;
    for (let j = i - 1; j >= 0 && /^[\w+/=:, -]*$/.test(lines[j]); j--)
      lines[j] = "";
  });
  return lines.join("\n");
}
const inAddress = /(\b[a-z][a-z0-9+.-]{1,20}:\/\/)([^\s/@"'<>]{1,500})@/gi;
const hook = new RegExp(
  `(${[
    "\\bhooks\\.slack\\.com/(?:services|workflows|triggers)/",
    "\\bdiscord(?:app)?\\.com/api/webhooks/",
    "\\bwebhook\\.office(?:365)?\\.com/webhookb2/",
    "\\boutlook\\.office(?:365)?\\.com/webhook/",
  ].join("|")})[\\w@/-]+`,
  "gi",
);
const secretName =
  "(?:api|access|private|secret|signing|encryption|service|session|refresh|client|auth|master|anon)[_-]?(?:key|token|secret|role)|key|token|secret|passw(?:or)?d|passwort|passphrase|passcode|pwd|pass|credentials?|salt|auth|sig|signature|cookie|jwt|bearer|otp|pin";
const isSecretName = new RegExp(
  `(?:${secretName})s?(?:[_-]?(?:id|base|base64|b64|value|\\d{1,3}|prod|production|live|test|dev|staging|local|main|old|new)){0,3}$`,
  "i",
);
// NAME=value, "name": "value", {name:"value"}, and also file:12:NAME=value.
const sign = /(?<![\w.-])([\w.-]+)(["']?[ \t]{0,40}(?::=|=>|[:=])\s{0,3})/g;
const value = /"[^"\n]{4,}"|'[^'\n]{4,}'|[^\s"',;&)}\]]{6,}/y;
// Alone on its line, a password may hold any sign: DB_PASSWORD=x7&Kp)2
const whole = /"[^"\n]{4,}"|'[^'\n]{4,}'|\S{6,}/y;
const isAlone = (before) =>
  /^(?:\S{0,300}:\d{1,7}:)?\s*(?:export\s+|set\s+|- )?["']?$/.test(before);
// Harmless words are short. A longer text isn't read again and again.
const isHarmless = (text) =>
  text.length <= 200 && harmless.test(text.replace(/[;,]$/, ""));
function withoutNamed(text) {
  let clean = "";
  let from = 0;
  for (const { 0: all, 1: name, index } of text.matchAll(sign)) {
    const at = index + all.length;
    if (index < from || !isSecretName.test(name.slice(-80))) continue;
    // Only a piece of it, because a line can be endless.
    const before = text.slice(Math.max(0, index - 400), index);
    const cut = before.lastIndexOf("\n");
    const near = (cut >= 0 || index <= 400) && isAlone(before.slice(cut + 1));
    const pattern = near ? whole : value;
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (!found || isHarmless(found[0])) continue;
    clean += text.slice(from, at) + out;
    from = pattern.lastIndex;
  }
  return clean + text.slice(from);
}
const option = new RegExp(
  `((?<![\\w-])--?[\\w-]{0,40}(?:token|secret|password|passwd|api-?key|passphrase)[ =]+)("[^"\\n]+"|'[^'\\n]+'|[^\\s"']{4,})`,
  "gi",
);
const header =
  /(\b(?:proxy-)?authorization["']?\s{0,3}[:=]\s{0,3}["']?(?:(?:bearer|basic|token|digest|apikey)\s+)?|\b(?:bearer|basic)\s+)([\w.~+/=:-]{8,})/gi;
// Words that stand where a value would be, and say nothing.
const harmless =
  /^["']?(?:true|false|null|none|undefined|required|optional|missing|invalid|expired|string|number|boolean|process\.env\b.*|\$\{?[\w.]+\}?|<[^>]*>|\*+|x+|\[blacked.*)["']?$/i;
const inTags = new RegExp(
  `(<[\\w:.-]{0,40}(?:${secretName})>)[^<\\n]{4,}(?=<)`,
  "gi",
);
const isMixed = (t) => /[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t);

/** Long texts that nobody writes by hand. Commit numbers and ids stay. */
function looksMade(t) {
  if (!isMixed(t) || /^[0-9a-f-]+$/i.test(t)) return false;
  const counts = new Map();
  for (const c of t) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values())
    bits -= (n / t.length) * Math.log2(n / t.length);
  return bits > 3.9;
}

/** A folder or file name that a person or a program chose, not a piece of a key. */
function isName(piece) {
  if (/^(?:[0-9a-f-]+|[0-9A-F-]+)$/.test(piece))
    return piece.replace(/-/g, "").length < 16;
  if (piece.length < 6) return true;
  // No name has many consonants in a row, and in a key the kinds of letters
  // change all the time. Of a million random keys about 20 pass.
  const odd = /[+=]|[bcdfghj-np-tv-xz]{5}|\d[a-z]+\d+[a-z]+\d/i;
  if (odd.test(piece) || /[a-z]{21}/.test(piece)) return false;
  const words = piece.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [];
  return piece.length / words.length >= (piece.length < 12 ? 2.5 : 3.5);
}
// Letters that hardly ever stand together in a word.
const unlikely =
  /q(?!u)|[jv][^aeiouys]|[bcdfghjkmpqvwxz][qxz]|[bcdfghj-np-tv-xz]{4}/i;
/** Stricter: words like shopping-cart or Shop2024, or a small number. */
const isWord = (piece) =>
  isName(piece) &&
  !unlikely.test(piece) &&
  /^(?:[a-z]*\d{0,4}(?:[-_]|$))*$/i.test(piece);
// Folders that a Mac gives names like keys: for each user, for each download of
// Homebrew, for each pretend iPhone.
const known =
  /\/var\/folders\/\w\w\/[a-z0-9_]{20,40}(?=\/|$)|\/Library\/Caches\/Homebrew\/downloads\/[0-9a-f]{40,64}(?=--|\/|$)|\/CoreSimulator\/Devices\/[0-9A-F-]{36}(?=\/|$)/;
/**
 * Whether this long text may be shown: nobody made it, or it is a path or an
 * address. Those begin like one, and each piece is a name. A key may hold a /
 * too, even as its first letter. Addresses hold keys far more often than paths
 * do, so there each piece must be a word.
 */
function isShown(long, at, text) {
  const before = text
    .slice(Math.max(0, at - 300), at)
    .match(/[^\s"'`<>|()[\]{},;]*$/)[0];
  const isAddress =
    (before + long).includes("//") ||
    /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD) $/.test(text.slice(0, at).slice(-8));
  if (!looksMade(long)) return !isAddress || !/[0-9a-f]{32}/i.test(long);
  // Its beginning may say that it is an address.
  if (before.length === 300) return false;
  if (!/(?:^|[=:])(?:~|\.\.?)?\/[^?#]*$/.test(before + long)) return false;
  // `cwd=/Users/…` belongs together here.
  const path = long.replace("=/", "/");
  return isAddress
    ? path.split("/").every(isWord)
    : path.replace(known, "").split("/").every(isName);
}

/** The text without anything that looks like a key or a password. */
function blackOut(text) {
  const known = withoutRest(visible(String(text)))
    .replace(keyBlock, out)
    .replace(inAddress, `$1${out}@`)
    .replace(hook, `$1${out}`)
    .replace(markedKey, out)
    .replace(header, `$1${out}`);
  return withoutNamed(known)
    .replace(option, `$1${out}`)
    .replace(inTags, `$1${out}`)
    .replace(/(?<![\w+/=-])[\w+/=-]{32,}/g, (t, at, all) =>
      isShown(t, at, all) ? t : out,
    );
}

// Files that are there to hold keys.
const secretFile = new RegExp(
  [
    "(?:^|/)\\.env(?:\\.(?!example$|sample$|template$|dist$|schema$)[^/]*|rc)?$",
    "[^/]\\.env$",
    "(?:^|/)\\.(?:ssh|gnupg|aws|azure|kube|docker|password-store)(?:/(?!config$|known_hosts|[^/]*\\.pub$)[^/]*)*$",
    "(?:^|/)\\.(?:kube|docker)/config(?:\\.json)?$",
    "(?:^|/)id_(?:rsa|dsa|ecdsa|ed25519)[^/]*(?<!\\.pub)$",
    "\\.(?:pem|key|p12|pfx|p8|jks|keystore|kdbx|ppk|asc|gpg|ovpn|keychain(?:-db)?|agilekeychain|opvault)$",
    "(?:^|/)\\.?(?:netrc|npmrc|pypirc|pgpass|git-credentials|htpasswd|vault-token|terraformrc|dockercfg|boto|s3cfg|my\\.cnf|bash_history|zsh_history|node_repl_history|psql_history|python_history)$",
    "(?:^|/)credentials?$|(?:^|/)(?:credentials?|secrets?|service[-_]?account[^/]*|auth|tokens?|client_secret[^/]*)\\.(?:json|ya?ml|toml|txt|ini|cfg|env|xml|plist|db)$",
    "(?:^|/)\\.credentials\\.json$|(?:^|/)\\.claude\\.json$",
    "(?:^|/)(?:gh/hosts\\.yml|gcloud/.*|\\.railway/config\\.json|com\\.vercel\\.cli/.*|\\.supabase/.*)$",
    "(?:^|/)(?:login data[^/]*|cookies|web data|key[34]\\.db|logins\\.json|cookies\\.(?:sqlite|binarycookies)|local state)$",
    "/keychains/|/tcc\\.db|/etc/(?:shadow|master\\.passwd)",
    "(?:^|/)terraform\\.tfstate|\\.tfvars$",
  ].join("|"),
);
/** True if this file holds keys, by its name alone. */
const holdsKeys = (path) => secretFile.test(fold(path).replace(/\/+$/, ""));
/** A file of this name holds keys too, but a folder is ordinary code. */
const isKeyName = (path) =>
  /(?:^|\/)(?:auth|tokens?|secrets?|client_secret)$/.test(fold(path));

const names = [
  ".env .env.* *.env .envrc .netrc .npmrc .pypirc .pgpass .git-credentials",
  ".htpasswd .vault-token .terraformrc .dockercfg .boto .s3cfg .my.cnf .claude.json",
  ".*_history .credentials* cookies cookies-journal cookies.txt cookies.json cookies.sqlite* cookies.binarycookies login?data* Login?Data* *.tfstate* *.tfvars",
  "*.pem *.key *.p12 *.pfx *.p8 *.ppk *.asc *.gpg *.ovpn *.jks *.keystore *.kdbx",
  "*.keychain* id_rsa* id_dsa* id_ecdsa* id_ed25519* credential credentials",
]
  .join(" ")
  .split(" ")
  .concat(
    // Only as data. src/auth.ts is ordinary code.
    "credential* secret* service-account* service_account* client_secret* auth token tokens"
      .split(" ")
      .flatMap((name) =>
        "json yml yaml toml txt ini cfg env xml plist db"
          .split(" ")
          .map((end) => `${name}.${end}`),
      ),
  );
const capital = (name) => name.replace(/[a-z]/, (c) => c.toUpperCase());
const written = (all) =>
  all.flatMap((name) => [name, name.toUpperCase(), capital(name)]);
/** What a search through a folder leaves out: files, and whole folders. */
const leftOut = {
  files: written(names),
  // isKeyName(): only files, never the folders of that name.
  names: written("auth token tokens secret secrets client_secret".split(" ")),
  folders: [".ssh", ".aws", ".azure", ".gnupg", ".kube", ".docker"],
};

// Commands that are there to print a secret: program, and what its options say.
const printers = [
  [
    "gh",
    /^auth (?:token|status .*(?:-t\b|--show-token))|^auth status (?:-t|--show-token)/,
  ],
  [
    "git",
    /^credential|\bcredential-\S+ get|^config .*(?:extraheader|password|token)/,
  ],
  ["security", /find-\S*password|dump-keychain|\bexport\b|find-key/],
  ["op", /^(?:read|item get|inject|signin|document get)/],
  ["pass", /^(?!ls|insert|init|git)./],
  ["bw", /^(?:get|list|export|unlock|serve)/],
  ["lpass", /^(?:show|export)/],
  ["gcloud", /print-(?:access|identity)-token|secrets versions access/],
  [
    "aws",
    /get-secret-value|with-decryption|get-login-password|export-credentials|configure get|get-session-token|assume-role/,
  ],
  ["az", /get-access-token|secret show|keys list|credential/],
  ["kubectl", /secret|config view.*--raw|create token/],
  ["vault", /^(?:read|kv get|print token|token)/],
  ["heroku", /^(?:config|auth:token|authorizations)/],
  ["railway", /^(?:variables?|vars?)\b|^run .*\b(?:env|printenv)$/],
  ["vercel", /^env pull/],
  ["supabase", /^(?:status|start)\b|api-keys|gen signing-key|branches get/],
  ["npm", /^(?:token|config (?:get .*(?:auth|token|password)|ls -l|list -l))/],
  ["claude", /^setup-token/],
  ["gpg", /export-secret|--decrypt|(?:^| )-d\b/],
  ["doppler", /^(?:secrets|run)/],
  ["flyctl", /auth token|tokens/],
  ["fly", /auth token|tokens/],
  ["netlify", /^env:(?:get|list)/],
  ["firebase", /^login:ci/],
  ["wrangler", /auth token/],
  ["stripe", /^config/],
  ["hf", /^auth token/],
  [
    "docker",
    /^compose .*config|^(?:compose )?(?:exec|run) .*\b(?:env|printenv)$/,
  ],
  ["docker-compose", /\bconfig\b|^(?:exec|run) .*\b(?:env|printenv)$/],
  ["sops", /-d\b|--decrypt|^decrypt|^exec/],
  ["ssh-keygen", /(?:^| )-\w*y/],
  ["ssh-add", /(?:^| )-\w*L/],
  ["wifi-password", /^/],
];
const readers = new Set(
  "cat bat less more most head tail tac nl grep egrep fgrep rg ag ack sed awk gawk cut strings xxd od hexdump base64 sort uniq diff cmp jq yq plutil openssl sqlite3 python python3 node ruby perl php osascript open pbcopy tee cp scp rsync curl nc ncat xargs code source . vi vim nano".split(
    " ",
  ),
);

/** A key file as an option: also --file=.env, @.env, .env* and .e* */
const isKeyFile = (word) =>
  [word, word.replace(/^-{1,2}[\w-]+=/, ""), word.replace(/^@/, "")].some(
    (w) =>
      holdsKeys(w) ||
      holdsKeys(w.replace(/[*?]+$/, "")) ||
      /(?:^|\/)\.(?:e|en|env|\?+)[*?]/.test(w),
  );
/** Key files in the quotes of a program text: open('.env') */
const isQuoted = (text) =>
  [...text.matchAll(/(["'`])([^"'`\n]*)\1/g)].some(
    ([, , word]) => /[./]/.test(word) && isKeyFile(word),
  );
/** The options that name files. The first word of a search is what it looks for. */
function filesOf({ name, args }) {
  if (!/^(?:[efz]?grep|rg|ag|ack|jq|yq|sed|g?awk)$/.test(name)) return args;
  const first = args.findIndex((a) => !a.startsWith("-"));
  return args.filter((_, i) => i !== first);
}
/** A key file that a program only works with, such as `ssh -i key.pem`. */
const isOnlyUsed = (name, args, i) =>
  /^--env-file/.test(args[i]) ||
  args[i - 1] === "--env-file" ||
  (/^(?:ssh|scp|sftp)$/.test(name) && args[i - 1] === "-i") ||
  // `cp .env.example .env` writes it
  (/^(?:cp|scp|rsync)$/.test(name) &&
    i > 0 &&
    i === args.length - 1 &&
    // `cp -t out .env` reads it
    !(name === "cp" && args.some((a) => /^-(?:\w*t|-t)/.test(a))));
/** git commands that show what is in a file. All others only name it. */
function gitShows([command, ...rest]) {
  if (
    !/^(?:show|diff|difftool|log|cat-file|blame|annotate|grep|archive|stash|format-patch)$/.test(
      command,
    )
  )
    return false;
  const after = rest.indexOf("--");
  return rest.some(
    (word, i) =>
      !(word.startsWith("-") && word !== "--") &&
      // A branch may be called feature/auth, but a key file has a dot.
      ((after >= 0 && i > after) || /[.][^/]*$/.test(word)) &&
      isKeyFile(word.replace(/^[^:]*:/, "")),
  );
}

/**
 * "prints": it is there to show a secret. "uses": it only gets a file with keys.
 * script: the text that a shell will read, if there is one.
 */
function secretIn(list, script = "") {
  const read = [...script.matchAll(/<\s*["']?([^\s<>"'|;&()]+)/g)];
  if (read.some(([, file]) => isKeyFile(file))) return "prints";
  let uses = false;
  for (const piece of list) {
    const { name, args } = piece;
    const all = args.join(" ");
    if (printers.some(([program, how]) => program === name && how.test(all)))
      return "prints";
    if (name === "git") {
      if (gitShows(args)) return "prints";
      continue;
    }
    const given = args.filter((a, i) => !isOnlyUsed(name, args, i));
    const files = filesOf({ name, args: given }).some(isKeyFile);
    if (files && readers.has(name)) return "prints";
    if (isInterpreter(name) && args.some(isQuoted)) return "prints";
    // It searches for them, and may show what it finds.
    if (/^g?find$/.test(name) && files && /-exec|-ok/.test(all))
      return "prints";
    const looks = name === "docker" && /\binspect\b/.test(all);
    if (
      files ||
      looks ||
      name === "printenv" ||
      args.some(isKeyFile) ||
      /--env-file/.test(all)
    )
      uses = true;
  }
  return uses ? "uses" : null;
}

module.exports = {
  blackOut,
  holdsKeys,
  isKeyName,
  leftOut,
  secretIn,
  visible,
};
