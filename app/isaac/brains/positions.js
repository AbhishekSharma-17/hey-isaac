// Every model family writes positions its own way. Here they become pixels of
// the picture that was sent, so that no other part ever sees the difference.

// Claude shrinks a large picture without saying so and then counts in the
// smaller one. The rule is from its documentation, "How Claude resizes images".
const even = (v) => (v % 1 === 0.5 ? 2 * Math.round(v / 2) : Math.round(v));
function shrunk(width, height, edge, most) {
  const fits = (w, h) => {
    const [across, down] = [Math.ceil(w / 28), Math.ceil(h / 28)];
    return across * 28 <= edge && down * 28 <= edge && across * down <= most;
  };
  if (fits(width, height)) return [width, height];
  if (height > width) return shrunk(height, width, edge, most).reverse();
  const other = (w) => Math.max(even((w * height) / width), 1);
  let [low, high] = [1, width];
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (fits(middle, other(middle))) low = middle;
    else high = middle;
  }
  return [low, other(low)];
}

/** The size in which a model sees a picture. */
function seen({ shrinks }, model, { width, height }) {
  if (!shrinks) return [width, height];
  const old =
    /claude-(?:3|(?:haiku|sonnet|opus)-4(?:[-.][0-6](?!\d)|-\d{8}|$))/;
  return old.test(model)
    ? shrunk(width, height, 1568, 1568)
    : shrunk(width, height, 2576, 4784);
}

/** (x, y) in the model's units -> { x, y } in pixels of the picture, or null if that is outside. */
function converter(profile, model, view) {
  const [w, h] = {
    pixels: () => seen(profile, model, view),
    thousand: () => [1000, 1000],
    unit: () => [1, 1],
  }[profile.positions]();
  return (a, b) => {
    const [x, y] = profile.swapped ? [b, a] : [a, b];
    if (x < 0 || y < 0 || x > w || y > h) return null;
    return { x: (x * view.width) / w, y: (y * view.height) / h };
  };
}

/** What the model is told about positions. */
function explain(profile, model, view) {
  if (!view || profile.positions === "none")
    return "Never use x and y. Use ref or words.";
  if (profile.positions === "thousand")
    return "x and y run from 0 to 1000 across and down the picture.";
  if (profile.positions === "unit")
    return "x and y run from 0 to 1 across and down the picture.";
  const [w, h] = seen(profile, model, view);
  return `x and y are pixels in the picture, from the top left. It is ${w} by ${h}.`;
}

module.exports = { converter, explain, seen };
