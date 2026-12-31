// Who may use the screen. One task at a time, in the order they asked.
function createLock() {
  let holder = null;
  const line = [];
  const next = () => {
    if (holder || !line.length) return;
    const { id, give } = line.shift();
    const mine = { id };
    holder = mine;
    give(() => {
      if (holder !== mine) return; // given back already
      holder = null;
      next();
    });
  };
  return {
    /** Answers with the function that gives it back. */
    take: (id) =>
      new Promise((give) => {
        line.push({ id, give });
        next();
      }),
    holder: () => holder?.id ?? null,
  };
}

module.exports = { createLock };
