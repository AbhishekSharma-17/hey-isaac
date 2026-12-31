// What the AI cost, and the limit.
async function costsPage() {
  const [{ month, all, playbooks }, runs] = await Promise.all([
    ask("costs"),
    ask("history"),
  ]);
  const { monthlyLimit } = info.settings;
  const [year, number] = month.split("-");
  const monthName = new Date(year, number - 1).toLocaleString(uiLanguage, {
    month: "long",
    year: "numeric",
  });
  const amount = input({
    id: "limit",
    inputmode: "decimal",
    value: monthlyLimit === null ? "" : String(monthlyLimit),
    placeholder: tr("No limit"),
  });
  const form = h(
    "form.key.short",
    null,
    h("span.unit", { "aria-hidden": "true" }, "$"),
    amount,
    h("button.btn.sec", null, tr("Save")),
  );
  form.lastChild.type = "submit";
  form.onsubmit = async (event) => {
    event.preventDefault();
    const typed = amount.value.trim().replace(/^\$\s*/, "");
    // “1,000” is a thousand, and “35,5” is what many Europeans type.
    const text = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(typed)
      ? typed.replaceAll(",", "")
      : typed.replace(",", ".");
    const value = text === "" ? null : Number(text);
    if (value !== null && !(value > 0 && value <= 10_000))
      return notice(
        tr("Type an amount such as 20, or leave it empty."),
        "warn",
      );
    await ask("set", "monthlyLimit", value);
    await redraw();
    notice(
      value === null
        ? tr("No limit.")
        : tr("Isaac will ask you at {limit}.", { limit: money(value) }),
      "ok",
    );
  };
  const isUnknown = all.unknown > 0;
  return {
    title: tr("Costs"),
    lead: tr("You pay the AI services directly. These are Isaac’s own sums."),
    nodes: [
      h(
        "section.group.sum",
        { "aria-label": monthName },
        h(
          ".body.box",
          null,
          h(
            ".cell",
            null,
            h("p.note", null, monthName),
            h("p.big", null, money(all.usd)),
            monthlyLimit !== null && meter(all.usd, monthlyLimit),
            monthlyLimit !== null &&
              all.usd >= monthlyLimit &&
              h("p.tip.warn", null, reachedText()),
            isUnknown &&
              h(
                "p.tip.warn",
                null,
                plural(
                  all.unknown,
                  "Plus {n} request whose price Isaac doesn’t know.",
                  "Plus {n} requests whose price Isaac doesn’t know.",
                ),
              ),
            all.planCalls > 0 &&
              h(
                "p.tip",
                null,
                plural(
                  all.planCalls,
                  "{n} request used your ChatGPT plan instead of money.",
                  "{n} requests used your ChatGPT plan instead of money.",
                ),
              ),
          ),
        ),
      ),
      group(
        tr("Monthly limit"),
        null,
        line(
          h("label", { for: "limit" }, tr("Ask me before spending more than")),
          tr(
            "At the limit Isaac pauses and asks. Leave it empty for no limit.",
          ),
          form,
        ),
      ),
      playbooks.length > 0 &&
        group(
          tr("By playbook"),
          null,
          ...playbooks.map((b) => row(b.name, null, costText(b))),
        ),
      group(
        tr("Last runs"),
        info.settings.keepRequests
          ? tr("What you asked is kept for 30 days.")
          : tr("What you asked isn’t kept. You can change that under Privacy."),
        runs.length
          ? runTable(runs, true)
          : h("p.empty", null, tr("Nothing yet.")),
      ),
    ],
  };
}

/** The user can still say yes here, after a question that nobody answered. */
const reachedText = () =>
  [
    tr("The limit is reached. Raise it to go on."),
    info.settings.models?.speech &&
      tr("Without your yes, Isaac reads your voice on this computer."),
  ]
    .filter(Boolean)
    .join(" ");

function meter(used, limit) {
  const part = Math.min(100, Math.round((used / limit) * 100));
  const node = h(
    ".prog",
    {
      role: "meter",
      "aria-valuemin": "0",
      "aria-valuemax": "100",
      "aria-valuenow": String(part),
      "aria-label": tr("{part}% of {limit}", { part, limit: money(limit) }),
    },
    h("i", { style: `width:${part}%` }),
  );
  return h(
    "div",
    null,
    node,
    h("p.note", null, tr("{part}% of {limit}", { part, limit: money(limit) })),
  );
}

/** The history: when, how long, how it ended, what it cost (MEM-9). */
function runTable(runs, withPlaybook) {
  const head = [
    tr("When"),
    ...(withPlaybook ? [tr("Playbook")] : []),
    tr("Took"),
    tr("Result"),
    tr("Cost"),
  ];
  return h(
    ".scroll",
    { tabindex: "0", role: "region", "aria-label": tr("Last runs") },
    h(
      "table",
      null,
      h(
        "thead",
        null,
        h("tr", null, ...head.map((t) => h("th", { scope: "col" }, t))),
      ),
      h(
        "tbody",
        null,
        ...runs.map((r) =>
          h(
            "tr",
            null,
            h(
              "td",
              null,
              dateText(r.at),
              r.request && h("small", { dir: "auto" }, r.request),
            ),
            withPlaybook && h("td", { dir: "auto" }, r.playbook),
            h("td", null, lengthText(r.seconds)),
            h("td." + r.result, null, ends[r.result]()),
            h("td", null, costText(r)),
          ),
        ),
      ),
    ),
  );
}
