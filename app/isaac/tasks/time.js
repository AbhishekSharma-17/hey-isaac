// Nothing in Isaac may wait forever for a part that went silent.
const timer = (ms, then) => {
  const t = setTimeout(then, ms);
  t.unref?.();
  return t;
};

/**
 * The promise, or an error with the code "timeout" after `ms`. While
 * isExcused() the time begins again.
 */
function bounded(promise, ms, isExcused = () => false) {
  let t;
  const late = new Promise((_, reject) => {
    const over = () => {
      if (isExcused()) return void (t = timer(ms, over));
      reject(Object.assign(Error("It took too long."), { code: "timeout" }));
    };
    if (ms !== Infinity) t = timer(ms, over);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(t));
}

/** Runs something whose failure must not stop the rest. */
async function quietly(what) {
  try {
    return await what();
  } catch {
    return undefined;
  }
}

module.exports = { bounded, quietly, timer };
