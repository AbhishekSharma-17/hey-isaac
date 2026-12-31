const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isFixed } = require("../../../app/isaac/recordings/replay");
const { toSteps } = require("../../../app/isaac/recordings/steps");
const { check } = require("../../../app/isaac/contracts");
const { button, event, typed } = require("./events");

const made = (...events) => {
  const all = toSteps(events.map((e) => check("Watched", e)));
  check("Recording", {
    id: "r",
    playbookId: "general",
    name: "Test",
    purpose: "",
    ...all,
  });
  return all;
};
const labels = ({ steps }) => steps.map((s) => s.label);
// Joined, so that this file doesn't look as if it held a key.
const key = "sk-" + "ant-0123456789abcdefghij";

test("REC-2 a step has the app and window, the name and kind of the thing, the words around it and what changed", () => {
  const { steps } = made(
    button("Delete", {
      target: { role: "button", name: "Delete", near: "Bo Smith" },
      after: "Really delete?",
    }),
  );
  assert.deepEqual(steps[0], {
    id: "1",
    label: "Open Books",
    app: "Books",
    window: "",
    action: "open_app",
    input: { app: "Books" },
  });
  assert.deepEqual(steps[1], {
    id: "2",
    label: "Press “Delete” next to “Bo Smith”",
    app: "Books",
    window: "Invoices",
    target: { role: "button", name: "Delete", near: "Bo Smith" },
    action: "press",
    expect: { there: "Really delete?" },
  });
});

test("REC-2 no position and no picture is ever kept", () => {
  for (const more of [{ x: 5, y: 7 }, { picture: new Uint8Array([1]) }])
    assert.throws(() => check("Watched", button("Send", more)));
  assert.throws(() =>
    check("Watched", button("", { target: { role: "button", x: 1, y: 2 } })),
  );
  // From a task of Isaac's own, whose steps may have some.
  const { steps } = toSteps([
    { ...event("click"), input: { x: 5, y: 6 } },
    { ...button("Send"), x: 5, y: 7 },
  ]);
  assert.doesNotMatch(JSON.stringify(steps), /"[xy]\d?"/);
});

test("REC-2 a click that only puts the cursor into a box and the typing are one step", () => {
  const box = { role: "text box", name: "Month" };
  const got = made(
    event("click", { target: box }),
    typed("Month", "Mar"),
    typed("Month", "March"),
    button("Create"),
  );
  assert.deepEqual(labels(got), [
    "Open Books",
    "Write “March” into “Month”",
    "Press “Create”",
  ]);
});

test("REC-2 a step without a name stays in the list, for the AI", () => {
  const { steps } = made(
    event("click", { target: { role: "image" } }),
    event("click"),
  );
  assert.deepEqual(labels({ steps }).slice(1), [
    "Click something without a name",
    "Click something without a name",
  ]);
  assert.equal(steps[1].target.name, undefined);
});

test("REC-2 another app is opened first, and scrolling is no step", () => {
  const got = made(
    button("Copy"),
    event("scroll"),
    event("open_app", { app: "Mail", window: "Inbox" }),
    button("New", { app: "Mail", window: "Inbox" }),
    button("Copy"),
    event("choose_menu", { path: ["File", "Save > as"] }),
    event("press_keys", { text: "cmd+s" }),
  );
  assert.deepEqual(labels(got), [
    "Open Books",
    "Press “Copy”",
    "Open Mail",
    "Press “New”",
    "Open Books",
    "Press “Copy”",
    "Choose File › Save > as",
    "Press the keys cmd+s",
  ]);
});

test("REC-2 what the watching on the Mac tells without a name or a text", () => {
  const box = { role: "text box", name: "Command" };
  const got = made(
    event("open_app", { window: "" }),
    event("drag", { target: { role: "row", name: "", near: "May" } }),
    event("press_keys"),
    event("press_keys"),
    event("fill", { target: box }),
    event("sign_in", { window: "Bank" }),
    event("sign_in", { window: "Bank" }),
  );
  assert.deepEqual(
    got.steps.map(({ label, action }) => [label, action]),
    [
      ["Open Books", "open_app"],
      ["Drag something without a name next to “May”", "drag"],
      ["Type something that Isaac didn’t see", "press_keys"],
      ["Write [Command] into “Command”", "fill"],
      ["Sign in", "sign_in"],
    ],
  );
  assert.deepEqual(got.inputs, [{ id: "i1", label: "Command" }]);
  assert.deepEqual(got.steps.map(isFixed), [true, false, false, true, true]);
});

test("REC-3 nothing comes from a password box, and a login becomes one step", () => {
  const login = { window: "Sign in" };
  const got = made(
    button("Account"),
    typed("Email", "bo@example.org", login),
    event("fill", {
      ...login,
      target: { role: "password box", name: "Password" },
      text: "hunter2",
    }),
    button("Sign in", { ...login, after: "Home" }),
    button("Create"),
  );
  assert.deepEqual(labels(got), [
    "Open Books",
    "Press “Account”",
    "Sign in",
    "Press “Create”",
  ]);
  assert.equal(got.steps[2].action, "sign_in");
  assert.doesNotMatch(JSON.stringify(got), /hunter2|bo@/);
  // “Show password” turns it into an ordinary box. Then only its name tells.
  const shown = made(typed("Passwort", "hunter2"));
  assert.doesNotMatch(JSON.stringify(shown), /hunter2/);
});

test("REC-3 nothing comes from a password manager, whether an app, a page or a tab", () => {
  const got = made(
    button("Copy password", { app: "1Password", window: "Bank" }),
    button("Reveal", { app: "KeePassXC" }),
    button("Copy", { app: "Safari", page: "https://vault.bitwarden.com/#/x" }),
    button("Copy", { app: "Safari", window: "Bitwarden Web Vault" }),
  );
  assert.deepEqual(got.steps, []);
});

test("REC-3 a text that looks like a key is left out, and each run asks for it", () => {
  for (const [name, text] of [
    ["Note", key],
    ["API key", "x7Kp2-Lm9-Qr4"], // made up. gitleaks:allow
    ["Note", "my password is sunshine"],
    ["Security code", "482911"],
  ]) {
    const { steps, inputs } = made(typed(name, text), button("Save"));
    assert.equal(steps.length, 3, "the step stays");
    assert.equal(steps[1].text, undefined);
    assert.deepEqual(inputs, [{ id: "i1", label: name }]);
    assert.equal(steps[1].inputId, "i1");
    assert.ok(!JSON.stringify(steps).includes(text), name);
  }
});

test("REC-3 a key in a title, a name or an address is left out too", () => {
  const got = toSteps([
    button("Save", { window: "Token " + key, after: key }),
    button(key),
    event("open", { input: { address: `https://a.example/?token=${key}` } }),
  ]);
  assert.ok(!JSON.stringify(got).includes(key));
  assert.equal(got.steps.length, 4);
});

test("REC-2 a step on a website has the site, never its path or query", () => {
  const { steps } = made(
    button("Send", { app: "Chrome", site: "https://shop.example" }),
    button("Reset", {
      app: "Chrome",
      page: "https://staging.shop.example/orders/12?token=abc#x",
    }),
    button("Local", { app: "Chrome", page: "file:///tmp/page.html" }),
  );
  assert.deepEqual(
    steps.map((s) => s.site),
    [
      undefined,
      "https://shop.example",
      "https://staging.shop.example",
      undefined,
    ],
  );
  assert.doesNotMatch(JSON.stringify(steps), /orders|token|tmp/);
});

test("REC-3 a password or a one-time code is cut out of every text of a step", () => {
  for (const words of [
    "Your code is 482911",
    "482911 is your verification code",
    "PIN 4821",
    "Password: sun",
    "CVV 123",
    key,
  ])
    for (const more of [
      { target: { role: "button", name: "OK", near: words } },
      { target: { role: "button", name: words } },
      { window: words },
      { after: words },
    ]) {
      const event = made(button("OK", more));
      const all = JSON.stringify(event);
      assert.ok(!all.includes(words), `${words}: ${Object.keys(more)}`);
    }
  const menu = event("choose_menu", { path: ["File", "Copy 482911 code"] });
  assert.doesNotMatch(JSON.stringify(made(menu)), /482911/);
  // Ordinary numbers and labels stay.
  const { steps } = made(button("Change password", { window: "Order 482911" }));
  assert.equal(steps[1].target.name, "Change password");
  assert.equal(steps[1].window, "Order 482911");
});

test("REC-3 the text of a box without a name isn’t kept, and two such boxes stay two", () => {
  const { steps, inputs } = made(
    typed("", "Bo", { target: { role: "text box", name: "", near: "Pay to" } }),
    typed("", "482911"),
    typed("", "12"),
  );
  assert.doesNotMatch(JSON.stringify(steps), /“Bo”|"Bo"|482911|"12"/);
  assert.equal(steps.length, 4);
  assert.deepEqual(
    inputs.map((i) => i.label),
    ["Pay to", "Text", "Text 3"],
  );
});

test("REC-3 REC-7 after a login only the login button itself is left out", () => {
  const login = event("sign_in");
  for (const name of ["Sign in", "Log in", "Login"])
    assert.deepEqual(labels(made(login, button(name), button("New"))), [
      "Open Books",
      "Sign in",
      "Press “New”",
    ]);
  for (const name of ["Confirm transfer", "Pay", "Delete", "Create user"])
    assert.deepEqual(labels(made(login, button(name))), [
      "Open Books",
      "Sign in",
      `Press “${name}”`,
    ]);
});

test("Isaac’s own names for files and people aren’t repeated", () => {
  const { steps } = toSteps([
    {
      ...event("open", { input: { file: "file 3" } }),
      says: "Open may.pdf",
    },
  ]);
  assert.equal(steps[1].input, undefined);
  assert.equal(steps[1].label, "Open may.pdf");
});

test("REC-3 codes of products, places and discounts are no secrets, and a code to log in with is one", () => {
  for (const [name, text] of [
    ["Product code", "48291"],
    ["Postcode", "80331"],
    ["Country code", "0049"],
    ["Discount code", "SAVE20"],
    ["Promo code", "SPRING 2027"],
  ]) {
    const { steps, inputs } = made(typed(name, text), button("Save"));
    assert.equal(steps[1].text, text, name);
    assert.deepEqual(inputs, []);
    const { steps: more } = made(button("OK", { window: `${name} ${text}` }));
    assert.equal(more[1].window, `${name} ${text}`);
  }
  for (const words of [
    "Use 482 911 to log in",
    "482911 to sign in",
    "Product code 48291, your code is 482911",
  ])
    assert.doesNotMatch(
      JSON.stringify(made(button("OK", { window: words }))),
      /482 ?911/,
      words,
    );
  const iban = "DE89 3704 0044 0532 0130 00";
  assert.equal(made(typed("IBAN", iban)).steps[1].text, iban);
});

test("REC-3 only the name box and the password box of a login belong to “sign in”", () => {
  const login = event("sign_in");
  const after = (...events) => labels(made(...events)).slice(1);
  const user = [typed("Name", "Bo"), typed("Mail", "bo@example.org")];
  const written = [
    "Write “Bo” into “Name”",
    "Write “bo@example.org” into “Mail”",
  ];
  // A form that makes a user has a password box too.
  const enter = event("press_keys", { text: "enter" });
  assert.deepEqual(after(...user, login, enter), [...written, "Sign in"]);
  assert.deepEqual(after(...user, login), [...written, "Sign in"]);
  const tick = { role: "checkbox", name: "Send welcome mail" };
  assert.deepEqual(after(...user, login, event("press", { target: tick })), [
    ...written,
    "Sign in",
    "Press “Send welcome mail”",
  ]);
  assert.deepEqual(
    after(...user, login, typed("Phone", "0171 555"), button("Create user")),
    [
      ...written,
      "Sign in",
      "Write “0171 555” into “Phone”",
      "Press “Create user”",
    ],
  );
  // What was typed on the page before the login isn’t part of it.
  assert.deepEqual(
    after(typed("Search", "tea"), typed("User", "bo"), login, button("Log in")),
    ["Write “tea” into “Search”", "Sign in"],
  );
});

test("REC-3 a text typed after a login is kept or asked for, and only a code for it is left out", () => {
  const login = event("sign_in");
  const near = { role: "text box", near: "Amount" };
  const got = made(
    login,
    event("fill", { target: { role: "text box", name: "Message" } }),
    event("fill", { target: near, text: "250" }),
    button("Post"),
  );
  assert.deepEqual(labels(got).slice(1), [
    "Sign in",
    "Write [Message] into “Message”",
    "Write [Amount] into something without a name next to “Amount”",
    "Press “Post”",
  ]);
  for (const text of ["482 911", undefined])
    assert.deepEqual(
      labels(made(login, typed("Code", text), button("Log in"))),
      ["Open Books", "Sign in"],
    );
});

test("REC-3 a box beside “Reset your password” is no login, a new password is one", () => {
  const typed = (name, near) =>
    toSteps([
      {
        ...{ at: 1, app: "Browser", window: "Shop", action: "fill" },
        target: { role: "text box", name, near },
      },
    ]).steps.at(-1).action;
  assert.equal(typed("Email address", "Reset your password"), "fill");
  assert.equal(typed("PIN code"), "fill");
  assert.equal(typed("First name", "Password"), "fill");
  assert.equal(typed("At least 8 characters", "Password"), "sign_in");
});
