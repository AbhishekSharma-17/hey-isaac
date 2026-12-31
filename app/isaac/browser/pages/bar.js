// Draws what the main process says. Titles and addresses come from websites and
// go in as text only.
const at = (id) => document.getElementById(id);
const reload = '<path d="M19 12a7 7 0 1 1-2.200-5.100M19 4.500V8.500h-4"/>';
setPlatform(browser.platform);

browser.onState((state) => {
  const { words, tabs = [], note } = state;
  if (!words) return;
  // Drawing anew would take the cursor from whoever uses the keyboard here.
  const focused = document.activeElement?.dataset.id;
  const act = (what, value) => () => browser.do(what, value);
  at("tabs").replaceChildren(
    ...tabs.map((tab) =>
      h(
        ".tab" + (tab.isActive ? ".now" : ""),
        null,
        h(
          "button",
          {
            "data-id": "tab-" + tab.id,
            "aria-current": tab.isActive && "page",
            title: tab.title,
            onclick: act("tab", tab.id),
          },
          tab.title,
        ),
        round("", words.close, "close", act("close", tab.id), {
          "data-id": "close-" + tab.id,
        }),
      ),
    ),
  );
  const again = round("", words.reload, "back", act("reload"), {
    "data-id": "reload",
    disabled: !state.host,
  });
  again.replaceChildren(icon(reload));
  at("bar").replaceChildren(
    round("", words.back, "back", act("back"), {
      "data-id": "back",
      disabled: !state.canBack,
    }),
    again,
    h(
      "div",
      { id: "where", title: words.about },
      // The marks keep the letters in their order, only the cut is on the left.
      h("b", null, state.host && `\u2066${state.host}\u2069`),
      h("span", null, state.rest === "/" ? "" : state.rest),
    ),
    h(
      "button",
      {
        id: "stay",
        "data-id": "stay",
        role: "switch",
        "aria-checked": String(state.stays),
        disabled: !state.canStay,
        onclick: act("stay", !state.stays),
      },
      words.stay,
      h("span.sw" + (state.stays ? ".on" : "")),
    ),
    btn("sec", words.clear, act("clear"), { "data-id": "clear" }),
    btn("sec", words.hide, act("hide"), { "data-id": "hide" }),
  );
  at("note").hidden = !note;
  if (note)
    at("note").replaceChildren(
      h("span", null, note.text),
      note.button && btn("pri", note.button, act("out"), { "data-id": "out" }),
    );
  if (focused) document.querySelector(`[data-id="${focused}"]`)?.focus();
});
browser.do("ready");
