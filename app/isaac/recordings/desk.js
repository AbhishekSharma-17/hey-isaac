// What the pages of Settings may ask for about recordings (personal/desk.js).

/** isShut(): the key store is locked, so saved recordings can't be read. */
function recordingDesk({ recordings, isShut, must }) {
  return {
    recordings: async () => ({
      ...recordings.state(),
      isShut: isShut(),
      list: recordings.list(),
    }),
    startRecording: (playbookId) => recordings.start(playbookId),
    editRecording: (id) => recordings.edit(id),
    dropRecording: () => recordings.drop(),
    recordingWriter: () => recordings.writer(),
    wordRecording: () => recordings.suggest(),
    saveRecording: async (edits) => must(await recordings.save(edits)),
    runRecording: async (id) => must(await recordings.run(id)),
    removeRecording: async (id, lossId) =>
      must(await recordings.remove(id, lossId)),
  };
}

module.exports = { recordingDesk };
