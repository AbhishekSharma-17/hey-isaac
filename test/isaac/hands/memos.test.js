// What the gate remembers from one task to the next.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemos } = require("../../../app/isaac/hands/memos");

const personal = { active: () => null, playbooks: () => [] };
const tasks = { list: () => [] };

test("SAF-3 a file is named until it was sent from its own chat, or the app was closed", () => {
  const memos = createMemos({ tasks, personal });
  const chat = (name, pid = 7) => ({
    app: { pid, id: "net.whatsapp.WhatsApp", kind: "messenger" },
    window: { id: 1, y: 0 },
    page: null,
    texts: [{ text: name, x: 300, y: 10, w: 80, h: 20 }],
    controls: [],
  });
  const named = (task, pid = 7) =>
    memos
      .about(task, "model")
      .attached(chat("Priya", pid))
      .map(({ label, value }) => `${label}: ${value}`);
  memos.attach(chat("Priya"), "Rent.pdf");
  memos.attach(chat("Priya"), "Photo.jpg");
  memos.attach(chat("Bob"), "Plan.pdf");
  assert.deepEqual(named("t2"), [
    "File: Rent.pdf",
    "File: Photo.jpg",
    "Maybe also: Plan.pdf",
  ]);
  // Started again, the app has another process, and the file is gone.
  assert.deepEqual(named("t2", 8), []);
  memos.sent("t3", chat("Priya"));
  assert.deepEqual(named("t1"), ["Maybe also: Plan.pdf"]);
  memos.sent("t3", chat("Bob"));
  assert.deepEqual(named("t1"), []);
});
