// What Isaac says at a page that asks for a password. It belongs to all parts, so
// that it is the same everywhere (PWD-1).
const signIn = "Please sign in, then say carry on.";
// PWD-8. It also counts if nobody can tell, so it doesn't claim to know.
const mayShow =
  "This may show the password that was just filled in, so I’m not reading it. Say carry on in 2 minutes.";

/**
 * What Chrome, Dia and their like offer below a box: saved logins, addresses, earlier
 * words. A window of its own that nobody can read. It shows a password only as dots.
 */
const isOfferList = (w, pid) => w.pid === pid && w.layer === 102;

module.exports = { isOfferList, mayShow, signIn };
