// The I of the logo, in the seven looks. The I is Isaac and the bars are you.
// The shape carries the meaning, colour only helps. See glyph.css.
const GLYPH = {
  bars: '<rect class="left" x="246" y="387" width="80" height="250" rx="40"/><rect class="right" x="698" y="347" width="80" height="330" rx="40"/>',
  letter:
    '<path d="M392 232H442Q512 232 512 302V722Q512 792 442 792H392M632 232H582Q512 232 512 302M512 722Q512 792 582 792H632"/>',
  dots: '<circle cx="262" cy="512" r="46"/><circle cx="762" cy="512" r="46"/>',
  arrow: '<path d="M722 402 832 512 722 622"/>',
  pause:
    '<rect x="352" y="292" width="110" height="440" rx="55"/><rect x="562" y="292" width="110" height="440" rx="55"/>',
  dot: '<circle cx="800" cy="512" r="74"/>',
  bang: '<path d="M512 252V562"/><circle cx="512" cy="752" r="70"/>',
};

function glyph() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "132 132 760 760");
  svg.setAttribute("class", "glyph");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML =
    '<defs><linearGradient id="i-ink" gradientUnits="userSpaceOnUse" x1="512" y1="230" x2="512" y2="794"><stop class="top" offset="0"/><stop class="mid" offset=".5"/><stop class="low" offset="1"/></linearGradient></defs>' +
    Object.entries(GLYPH)
      .map(([name, body]) => `<g class="g-${name}">${body}</g>`)
      .join("");
  return svg;
}
