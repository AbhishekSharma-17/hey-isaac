// Runs inside the question window. Everything is set as text and never as HTML,
// because it comes from pages, files and messages.
const { ipcRenderer } = require("electron");
const get = (id) => document.getElementById(id);
const settleMs = 400;

// Only the mouse allows. A key makes a “click” too, but without a pointer. A press
// by a screen reader or any other program makes one just like the mouse's, but the
// button that went down for it has no count.
const isMouse = (event) => event.isTrusted && event.detail > 0;

// Isaac or another program may have typed it, so no key presses what allows.
function refuseKeys(button) {
  button.onkeydown = button.onkeyup = (event) => {
    if (event.key !== "Tab") event.preventDefault();
  };
}

function row({ label, value }) {
  const [term, text] = ["dt", "dd"].map((tag) => document.createElement(tag));
  term.textContent = label;
  text.textContent = value;
  text.dir = "auto";
  return [term, text];
}

// What would be pressed, in the middle and with a ring around it.
async function show({ source, x, y }) {
  const image = get("preview");
  image.src = source;
  get("picture").hidden = false;
  try {
    await image.decode();
  } catch {
    return false;
  }
  const { clientWidth, clientHeight } = get("picture");
  image.style.left = clientWidth / 2 - x + "px";
  image.style.top = clientHeight / 2 - y + "px";
  return true;
}

// Why a spoken yes didn't count.
ipcRenderer.on("isaac:question-note", (_, words) => {
  get("how").textContent = words;
});

ipcRenderer.once("isaac:question", async (_, data) => {
  for (const key of ["title", "where", "content", "how"])
    get(key).textContent = data[key];
  get("content").hidden = !data.content;
  get("receipt").append(...data.receipt.flatMap(row));
  get("receipt").hidden = !data.receipt.length;
  get("no").textContent = data.no;
  get("yes").textContent = data.yes;

  // One button for each of several logins takes the place of “Allow once”.
  const allowing = data.picks
    ? data.picks.map((label, i) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn sec";
        button.tabIndex = -1;
        button.textContent = label;
        button.dir = "auto";
        get("picks").append(button);
        return [button, "once", i];
      })
    : [[get("yes"), "once"]];
  get("picks").hidden = !data.picks;
  get("yes").hidden = !!data.picks;
  for (const { lasts, label } of data.offers) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn sec";
    button.tabIndex = -1;
    button.textContent = label;
    get("offers").append(button);
    allowing.push([button, lasts]);
  }
  get("offers").hidden = !data.offers.length;
  if (data.keys) {
    for (const id of ["no", "facts"]) get(id).tabIndex = 0;
    // No button has the focus at first, so a key from before presses nothing.
    get("facts").focus();
  }

  // Nobody can allow what they couldn't see, so the end must have been in view.
  const facts = get("facts");
  let settled = false;
  let read = false;
  const ready = () => {
    read ||= facts.scrollHeight - facts.clientHeight - facts.scrollTop <= 2;
    for (const [button] of allowing) button.disabled = !(settled && read);
    get("how").textContent = read ? data.how : data.scroll;
  };
  for (const [button, lasts, pick] of allowing) {
    refuseKeys(button);
    let isDown = false;
    button.onmousedown = (event) =>
      (isDown = isMouse(event) && settled && read);
    button.onclick = (event) => {
      if (isDown && isMouse(event) && event.pointerType === "mouse")
        ipcRenderer.send(
          "isaac:question-answer",
          "yes",
          lasts,
          ...(data.picks ? [pick] : []),
        );
      isDown = false;
    };
  }
  get("no").onclick = (event) => {
    if (event.isTrusted) ipcRenderer.send("isaac:question-answer", "no");
  };
  facts.onscroll = ready;
  window.onresize = ready;
  if (data.picture && !(await show(data.picture)))
    return ipcRenderer.send("isaac:question-answer", "no");
  ready();
  const main = document.querySelector("main").getBoundingClientRect().height;
  // As high as it needs to be to show everything at once, if the screen allows.
  ipcRenderer.send(
    "isaac:question-painted",
    Math.ceil(main + facts.scrollHeight - facts.clientHeight),
  );
  setTimeout(() => {
    settled = true;
    ready();
  }, settleMs);
});
