// A made-up mail program, as the screen that Isaac's windows lie on.
const names = [
  "Priya Shah",
  "Marta Ruiz",
  "Halden Print",
  "Oak & Pine",
  "Tom Becker",
  "Lena Vogt",
  "City Library",
  "Jonas Hall",
];
const looks = {
  light: ["#ffffff", "#f3f3f5", "#1b1b1f", "#6b6b73", "#e2e2e6", "#2f6fde"],
  dark: ["#1b1c1f", "#141517", "#ececf0", "#96969f", "#303138", "#5b93f5"],
};
module.exports = (mode) => {
  const [page, side, ink, soft, line, blue] = looks[mode];
  const mails = names
    .map(
      (n, i) =>
        `<div class="m${i === 1 ? " on" : ""}"${i === 1 ? ' data-at="marta"' : ""}><b>${n}</b><span>${["June report", "Lisbon trip", "Invoice 2071", "Invoice 318", "Lunch on Thursday", "Photos", "Books due", "Garden"][i]}</span><p>Here is what we talked about last week, with</p></div>`,
    )
    .join("");
  const bars = [40, 62, 55, 80, 71, 118, 96]
    .map(
      (h) =>
        `<i${h === 118 ? ' data-at="peak"' : ""} style="height:${h}px"></i>`,
    )
    .join("");
  return `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0}body{background:${page};color:${ink};font:14px "SF Pro Display",system-ui,sans-serif;height:900px;overflow:hidden;width:1440px}aside{background:${side};border-right:1px solid ${line};height:900px;left:0;padding:64px 24px;position:absolute;width:210px}aside a{display:block;padding:8px 0;color:${soft}}aside a:first-child{background:${blue};border-radius:8px;color:#fff;padding:8px 14px;width:128px;margin-bottom:20px}.l{border-right:1px solid ${line};left:210px;position:absolute;top:60px;width:380px;height:840px}.m{border-bottom:1px solid ${line};height:80px;padding:12px 20px}.m span{display:block}.m p{color:${soft}}.on{background:${blue}22}article{left:612px;position:absolute;top:110px;width:780px;line-height:1.5}h1{font-size:24px;margin-bottom:14px}article p{margin-bottom:16px}table{border-collapse:collapse;margin:26px 0 24px;width:520px}td{border-bottom:1px solid ${line};padding:7px 6px}.c{align-items:end;display:flex;gap:14px;height:130px;margin-top:40px}.c i{background:${blue};border-radius:4px 4px 0 0;width:34px}.t{left:900px;position:absolute;top:70px;width:64px;height:30px;border-radius:7px;background:${blue};color:#fff;text-align:center;line-height:30px}</style><aside><a data-at="new">New message</a><a>Inbox</a><a data-at="drafts">Drafts</a><a>Sent</a><a>Archive</a></aside><div class="l">${mails}</div><div class="t" data-at="send">Send</div><article><h1>June report</h1><p>Hello,<br>the numbers for June are below. <span data-at="note">Travel is higher than planned because of the trip to Lisbon.</span></p><table data-at="table"><tr><td>Revenue<td>48,200<tr><td>Travel<td>3,640<tr><td>Halden Print<td>open<tr><td><b data-at="open">Oak & Pine</b><td>open</table><p>Please tell me until Friday if something is missing. <span data-at="total">The total on page 4 is 48,020.</span> Figures are provisional until the audit is complete.</p><div class="c">${bars}</div></article>`;
};
