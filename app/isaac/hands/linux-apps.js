// Apps of Linux, by the names of their desktop files. They only count there, so
// no rule of another system becomes looser through a name that looks alike.
const lists = {
  // Editors that can have a terminal in them too.
  terminals:
    /.*terminal|konsole|u?xterm|u?rxvt|tilix|terminator|terminology|guake|yakuake|tilda|sakura|ptyxis|(?:org\.gnome\.)?console|kgx|foot(?:client)?|cool-retro-term|blackbox|kate|geany|gnome-builder|org\.gnome\.builder|sublime[_-]text/,
  browsers: /epiphany|falkon|qutebrowser/,
  mail: /evolution|geary|kmail2?|mailspring|claws-mail/,
  files:
    /nautilus|dolphin|thunar|nemo|caja(?:-browser)?|pcmanfm(?:-qt)?|krusader/,
  // Only those without a terminal. The others ask before Enter.
  editors:
    /mousepad|org\.gnome\.texteditor|gnome-text-editor|kwrite|featherpad/,
};

/** `apps`, and on Linux also the ones on this list, whole names only. */
const withLinux = (apps, kind) =>
  process.platform === "linux"
    ? RegExp(`${apps.source}|^(?:[\\w-]+\\.)*(?:${lists[kind].source})$`, "i")
    : apps;

module.exports = { withLinux };
