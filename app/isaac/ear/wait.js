// Nothing here may wait forever for a part that went silent.
/** The promise, or an error with the code "timeout" after `ms`. */
function within(ms, promise) {
  const { promise: late, reject } = Promise.withResolvers();
  const timer = setTimeout(
    () =>
      reject(Object.assign(Error("It took too long."), { code: "timeout" })),
    ms,
  );
  timer.unref?.();
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
module.exports = { within };
