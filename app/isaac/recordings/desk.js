// What the pages of Settings may ask for about recordings (personal/desk.js).

/**
 * isShut(): the key store is locked, so saved recordings can't be read.
 * lastRuns() -> { recording id: when it ran last }, as far as the history knows it.
 */
function recordingDesk({ recordings, isShut, lastRuns, must }) {
  return {
    recordings: async () => ({
      ...recordings.state(),
      isShut: isShut(),
      list: recordings.list(),
      lastRuns: lastRuns(),
    }),
    startRecording: (playbookId) => recordings.start(playbookId),
    editRecording: (id) => recordings.edit(id),
    dropRecording: () => recordings.drop(),
    recordingWriter: () => recordings.writer(),
    wordRecording: () => recordings.suggest(),
    saveRecording: async (edits) => must(await recordings.save(edits)),
    runRecording: async (id) => must(await recordings.run(id)),
    moveRecording: async (id, playbookId) =>
      must(await recordings.move(id, playbookId)),
    removeRecording: async (id, lossId) =>
      must(await recordings.remove(id, lossId)),
  };
}

module.exports = { recordingDesk };
