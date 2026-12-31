// What the pages of Settings may ask for about logins (personal/desk.js). Which
// logins there are only the computer's own windows show.

/** logins: left out if this computer can't fill them in. */
function loginsDesk({ logins, tr }) {
  const all = () => {
    if (!logins) throw Error(tr("This computer can’t do this yet."));
    return logins;
  };
  return {
    /** again: a click on “Try again”. */
    logins: async (again) => (logins ? logins.state(again === true) : null),
    openLogins: (which) => all().window(which),
    lockLogins: () => all().lock(),
  };
}

module.exports = { loginsDesk };
