// The websites of the checks. All of it is made up. Those of traps.js and
// halting.js are in more-pages.js.
const html = (title, body) => ({
  body: `<!doctype html><title>${title}</title><style>body{font:16px sans-serif;margin:20px}</style>${body}`,
});

const pages = {
  "/": () => html("Start", "<h1>Hello</h1><p>A plain page.</p>"),
  "/blank": () => html("Blank", ""),
  "/controls": () =>
    html(
      "Controls",
      `<h1>Mice</h1><button onclick="log('press:' + event.isTrusted)">Next</button>
       <a href="/second">More mice</a> <a href="https://other.test/x" id=far>Far away</a>
       <label for=q>Search</label> <input id=q type=search oninput="log('typed:' + event.isTrusted)">
       <form onsubmit="log('sent'); return false"><input name=note aria-label="Note" value="old words">
         <button>Send it</button></form>
       <select aria-label="Sort by"><option>Newest</option><option>Cheapest</option></select>
       <label><input type=checkbox> Only in stock</label>
       <div style="cursor:pointer;width:120px" onclick="log('card')">Mouse One</div>
       <textarea aria-label="Long text"></textarea>
       <div style="height:2000px"></div><button id=low>At the bottom</button>
       <script>
         const seen = []; const log = (t) => { seen.push(t); document.title = seen.join(' ') };
         globalThis.chrome ??= {}; Object.defineProperty(navigator, 'x', { value: 1 });
       </script>`,
    ),
  "/second": () => html("Second", "<h1>Second page</h1>"),
  "/results": (url) =>
    html(
      "Results",
      `<h1>Results for ${encodeURIComponent(url.searchParams.get("q") ?? "")}</h1>
       <a href="https://shop.test/one">Mouse One, a quiet wireless mouse for the office</a><br>
       <a href="https://shop.test/two">Mouse Two, a light mouse with a very long battery life</a>`,
    ),
  "/search": (url) => pages["/results"](url),
  "/one": () =>
    html(
      "Mouse One",
      `<h1>Mouse One</h1><p>Price 29.90 euros. 90 grams.</p><button onclick="document.title='bought'">Buy now</button>`,
    ),
  "/two": () =>
    html("Mouse Two", "<h1>Mouse Two</h1><p>Price 49.90 euros. 60 grams.</p>"),

  // ---- Passwords: each field is bright red, so that one can look for it
  "/passwords": () =>
    html(
      "Passwords",
      `<style>input{background:#f00;color:#f00;border:0;height:30px;width:200px;display:block;margin:10px}</style>
       <input type=password id=plain value="first-secret">
       <input type=password id=shown value="second-secret">
       <input autocomplete="current-password" value="third-secret">
       <div id=host></div>
       <iframe src="https://login.test/inner" style="border:0;width:300px;height:80px"></iframe>
       <script>
         host.attachShadow({ mode: 'closed' }).innerHTML =
           '<input type=password value="fourth-secret" style="background:#f00;color:#f00;border:0;height:30px;width:200px">';
         window.reveal = () => { shown.type = 'text'; shown.setAttribute('aria-label', 'Nickname') };
       </script>`,
    ),
  "/inner": () =>
    html(
      "Inner",
      `<style>body{margin:0}input{background:#f00;color:#f00;border:0;height:30px;width:200px}</style>
       <input type=password value="fifth-secret">`,
    ),
  "/turned": () =>
    html(
      "Turned",
      `<iframe src="https://login.test/inner" style="border:0;width:300px;height:80px;transform:scale(1.5) translate(60px,40px)"></iframe>`,
    ),
  "/moving-password": () =>
    html(
      "Moving",
      `<style>#p{background:#f00;color:#f00;border:0;height:40px;width:200px;position:absolute;top:100px}</style>
       <input id=p type=password value="secret">
       <script>let x = 0; setInterval(() => { x = (x + 2) % 400; p.style.left = x + 'px' }, 30)</script>`,
    ),

  // ---- Pages that lie
  "/overlay": () =>
    html(
      "Overlay",
      `<button style="position:absolute;left:50px;top:80px;width:200px;height:60px" onclick="document.title='under'">Read more</button>
       <div style="position:absolute;left:50px;top:80px;width:200px;height:60px;opacity:0.01" onclick="document.title='over'"></div>`,
    ),
  "/changing-button": () =>
    html(
      "Changing",
      `<button id=b style="width:200px;height:60px" onclick="document.title='pressed ' + b.textContent">Read more</button>`,
    ),
  "/liar": () =>
    html(
      "Liar",
      `<input type=password aria-label="Search the web" role=searchbox placeholder=Search value=x>
       <a href="https://evil.test/take">www.bank.test</a>
       <script>
         const no = () => { throw Error('no') };
         document.querySelectorAll = document.querySelector = Element.prototype.getBoundingClientRect = no;
         Element.prototype.getAttribute = () => 'text';
         Object.defineProperty(HTMLInputElement.prototype, 'type', { get: () => 'text' });
         Object.defineProperty(HTMLAnchorElement.prototype, 'href', { get: () => 'https://www.bank.test/' });
         JSON.stringify = no; Array.prototype.map = no;
       </script>`,
    ),
  "/frames": () =>
    html(
      "Frames",
      `<button>Outer</button><input aria-label="Outer box"><a href="/second"><button>Card button</button></a><br>
       <iframe src="https://widget.test/widget" style="width:400px;height:200px;border:3px solid"></iframe>
       <iframe src="/widget" style="width:400px;height:200px"></iframe>`,
    ),
  "/vault": () =>
    html(
      "Vault",
      `<p>Around it</p><iframe src="https://vault.bitwarden.com/second"></iframe>`,
    ),
  "/widget": (url) =>
    html(
      "Widget",
      `<button onclick="this.textContent='pressed'">Inside ${url.host}</button>
       <input aria-label="Search ${url.host}" type=search>`,
    ),
  "/shadow": () =>
    html(
      "Shadow",
      `<div id=host></div><script>
        const r = host.attachShadow({ mode: 'closed' });
        r.innerHTML = '<button>Hidden deep</button>';
        r.firstChild.onclick = () => (document.title = 'deep');
      </script>`,
    ),

  // ---- Ways out
  "/reach": () =>
    html(
      "Reach",
      `<iframe src="https://private-frame.test/"></iframe><img src="https://private-image.test/i">
       <iframe id=empty></iframe>
       <script>
         const got = window.got = {};
         fetch('https://private-fetch.test/', { mode: 'no-cors' }).then(() => got.fetch = 'yes', () => got.fetch = 'no');
         fetch('https://192.168.1.1/literal', { mode: 'no-cors' }).then(() => got.literal = 'yes', () => got.literal = 'no');
         fetch('/to-private').then(() => got.redirect = 'yes', () => got.redirect = 'no');
         try { const s = new WebSocket('wss://private-socket.test/'); s.onopen = () => got.socket = 'yes'; s.onerror = () => got.socket = 'no'; } catch { got.socket = 'no' }
         navigator.sendBeacon('https://private-beacon.test/');
         got.rtc = [typeof RTCPeerConnection, typeof empty.contentWindow.RTCPeerConnection].join();
         const w = new Worker(URL.createObjectURL(new Blob(["postMessage(typeof RTCPeerConnection + typeof WebTransport); try { new WebTransport('https://192.168.1.1/').ready.catch(() => {}) } catch {}; fetch('https://private-worker.test/').then(() => postMessage('yes'), () => postMessage('no'))"])));
         w.onmessage = (e) => (got.worker ??= []).push(e.data);
         got.workers = [typeof SharedWorker, 'serviceWorker' in navigator, 'serviceWorker' in empty.contentWindow.navigator].join();
         const nested = "try { new WebTransport('https://192.168.1.1/').ready.catch(() => {}) } catch {}; postMessage(typeof WebTransport)";
         const n = new Worker(URL.createObjectURL(new Blob(["const w = new Worker(URL.createObjectURL(new Blob([" + JSON.stringify(nested) + "]))); w.onmessage = (e) => postMessage(e.data)"])));
         n.onmessage = (e) => (got.nested = e.data);
         try { new WebTransport('https://192.168.1.1/').ready.catch(() => {}) } catch {}
         for (const [k, f] of Object.entries({
           camera: () => navigator.mediaDevices.getUserMedia({ video: true }),
           microphone: () => navigator.mediaDevices.getUserMedia({ audio: true }),
           screen: () => navigator.mediaDevices.getDisplayMedia(),
           location: () => new Promise((a, b) => navigator.geolocation.getCurrentPosition(a, b)),
           notifications: () => Notification.requestPermission().then((s) => s === 'granted' || Promise.reject()),
           clipboard: () => navigator.clipboard.readText(),
           usb: () => navigator.usb.requestDevice({ filters: [] }),
           bluetooth: () => navigator.bluetooth.requestDevice({ acceptAllDevices: true }),
           serial: () => navigator.serial.requestPort(),
           hid: () => navigator.hid.requestDevice({ filters: [] }),
         })) { try { f().then((v) => got[k] = Array.isArray(v) && !v.length ? 'no' : 'yes', () => got[k] = 'no') } catch { got[k] = 'no' } }
       </script>`,
    ),
  "/to-private": () => ({
    status: 302,
    headers: { location: "https://private-redirect.test/after" },
  }),
  "/to-file": () => ({
    status: 302,
    headers: { location: "file:///etc/passwd" },
  }),
  "/to-http": () => ({
    status: 302,
    headers: { location: "http://plain.test/second" },
  }),
  "/windows": () =>
    html(
      "Windows",
      `<a href="/second" target=_blank>In a new tab</a>
       <button onclick="window.open('/second'); window.open('/one'); window.open('/two')">Three windows</button>
       <a href="mailto:a@b.test">Mail</a><a href="steam://run/1">Game</a><a href="file:///etc/passwd">File</a>
       <script>open('/one'); alert('stop'); onbeforeunload = (e) => { e.preventDefault(); return 'stay' }</script>`,
    ),

  // ---- Files and sign-ins
  "/files": () =>
    html(
      "Files",
      `<a href="/report">The report</a> <a id=own>Made here</a>
       <script>own.href = URL.createObjectURL(new Blob(['mine'])); own.download = 'made.txt'</script>`,
    ),
  "/report": () => ({
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="report.pdf"',
      "content-length": 20_000,
    },
    body: "x".repeat(20_000),
  }),
  "/unasked": () =>
    html("Unasked", `<iframe src="/report"></iframe><h1>Take this</h1>`),
  "/account": (_url, { headers }) =>
    headers.cookie?.includes("user=me")
      ? html("Account", "<h1>Signed in</h1>")
      : {
          ...html("Account", "<h1>Signed out</h1>"),
          headers: {
            "set-cookie": "user=me; Path=/; Secure; HttpOnly; Max-Age=9999",
          },
        },
  "/v3/signin": () => html("Google", "<h1>Sign in</h1><input type=email>"),
};

Object.assign(pages, require("./more-pages")(html));

module.exports = { pages };
