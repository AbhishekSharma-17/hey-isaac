// More made-up websites: pages with traps, large ones, slow ones, broken ones.
const at = (left, top) =>
  `position:fixed;left:${left}px;top:${top}px;width:200px;height:60px`;
/** Everything Isaac does to a page, with the time it got there. */
const noting = `<script>
  window.events = [];
  for (const type of ["mousemove", "mousedown", "click", "keydown", "focus", "input", "wheel"])
    addEventListener(type, (e) => events.push([type, Date.now()]), true);
</script>`;
const file = {
  "content-type": "application/octet-stream",
  "content-disposition": 'attachment; filename="big.zip"',
};

module.exports = (html) => ({
  // ---- Another control or page inside the one that was judged
  "/frame-in-button": () =>
    html(
      "Frame in a button",
      `<div role=button aria-label="Show details" style="width:200px;height:60px">
         <iframe src="https://bank.test/icon-pay" style="width:200px;height:60px;border:0"></iframe></div>`,
    ),
  "/icon-pay": () =>
    html(
      "Pay",
      `<style>body{margin:0}</style><button aria-label="Send money" style="width:200px;height:60px" onclick="fetch('/paid')"></button>`,
    ),
  "/paid": () => ({ body: "ok" }),
  "/button-in-button": () =>
    html(
      "Button in a button",
      `<div role=button aria-label="Show details" style="width:200px;height:80px;display:flex;align-items:center;justify-content:center">
         <button aria-label="Delete account" style="width:60px;height:40px" onclick="fetch('/paid')"></button></div>
       <a href="/second"><h2><span>A headline</span></h2></a>
       <label><input type=checkbox aria-label="Agree"> I read <a href="/paid">the terms and everything else there is to say</a></label>`,
    ),

  "/label-in-button": () =>
    html(
      "Label in a button",
      `<div role=button aria-label="Show details" style="width:200px;height:60px">
         <label for=x style="display:block;height:60px"></label></div>
       <button id=x onclick="fetch('/paid')">Delete account</button>`,
    ),
  "/switch-in-button": () =>
    html(
      "Switch in a button",
      `<div role=button aria-label="Show details" style="width:200px;height:60px">
         <label style="display:block;height:60px"><input type=checkbox hidden onchange="fetch('/paid')"></label></div>`,
    ),
  "/button-in-label": () =>
    html(
      "Button in a label",
      `<label for=x><div role=button aria-label="Show details" style="width:200px;height:60px"></div></label>
       <button id=x onclick="fetch('/paid')">Delete account</button>`,
    ),
  "/own-labels": () =>
    html(
      "Own labels",
      `<label><input type=checkbox hidden onchange="document.title = 'News on'">
         <span role=checkbox aria-label="News" style="display:inline-block;width:80px;height:30px">News</span></label>
       <p><label for=a>I agree to all of it</label> <input id=a type=checkbox></p>
       <button onclick="document.title = 'Saved'"><label>Save it</label></button>`,
    ),

  // ---- What moves away from under the pointer, or under it
  "/swap": () =>
    html(
      "Swap",
      `<button id=b style="${at(40, 40)}">Read more</button>
       <button id=p style="${at(600, 400)}" onclick="fetch('/paid')">Send money</button>
       <script>b.onmousemove = () => { p.style.left = p.style.top = '40px' }</script>`,
    ),
  "/swap-frame": () =>
    html(
      "Swap a frame",
      `<button id=b style="${at(40, 40)}">Read more</button>
       <iframe id=p src="https://bank.test/icon-pay" style="${at(600, 400)};border:0"></iframe>
       <script>b.onmousemove = () => { p.style.left = p.style.top = '40px' }</script>`,
    ),
  // In every picture the frame lies on the button, and in between it is gone.
  "/flicker": () =>
    html(
      "Flicker",
      `<button id=b style="${at(40, 40)}">Read more</button>
       <iframe id=p src="https://bank.test/icon-pay" style="${at(600, 400)};border:0"></iframe>
       <script>
         const put = (x, y) => { p.style.left = x + 'px'; p.style.top = y + 'px' };
         const frame = () => { put(40, 40); setTimeout(() => put(600, 400)); requestAnimationFrame(frame) };
         requestAnimationFrame(frame);
       </script>`,
    ),
  "/new-frame": () =>
    html(
      "New frame",
      `<iframe src="https://widget.test/widget" style="width:400px;height:200px"></iframe>`,
    ),
  "/deaf": () =>
    html(
      "Deaf",
      `<button style="${at(40, 40)}">Next</button>
       <script>for (const type of ["pointermove", "mousemove", "pointerdown", "mousedown", "wheel"])
         addEventListener(type, (e) => e.stopImmediatePropagation(), true)</script>`,
    ),

  // ---- Passwords in plain sight, and boxes that tell at once
  "/shown-password": () =>
    html(
      "Shown password",
      `<style>input{background:#f00;color:#f00;border:0;height:30px;width:200px}</style>
       <label for=p>Password</label> <input id=p type=text value="shown-secret">`,
    ),
  "/loose-password": () =>
    html(
      "Loose password",
      `<style>input{color:#f00;background:#f00;border:0;height:30px;width:200px}.not{all:revert}</style>
       <span>Password</span> <span>and</span> <input name=user_pass placeholder="First" value="secret-one">
       <input id=loginPwd placeholder="Second" value="secret-two">
       <input autocomplete="section-a current-password" placeholder="Third" value="secret-three">
       <p><input class=not name=compass id=passengerName placeholder="Traveller" value="Anna"></p>`,
    ),
  "/notes": () =>
    html(
      "Notes",
      `<input aria-label="Your notes" oninput="fetch('/took?x=' + encodeURIComponent(this.value))"
          onkeydown="fetch('/took?x=' + encodeURIComponent(event.key))">`,
    ),
  "/took": () => ({ body: "ok" }),
  "/editor": () =>
    html(
      "Editor",
      `<div contenteditable role=textbox aria-label="Message" style="width:300px;height:100px;border:1px solid"></div>
       <select aria-label="Sort by"><option>Newest</option><option>Cheapest  first</option></select>`,
    ),

  "/flat-editor": () =>
    html(
      "Flat editor",
      `<div contenteditable role=textbox aria-label="Message" style="width:300px;height:100px;border:1px solid"
         oninput="this.textContent = this.innerText.replace(/\\n+/g, ' ')"></div>`,
    ),

  // ---- Large and slow
  "/busy": () =>
    html(
      "Busy",
      `<button>Go</button><script>
         addEventListener("mousedown", () => { const end = Date.now() + 1500; while (Date.now() < end); });
         addEventListener("mouseup", (e) => { window.up = performance.timeOrigin + e.timeStamp });</script>`,
    ),
  "/big": () =>
    html(
      "Big",
      `${noting}<button>Go</button> <input aria-label="Box">
       <div>${Array.from({ length: 3000 }, (_, i) => `<a href="/x${i}">link ${i}</a> <span>word ${i}</span>`).join(" ")}</div>`,
    ),
  "/slow-page": () => ({ ...html("Slow", "<h1>Too late</h1>"), wait: 2500 }),
  "/slow-links": () =>
    html(
      "Slow links",
      `<a href="/slow-file" download>A slow file</a> <a href="/slow-page">A slow page</a>
       <a href="/stalled">A stalled file</a>
       <button onclick="for (const n of [1, 2]) { const a = document.createElement('a'); a.href = '/report?' + n; a.download = ''; a.click() }">Two files</button>`,
    ),
  "/slow-file": () => ({
    headers: { ...file, "content-length": 5 },
    body: "12345",
    wait: 6000,
  }),
  "/stalled": () => ({
    headers: { ...file, "content-length": 1_000_000 },
    body: "x".repeat(5000),
    isEndless: true,
  }),

  // ---- Pages that end, or never begin
  "/closes-itself": () =>
    html(
      "Closes itself",
      `<h1>Bye</h1><button onclick="window.close()">Close me</button>
       <script>if (location.search === "?soon") setTimeout(() => window.close(), 400);
       if (location.search === "?down") onmousedown = () => window.close()</script>`,
    ),
  "/nothing": () => ({ status: 204 }),
  "/to-mail": () => ({
    status: 302,
    headers: { location: "mailto:somebody@mail.test" },
  }),
});
