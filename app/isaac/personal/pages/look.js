// The three themes, light or dark, and what is seen while sharing the screen.
async function lookPage() {
  const { theme, mode, quiet, cursor } = info.settings;
  const set = (key) => (value) => ask("set", key, value);
  const isDark = matchMedia("(prefers-color-scheme: dark)").matches;
  const about = {
    graphite: tr("Neutral"),
    blue: tr("Like macOS"),
    ember: tr("Isaac’s orange"),
  };
  const known = info.themes.length
    ? info.themes
    : Object.keys(about).map((id) => ({
        id,
        label: id[0].toUpperCase() + id.slice(1),
      }));
  const card = (t) => ({
    value: t.id,
    node: h(
      "button.theme",
      null,
      t.dark && sample(isDark ? t.dark : t.light),
      h("b", null, t.label),
      h("small", null, about[t.id]),
    ),
  });
  return {
    title: tr("Look"),
    nodes: [
      group(
        null,
        null,
        h(
          ".ln.look",
          null,
          words(tr("Theme")),
          h(
            "span.r",
            null,
            choose(
              h(".themes", { "aria-label": tr("Theme") }),
              known.map(card),
              theme,
              set("theme"),
            ),
          ),
        ),
        line(
          tr("Brightness"),
          null,
          segments(
            tr("Brightness"),
            [
              ["system", tr("Like the computer")],
              ["light", tr("Light")],
              ["dark", tr("Dark")],
            ],
            mode,
            async (value) => {
              await set("mode")(value);
              await redraw();
            },
          ),
        ),
        line(
          tr("Isaac’s cursor"),
          tr(
            "It shows where Isaac clicks, scrolls, drags and draws. Yours stays free.",
          ),
          segments(
            tr("Isaac’s cursor"),
            [
              ["orange", tr("Orange")],
              ["blue", tr("Blue")],
              ["green", tr("Green")],
              ["pink", tr("Pink")],
              ["off", tr("Off")],
            ],
            cursor,
            set("cursor"),
          ),
        ),
      ),
      group(tr("Sharing your screen"), null, quietSwitch(quiet, set("quiet"))),
    ],
  };
}

/** A tiny window with a switch in the colours of a theme. */
function sample(c) {
  const node = h(
    "span.sample",
    { "aria-hidden": "true" },
    h("i"),
    h("i"),
    h("i"),
  );
  for (const [name, value] of Object.entries(c))
    node.style.setProperty("--s-" + name, value);
  return node;
}
