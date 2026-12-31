// Turns one theme of themes.json into CSS for any of Isaac's windows. The main
// process adds it with webContents.insertCSS, so a page needs no script for it.
// Light or dark follows nativeTheme.themeSource by itself.
const { themes } = require("./themes.json");

const names = Object.keys(themes);
const rules = (colours) =>
  Object.entries(colours)
    .map(([name, value]) => `--color-${name}:${value};`)
    .join("");

// Written twice, `:root` counts more than the one in tokens.css.
function themeCss(name) {
  const { light, dark } = themes[name] ?? themes.graphite;
  return `:root:root{color-scheme:light dark;${rules(light)}}
@media (prefers-color-scheme:dark){:root:root{${rules(dark)}}}`;
}

module.exports = { names, themeCss, themes };
