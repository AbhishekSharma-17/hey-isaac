// Nemotron in a process of its own: a fault in the engine must not take Isaac
// down. nemotron.js starts it with the model's file and sends it the sound.
const path = require("node:path");

const [file] = process.argv.slice(2);
const packed = `${path.sep}app.asar${path.sep}`;

/** The Mac can’t load a library from inside the app's archive. */
function useUnpacked() {
  const name = `@transcribe-cpp/${process.platform}-${process.arch}-metal`;
  const folder = path.dirname(require.resolve(name + "/package.json"));
  if (folder.includes(packed))
    process.env.TRANSCRIBE_LIBRARY = path.join(
      folder.replace(packed, `${path.sep}app.asar.unpacked${path.sep}`),
      "libtranscribe.dylib",
    );
}

async function load() {
  useUnpacked();
  const { TranscribeModel } = await import("transcribe-cpp");
  return TranscribeModel.load(file);
}
const loaded = load();
loaded.catch(() => {}); // the first message gets the error

process.parentPort.on("message", async ({ data: { id, sound, language } }) => {
  try {
    const model = await loaded;
    const { text } = sound
      ? await model.transcribe(sound, { language })
      : { text: "" };
    process.parentPort.postMessage({ id, text });
  } catch (error) {
    process.parentPort.postMessage({ id, error: String(error?.message) });
  }
});
