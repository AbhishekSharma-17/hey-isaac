// “Always allow” beside “Allow once” (SAF-1): one kind of step, in one app, and in a
// browser only on one site. Kept in the setting alwaysAllowed, and taken back in
// Settings, under Permissions.
const { siteOf, webAddress } = require("./address");
const { table } = require("./table");

const most = 200;
const isSame = (a, b) =>
  a.kind === b.kind && a.app === b.app && a.site === b.site;

/** createLasting({ personal }) -> { scopeOf, isAllowed, save } */
function createLasting({ personal }) {
  const saved = () => {
    try {
      return personal.get("alwaysAllowed") ?? [];
    } catch {
      return []; // nobody knows, so Isaac asks
    }
  };

  /**
   * What “always” would cover for this step: { kinds, app, name, site? }. Null where it
   * can't be offered: paying, passwords and administrator rights, a program or a page
   * that wants it, and wherever nobody knows in which app or on which site it is.
   */
  function scopeOf(found, { seen }, { fromTool, foreignWords }) {
    if (!seen || fromTool || foreignWords) return null;
    const known = [...new Set(found)].filter((k) => k !== "unclear");
    const kinds = known.length ? known : ["unclear"];
    if (!kinds.every((k) => table[k]?.lasting)) return null;
    // Whatever is typed into a terminal is a command, and those have their own “always”.
    if (seen.app.kind === "terminal") return null;
    const app = seen.app.id || seen.app.name;
    const { name } = seen.app;
    if (!seen.web && !seen.app.isBrowser) return { kinds, app, name };
    const page = webAddress(seen.page ?? "");
    return page && { kinds, app, name, site: siteOf(page) };
  }
  const entries = ({ kinds, ...where }) =>
    kinds.map((kind) => ({ kind, ...where }));

  const isAllowed = (scope) =>
    !!scope &&
    entries(scope).every((one) => saved().some((old) => isSame(old, one)));

  /** It holds for the next time. This step goes on, whether it could be saved or not. */
  async function save(scope) {
    const old = saved();
    const added = entries(scope).filter((e) => !old.some((o) => isSame(o, e)));
    const all = [...old, ...added].slice(-most);
    const { error } = (await personal.set("alwaysAllowed", all)) ?? {};
    if (error) console.error("“Always” couldn’t be saved:", error);
  }
  return { scopeOf, isAllowed, save };
}

module.exports = { createLasting };
