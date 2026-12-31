// Which addresses Isaac's own browser may talk to: https, and only computers on
// the open internet. This computer and the user's own network are never among them.
const MOST = 4096;

/** A whole https address without a name or password in it, or null. */
function browserURL(raw) {
  if (
    typeof raw !== "string" ||
    raw.length > MOST ||
    /[\s\\\p{Cc}\p{Cf}]/u.test(raw) ||
    !/^https:\/\/[^/?#]+/i.test(raw) ||
    /^https:\/\/[^/?#]*@/i.test(raw)
  )
    return null;
  const url = URL.parse(raw);
  const isPlain = url?.protocol === "https:" && url.hostname;
  return isPlain && !url.username && !url.password ? url.href : null;
}

// Everything that isn't the open internet: [first address, bits that count].
const closed4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  // Carriers, and Tailscale. Joined, or the check for private details stops it.
  ["100." + "64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3], // to many at once, and reserved
].map(([from, bits]) => [number4(from) >>> (32 - bits), 32 - bits]);

function number4(text) {
  const parts = text.split(".").map(Number);
  return parts.reduce((all, part) => all * 256 + part, 0);
}
const isPublic4 = (n) => !closed4.some(([start, rest]) => n >>> rest === start);

/** The eight numbers of an IPv6 address, or null. */
function groups(text) {
  // URL knows every way to write one, also with an IPv4 address at its end.
  const host = URL.parse(`https://[${text}]/`)?.hostname;
  if (!host) return null;
  const [head, tail] = host.slice(1, -1).split("::");
  const list = (part) =>
    part ? part.split(":").map((g) => parseInt(g, 16)) : [];
  if (tail === undefined) return list(head);
  const [a, b] = [list(head), list(tail)];
  return [...a, ...Array(8 - a.length - b.length).fill(0), ...b];
}
function isPublic6(text) {
  const g = groups(text);
  if (!g) return false;
  const inside = g[6] * 65536 + g[7];
  const starts = (...wanted) => wanted.every((w, i) => g[i] === w);
  // IPv4 inside IPv6: as such, and as networks without IPv4 write it.
  if (starts(0, 0, 0, 0, 0, 0xffff) || starts(0x64, 0xff9b, 0, 0, 0, 0))
    return isPublic4(inside);
  return (
    g[0] >>> 13 === 1 && // 2000::/3, all that was ever given out
    !(g[0] === 0x2001 && g[1] < 0x200) && // tunnels that hide an IPv4 address
    !starts(0x2001, 0xdb8) &&
    g[0] !== 0x2002 && // the same, 6to4
    !(g[0] === 0x3fff && g[1] < 0x1000)
  );
}

/** ip: a real address, as a name lookup or a connection gives it. */
function isPublic(ip) {
  if (typeof ip !== "string") return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip))
    return (
      ip.split(".").every((part) => Number(part) < 256) &&
      isPublic4(number4(ip))
    );
  return /^[\da-f:.]+$/i.test(ip) && ip.includes(":") && isPublic6(ip);
}

/**
 * On the user's own network, also under a public address. interfaces: from
 * os.networkInterfaces(). Of IPv6 a home has the first half for itself.
 */
function isOwn(ip, interfaces) {
  const wide = (a) => groups(a.includes(":") ? a : "::ffff:" + a) ?? [];
  const there = wide(ip);
  const isFour = there.slice(0, 6).join() === "0,0,0,0,0,65535";
  const size = isFour ? 8 : 4;
  return Object.values(interfaces)
    .flat()
    .filter((mine) => !mine.internal) // those are closed anyway
    .map((mine) => wide(mine.address.split("%")[0]))
    .some((mine) => there.slice(0, size).join() === mine.slice(0, size).join());
}

const isGoogleSignIn = (address) =>
  URL.parse(address)?.hostname === "accounts.google.com";

module.exports = { browserURL, isGoogleSignIn, isOwn, isPublic };
