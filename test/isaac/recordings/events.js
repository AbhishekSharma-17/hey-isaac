// What the watching on the Mac hands over, made up.
let at = 0;
/** One thing the user did in the window "Invoices" of the app "Books". */
const event = (action, more) => ({
  at: ++at,
  app: "Books",
  window: "Invoices",
  action,
  ...more,
});
const button = (name, more) =>
  event("press", { target: { role: "button", name }, ...more });
const typed = (name, text, more) =>
  event("fill", { target: { role: "text box", name }, text, ...more });

module.exports = { button, event, typed };
