// SAF-5: which web addresses may be opened without a question. A page can trick
// a model into opening an address with private words in it, so a free address
// must be the very one the user knows, down to its last letter.
const { maySearch, plain, saidWords } = require("./words");

const isWeb = (url) => /^https?:$/.test(url?.protocol) && !!url.hostname;
/** The address behind a link, or null if it isn’t one of a website. */
function linkAddress(text) {
  const url = URL.parse(String(text ?? ""));
  return isWeb(url) ? url : null;
}
const hostAndPort = /^(?:localhost|[^\s/:?#]+\.[^\s/:?#]+):\d+(?:[/?#]|$)/i;
/** An address as people and browsers write it. “example.com” counts as one. */
function webAddress(text) {
  const t = String(text ?? "").trim();
  if (!t || /\s/.test(t)) return null;
  const isWhole = /^[a-z][a-z\d+.-]*:/i.test(t) && !hostAndPort.test(t);
  return linkAddress(isWhole ? t : "https://" + t);
}
const siteOf = (url) => url.hostname.replace(/^www\./, "").replace(/\.$/, "");

// What a browser opens and doesn't search for.
const looksLikeAddress = (text) =>
  !/\s/.test(text.trim()) && /[.:/]/.test(text.trim());
/** “site.example/a?b=some words” is an address as well, spaces or not. */
const spacedAddress = (text) =>
  /^\s*(?:https?:\/\/\S|[^\s/?#]+\.[^\s/?#]+[/?#])/i.test(text)
    ? text.trim().replace(/\s+/g, "%20")
    : text;

const comparable = (url) =>
  url.username || url.password
    ? null // “bank.example@evil.example” is made to be misread
    : siteOf(url) +
      (url.port && ":" + url.port) +
      url.pathname.replace(/\/$/, "") +
      url.search +
      url.hash;
const same = (a, b) =>
  comparable(a) !== null && comparable(a) === comparable(b);

const pattern =
  /(?<![@\p{L}\p{N}.])(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#][^\s<>"'“”]*)?/giu;
/** The addresses in a text. “example dot com” is how people say one. */
const addressesIn = (text) =>
  [text, text.replace(/\s+dot\s+/gi, ".").replace(/\s+slash\s+/gi, "/")]
    .flatMap((t) => t.match(pattern) ?? [])
    .map((t) => webAddress(t.replace(/[.,;:!?)\]]+$/, "")))
    .filter(Boolean);

// Well-known endings only. “youtube.zip” isn't the site someone means.
const ending =
  /^(.+?)\.(?:com|org|net|io|ai|co|in|uk|de|fr|es|it|nl|be|ch|at|se|no|dk|fi|pl|pt|ie|eu|us|ca|jp|tv|app|dev|co\.(?:uk|in|jp|kr|nz|za|id|il|th)|com\.(?:au|br|mx|sg|tr|hk|tw|ar|my)|(?:org|gov|ac)\.(?:uk|in))$/;
/** “amazon” for www.amazon.co.uk, or null if the name has more parts. */
function siteName(url) {
  // Every language of Wikipedia has a subdomain of its own.
  const site = siteOf(url).replace(/^[a-z]{2,3}\.(?=wikipedia\.org$)/, "");
  const name = site.match(ending)?.[1];
  return name && !name.includes(".") ? name : null;
}
/** The user said the name of this site: “open YouTube”, “hacker rank”. */
function siteNamed(url, own) {
  const name = siteName(url)?.replaceAll("-", "");
  if (!name || name.length < 2) return false;
  return own.some((o) => {
    const words = plain(o).split(" ");
    return words.some((_, i) =>
      [1, 2, 3].some((n) => words.slice(i, i + n).join("") === name),
    );
  });
}
const isHome = (url) =>
  url.pathname === "/" &&
  !url.search &&
  !url.hash &&
  !url.port &&
  !url.username &&
  !url.password;

const engines =
  /^(?:google\.(?:com|[a-z]{2}|com?\.[a-z]{2})|bing\.com|duckduckgo\.com|ecosia\.org|startpage\.com|search\.brave\.com)$/;
const isEngine = (url) => engines.test(siteOf(url));
/** The words of a plain search in an address, or null if there is more in it. */
function searchIn(url) {
  const [[name, words] = [], ...more] = [...url.searchParams].filter(
    ([key, value]) => key + value !== "goGo", // Wikipedia: to the page itself
  );
  const isPlain =
    /^(?:q|query|k|search|search_query)$/.test(name) &&
    /^\/(?:search|results|s|wiki\/Special:Search|w\/index\.php)?\/?$/.test(
      url.pathname,
    ) &&
    url.protocol === "https:" &&
    !(more.length || url.hash || url.port || url.username || url.password);
  return isPlain ? words : null;
}
/** A search with an engine or on a site they named, and with nobody else. */
const isTheirSearch = (url, spoken) =>
  (isEngine(url) || siteNamed(url, spoken)) &&
  maySearch(spoken, searchIn(url) ?? "");

/** A page of a site they named, with nothing added: “the Wikipedia page about the Moon”. */
function isOnTheirSite(url, own) {
  if (url.protocol !== "https:" || url.search || url.hash) return false;
  if (url.port || url.username || url.password) return false;
  try {
    return siteNamed(url, own) && maySearch(own, decodeURI(url.pathname));
  } catch {
    return false; // “%zz” says nothing that anybody could check
  }
}

// What shops and other sites write around the words of a search.
const frame = new Set(
  "s k q search query results shop store product products html en us uk de in go".split(
    " ",
  ),
);
// “256GB” in an address is the “256 GB” that they said.
const apart = (text) =>
  text.replace(/(?<=\d)(?=\p{L})|(?<=\p{L})(?=\d)/gu, " ");
/**
 * An address that says nothing but their own words, such as a search on a shop.
 * So it gives nothing away, whoever thought of the site.
 */
function hasOnlyTheirWords(url, spoken) {
  if (url.protocol !== "https:" || url.port || url.username || url.password)
    return false;
  // “ехample.com” in other letters is made to be misread.
  if (!siteName(url) || /xn--/.test(url.hostname)) return false;
  try {
    const all = decodeURIComponent(
      (url.pathname + url.search + url.hash).replaceAll("+", " "),
    );
    const words = plain(apart(all)).split(" ");
    const rest = words.filter((w) => !frame.has(w)).join(" ");
    return maySearch(spoken, all) && saidWords(spoken.map(apart), rest);
  } catch {
    return false;
  }
}

/**
 * True if SAF-5 exempts this address. facts: what the user's memory holds.
 * spoken: the user's sentences, also if a page has the same words.
 */
const mayOpen = (url, { own, spoken = own, facts = [] }) =>
  isTheirSearch(url, spoken) ||
  isOnTheirSite(url, own) ||
  hasOnlyTheirWords(url, spoken) ||
  own.flatMap(addressesIn).some((a) => same(a, url)) ||
  facts.flatMap(addressesIn).some((a) => same(a, url)) ||
  // A bare site without a subdomain has no room for anything private.
  (isHome(url) && !!siteName(url) && spoken.length > 0);

/** A link that shows one site and leads to another. */
const misleads = (name, url) =>
  addressesIn(name).some((shown) => {
    const [a, b] = [siteOf(shown), siteOf(url)];
    return a !== b && !b.endsWith("." + a);
  });

module.exports = {
  addressesIn,
  isEngine,
  linkAddress,
  looksLikeAddress,
  mayOpen,
  misleads,
  same,
  siteName,
  siteNamed,
  siteOf,
  spacedAddress,
  webAddress,
};
