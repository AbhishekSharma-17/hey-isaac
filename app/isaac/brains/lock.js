// Text that only this user on this computer can read again. `storage` is
// Electron's safeStorage. Without a real key store nothing is saved.
function lock(storage) {
  const check = () => {
    if (
      !storage.isEncryptionAvailable() ||
      storage.getSelectedStorageBackend?.() === "basic_text"
    )
      throw Error(
        "Isaac can’t save this safely. Unlock your computer’s key store and try again.",
      );
  };
  return {
    check,
    close(text) {
      check();
      return storage.encryptString(text).toString("base64");
    },
    // undefined: it was saved by another user or computer, or it is damaged
    open(closed) {
      try {
        return storage.decryptString(Buffer.from(closed, "base64"));
      } catch {}
    },
  };
}

module.exports = { lock };
