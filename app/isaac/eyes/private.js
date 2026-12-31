// What counts as private, and which apps show web pages.
const boxes = new Set(["text box", "search box", "combo box", "password box"]);
// "Show password" turns a password box into a plain one. Then only its name tells.
const passwordName =
  /pass(?:word|code|phrase|wort)|kennwort|contrase|mot de passe|senha|parola|пароль|密码|密碼|パスワード|पासवर्ड|كلمة (?:المرور|السر)|\bpin\b/iu;
const isPassword = ({ role, name, near }) =>
  role === "password box" ||
  (boxes.has(role) && [name, near].some((n) => passwordName.test(n ?? "")));
const pinCode = /\bpin ?code\b/gi; // also India's postcode
const otherName =
  /mail|name|phone|mobile|address|company|city|country|birth|search|message/i;
/** For what the user typed: “Email address” next to “Reset your password” takes no password. */
const isLoginBox = ({ role, name, near }) => {
  const own = (name ?? "").replace(pinCode, "");
  const isOther = own !== (name ?? "") || otherName.test(own);
  return isPassword({ role, name: own, near: isOther ? "" : near });
};
/** What a page calls a box in its code: its name, id or autocomplete. */
const passwordId =
  /pass(?:wor[dt]|wd|code|phrase)|kennwort|contrase|mot_?de_?passe|senha|parola|pwd(?![a-z])|one-time-code|(?:user|login|my|db|auth|admin|account|new|old|current|confirm|re)pass(?![a-z])|(?<!(?:boarding|season|ski|bus|day|travel|event)[^a-z]*)(?<![a-z])pass(?![a-z])/;
const aboutOther = /(?:mail|user|username|hint|question)$/;
function isPasswordId(id) {
  const words = (id ?? "").replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase();
  return passwordId.test(words) && !aboutOther.test(words);
}

// The Mac library has the same list in FloorRules.swift. This one counts on every system.
const managerIds =
  /^(?:com\.apple\.(?:keychainaccess|passwords)|com\.(?:1password|agilebits|bitwarden|dashlane|lastpass|nordsec\.nordpass|markmcguill\.strongbox)|org\.(?:keepassxc|gnome\.(?:seahorse|world\.secrets)|kde\.kwalletmanager5?)|me\.proton\.pass|in\.sinew\.enpass)(?:$|[.\w-])/i;
const managerNames =
  /^(?:1password(?: \d+)?|bitwarden|dashlane|keepassxc|lastpass|keychain access|passwords|passwords and keys|secrets|seahorse|kwalletmanager5?|keepass2?|proton pass|enpass|nordpass|keeper password manager|strongbox)$/i;
const isManager = ({ bundle, name }) =>
  managerIds.test(bundle ?? "") || managerNames.test(name ?? "");

// Their menus show what was copied, and that can be a password.
const isClipboardTool = ({ name }) =>
  /clip(?:board|y|book|menu)?\b|^(?:maccy|paste(?:bot|now)?|pasta|flycut|copied|jumpcut|unclutter|copy ?(?:clip|['’]em).*)$/i.test(
    name ?? "",
  );

// Password managers on the web, in the browser itself and in its extensions.
const managerHosts =
  /(?:^|\.)(?:1password\.(?:com|eu|ca)|bitwarden\.(?:com|eu)|lastpass\.com|dashlane\.com|nordpass\.com|keepersecurity\.(?:com|eu)|pass\.proton\.me|passwords\.google\.com)$/i;
function isPrivatePage(address) {
  if (/^[\w-]+-extension:/i.test(address)) return true;
  if (
    /^(?:about:logins|[\w-]+:\/\/(?:password-manager|settings\/passwords))/i.test(
      address,
    )
  )
    return true;
  return managerHosts.test(URL.parse(address)?.hostname ?? "");
}

/** Of a tab in the background only its title is known. */
const isPrivateTitle = (title) =>
  /^(?:passwords|passwörter|mots de passe|contraseñas)$|(?<!\p{L})(?:1password|bitwarden|dashlane|lastpass|keepass(?:xc)?|nordpass|enpass|proton pass|keeper (?:web )?vault|(?:google )?password manager)(?!\p{L})/iu.test(
    title.trim(),
  );

const browserIds =
  /^(?:com\.apple\.safari|com\.google\.chrome|org\.chromium|com\.brave\.browser|com\.microsoft\.edge|company\.thebrowser|org\.mozilla|com\.operasoftware|com\.vivaldi|com\.kagi|app\.zen-browser|com\.duckduckgo|ai\.perplexity\.comet|com\.openai\.atlas|org\.torproject|org\.gnome\.epiphany|org\.kde\.falkon|org\.qutebrowser|io\.gitlab\.librewolf|net\.waterfox|ru\.yandex|net\.mullvad\.mullvadbrowser|com\.naver\.whale)/i;
const browserNames =
  /^(?:safari(?: technology preview)?|(?:google )?chrome(?: beta| dev| canary)?|chromium(?: web browser)?|(?:mozilla )?firefox(?: .+)?|tor browser|brave(?:(?: web)? browser)?(?: beta| nightly)?|microsoft edge(?: beta| dev| canary)?|opera(?: gx| air)?|vivaldi|orion|arc|dia|zen(?: browser)?|librewolf|waterfox|mullvad browser|yandex(?: browser)?|(?:naver )?whale|duckduckgo|comet|chatgpt atlas|(?:avast|avg)(?: secure)? browser|ccleaner browser|ghost browser|epic privacy browser|aloha(?: browser)?|maxthon(?: browser)?|floorp|pale moon|basilisk|seamonkey|icecat|thorium|helium|sidekick|wavebox|sigmaos|ladybird|midori|konqueror|gnome web|epiphany|falkon|qutebrowser)$/i;
// Only in these a window without a web page is one that couldn't be read.
const isBrowser = ({ bundle, name }) =>
  browserIds.test(bundle ?? "") || browserNames.test(name ?? "");

module.exports = {
  boxes,
  isPassword,
  isLoginBox,
  isPasswordId,
  isManager,
  isClipboardTool,
  isPrivatePage,
  isPrivateTitle,
  isBrowser,
};
