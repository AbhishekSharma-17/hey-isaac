// What the bar of the browser's window shows. The page of the bar only draws it.
const hostOf = (tab) => URL.parse(tab?.url() ?? "")?.host ?? "";

/** now: the browser as it is. signIns: which sites stay signed in. */
function barState(now, { signIns, tr }) {
  const { active: tab, note } = now;
  const url = tab.url();
  const host = hostOf(tab);
  return {
    tabs: now.tabs.map((t) => ({
      id: t.id,
      title: t.title() || hostOf(t) || tr("New tab"),
      isActive: t === tab,
    })),
    host,
    rest: url.slice(url.indexOf(host) + host.length).slice(0, 300),
    canBack: tab.contents.navigationHistory.canGoBack(),
    isLoading: tab.isLoading(),
    stays: signIns.stays(host),
    canStay: !!host && signIns.canStay(),
    note:
      note === "google"
        ? {
            text: tr("Google doesn’t allow signing in here."),
            button: tr("Open in your browser"),
          }
        : note && { text: note },
    words: {
      back: tr("Back"),
      reload: tr("Reload"),
      close: tr("Close tab"),
      stay: tr("Stay signed in"),
      clear: tr("Clear everything"),
      hide: tr("Hide"),
      about: tr("Isaac’s own browser. Its sign-ins are apart from yours."),
    },
  };
}

module.exports = { barState, hostOf };
