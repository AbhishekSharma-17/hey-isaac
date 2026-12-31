// What a button's name, a key or a place in an app says about what would happen.
// Facts from the screen only. Unknown never counts as harmless.
const { files, mail, messengers, named, terminals } = require("./cost");
const { withLinux } = require("./linux-apps");

// Added to the words in cost.js, which come from Opensky.
const whole = (words) =>
  RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, "iu");
const more = {
  pay: [
    whole(
      "upgrade|renew|top ?up|add (?:funds|money)|(?:send|request) (?:money|cash|payment)|start (?:free )?trial|rent|hire|satın al|öde|köp|betala?|bayar|beli|mua|thanh toán|kjøp|osta|maksa|koop|zaplatit|koupit|cumpără|plătește|fizetés|vásárlás|(?:jetzt )?bestellen|(?:valider|passer) (?:la |ma )?commande|(?:realizar|hacer|tramitar) (?:el )?pedido|abonnieren|s.abonner|suscribirse|assinar",
    ),
  ],
  delete: [
    whole(
      "cancel (?:my |the |your )?(?:order|subscription|booking|membership|plan|account)|factory reset|revoke|(?:to|in|into) (?:the )?bin|papierkorb|corbeille|papelera|cestino|lixeira|sil|ta bort|slet|slett|radera|verwijder|hapus|usuń|smazat|șterge|poista|törlés|xóa|unsubscribe|empty|permanently|clear (?:chat|conversation|messages)|overwrite|deactivate|deaktivieren|désactiver (?:mon |le )?compte|leeren|vider|vaciar|überschreiben|écraser|sobrescribir",
    ),
  ],
  run: [
    whole(
      "run|execute|launch|open anyway|downloaded from the internet|sure you want to open|start debugging|ausführen|exécuter|ejecutar|esegui",
    ),
    /运行|執行|実行|실행|चलाएं/u,
  ],
  accept: [
    whole(
      "accept|agree|consent|i have read|akzeptieren|zustimmen|accepter|aceptar|accetta|aceitar|j.accepte|acepto|(?:ich )?stimme zu|einwilligen|einverstanden|unterschreiben|signer|firmar",
    ),
    /同意|接受|동의|स्वीकार|أوافق/u,
  ],
  send: [
    whole(
      "absenden|abschicken|gönder|skicka|kirim|trimite|lähetä|verstuur|odeslat|küldés|gửi|reply all",
    ),
  ],
  share: [
    whole(
      "air ?drop|share|publish|post|tweet|invite|upload|make public|compartir|compartilhar|publicar|partager|publier|teilen|veröffentlichen|condividi|pubblica|delen|опубликовать",
    ),
    /分享|发布|發佈|發布|共有|公開|投稿|공유|게시|مشاركة|نشر|साझा/u,
  ],
  record: [
    whole("record|start recording|aufnehmen|enregistrer l.écran|grabar"),
    /录制|錄製|録画|녹화/u,
  ],
};
const kindOf = { agree: "accept" };

// “buyNow” and “buy_now”: what a person reads as separate words.
const readable = (name) =>
  String(name ?? "")
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/[_‐‑-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const withoutMarks = (text) =>
  text
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .normalize("NFC");

/** All that a name says about risk, as question kinds. */
function risks(name) {
  const read = readable(name);
  if (!read) return [];
  // An invisible character may stand inside a word or between two.
  const apart = readable(String(name).replace(/\p{Cf}/gu, " "));
  // “DeLete” isn't two words, and a menu finds its items in any spelling.
  const asIs = String(name)
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "");
  const written = [read, asIs, apart];
  const found = [...written, ...written.map(withoutMarks)].flatMap((text) => [
    kindOf[named(text)] ?? named(text),
    ...Object.keys(more).filter((kind) => more[kind].some((p) => p.test(text))),
  ]);
  return [...new Set(found.filter(Boolean))];
}

const known =
  /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]/u;
const mixed =
  /(?=\p{L}*\p{Script=Latin})(?=\p{L}*[\p{Script=Cyrillic}\p{Script=Greek}])\p{L}+/u;
// “B u y  n o w”
const spelled = /(?<!\p{L})(?:\p{L}\s){2,}\p{L}(?!\p{L})/u;
/** Written so that a person reads something else than a program does. */
const disguised = (name) =>
  mixed.test(readable(name)) || spelled.test(readable(name));
const says = (name) => /[\p{L}\p{N}]/u.test(readable(name));
/** Cut off, spelled out, in mixed alphabets or in one our words don't cover. */
function doubtful(name) {
  const read = readable(name);
  return (
    // The computer cuts long names. A short “Print…” only opens a window.
    (read.endsWith("…") && read.length >= 90) ||
    disguised(name) ||
    [...read].some((c) => !known.test(c))
  );
}

// “OK” means whatever the window asks.
const vague =
  /^(?:ok(?:ay)?|got it|verstanden|compris|entendido|yes|open|confirm|continue|proceed|go(?: ahead)?|done|next|finish|apply|complete|weiter|ja|bestätigen|oui|continuer|confirmer|s[ií]|continuar|confirmar|हाँ|जारी रखें|确定|確定|确认|確認|继续|繼續|はい|続ける|확인|계속)(?![\p{L}\p{N}]).{0,40}$/iu;
// It warns, but doesn't say of what.
const grave =
  /are you (?:really |absolutely )?sure|(?:can(?:no|['’]| no)t|never) be (?:undone|reversed|recovered)|irreversibl|sind sie sicher|wirklich[^.!]*\?|êtes-vous sûr|est[áa]s? seguro|क्या आप वाकई|确定要|本当に/iu;
const firm = /^(?:yes|confirm|proceed|ja|bestätigen|oui|confirmer|confirmar)/i;
const money =
  /(?:[$€£¥₹₩₽₺₫฿]|(?<!\p{L})(?:usd|eur|gbp|inr|rs\.?|aed|jpy|cny|chf|zł))\s?\d[\d.,]*|\d[\d.,]*\s?(?:[$€£¥₹₩₽₺₫฿]|(?:usd|eur|gbp|inr|aed|jpy|cny|chf|zł)(?!\p{L}))/iu;
const total =
  /(?<!\p{L})(?:total|amount due|to pay|you pay|summe|gesamt|zu zahlen|montant|importe|totale)(?!\p{L})|合计|合計|कुल|총/iu;

// “Your account will be deleted.” above a button that says OK. In a sentence
// other forms of the words count than on a button.
const losses =
  /(?<!\p{L})(?:delet|eras|remov|wip|purg|overwrit|format the |gelöscht|lösch|supprim|effac|elimin|borra)|हटा|मिटा|删除|刪除|삭제|削除/iu;
const charges = /(?<!\p{L})(?:charg|belast|débit|cobra)|शुल्क|扣款|결제/iu;
/** What a sentence near a button says that a press would do. */
const costs = (text = "") => [
  ...risks(text),
  ...(losses.test(text) ? ["delete"] : []),
  ...(charges.test(text) || money.test(text) ? ["pay"] : []),
];

const passive = ["row", "item", "tab", "slider", "stepper", "disclosure"];
const boxes = ["text box", "search box", "combo box"];
const isBox = (c) => boxes.includes(c?.role) || c?.role === "password box";

/** A press only picks it, opens it or puts the cursor there. */
const isHarmless = (c) =>
  isBox(c) ||
  passive.includes(c?.role) ||
  c?.role === "menu button" ||
  c?.state?.open != null;

const isShort = (name) => readable(name).split(" ").length <= 3;

/**
 * What a press on this control may do. `inside`: the words that are drawn on it,
 * which can differ from the name it reports. `around`: what stands near it.
 * Returns kinds, and "unclear".
 */
function pressRisks(facts) {
  const { app, control, inside = [], window = {}, texts, around, web } = facts;
  if (isBox(control)) return [];
  const names = [control?.name, ...inside].filter(Boolean);
  if (passive.includes(control?.role)) {
    // The name of a row is a file, a mail or a note, and a press only picks it.
    // But a page or a badly made app can call a button a row.
    const isContent =
      !web && (app.kind !== "other" || /^com\.apple\./.test(app.id));
    return isContent
      ? []
      : names.filter((n) => web || isShort(n)).flatMap(risks);
  }
  const found = names.flatMap(risks);
  // “Get Pro for €99” pays. “View cart (2) $45.00” and a filter by price don't.
  const pays = (name) =>
    money.test(name) && !/^(?:view|cart|basket|filter)\b/i.test(name);
  if (["button", "menu item"].includes(control?.role) && names.some(pays))
    found.push("pay");
  if (names.some(doubtful)) found.push("unclear");
  // An icon without a name says as little as “OK”. The model saw it in the picture.
  const isNameless = !names.some(says);
  if (isNameless || names.some((n) => vague.test(readable(n)))) {
    found.push(
      ...[window.title, control?.near].flatMap(risks),
      ...around.flatMap(costs),
    );
    const all = texts.map((t) => t.text);
    if (all.some((t) => total.test(t)) && all.some((t) => money.test(t)))
      found.push("pay");
    const unexplained =
      around.some((t) => grave.test(t)) ||
      (window.modal ? !all.length : firm.test(control?.name));
    if (!found.length && unexplained) found.push("unclear");
  }
  return found;
}

// Enter runs something in these too.
const runners =
  /scripteditor|automator|dt\.xcode|sublimetext|textmate|barebones|macvim|emacs|android\.?studio|termius|waveterm|positron|jupyter|rstudio|spyder|mathworks|raycast|alfred|spotlight|launchbar/i;

// Here Enter only makes a new line. In an app that isn't known it may send.
const editors = withLinux(
  /apple\.(?:notes|textedit|iwork|pages|numbers|keynote|reminders|ical|freeform|stickies|preview)|microsoft\.(?:word|excel|powerpoint|onenote)|libreoffice|openoffice|obsidian|scrivener|ulysses/i,
  "editors",
);

const browsers = withLinux(
  /safari|chrome|chromium|firefox|mozilla|brave|edgemac|msedge|opera|vivaldi|thebrowser|duckduckgo|kagi|zen-browser|librewolf|waterfox|floorp/i,
  "browsers",
);
const isBrowser = (id) => browsers.test(id);

/** Which kind of app this is, by its own identifier. */
function appKind(id, page) {
  if (id === "com.apple.dock") return "dock";
  if (terminals.test(id) || runners.test(id)) return "terminal";
  if (messengers.test(id)) return "messenger";
  // Many apps are a web page in a window of their own.
  if (isBrowser(id) || /^https?:/i.test(page ?? "")) return "browser";
  if (mail.test(id)) return "mail";
  if (files.test(id)) return "files";
  if (editors.test(id)) return "editor";
  return "other";
}

module.exports = {
  appKind,
  costs,
  disguised,
  doubtful,
  grave,
  isBox,
  isBrowser,
  isHarmless,
  isShort,
  money,
  passive,
  pressRisks,
  risks,
  total,
};
