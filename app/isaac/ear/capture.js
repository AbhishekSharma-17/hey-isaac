// Runs in a window that nobody sees and that exists only while the microphone is
// on. It passes the sound on and keeps none of it. See microphone.js.
async function listen({ block, ended }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const [track] = stream.getAudioTracks();
  if (!track || track.readyState === "ended") throw Error("No microphone");
  track.onended = () => ended("unplugged");
  // It plays nothing, so it needs no loudspeaker.
  const context = new AudioContext({
    sampleRate: 16000,
    sinkId: { type: "none" },
  });
  await context.audioWorklet.addModule("audio.js");
  const blocks = new AudioWorkletNode(context, "pcm");
  blocks.onprocessorerror = () => ended("failed");
  blocks.port.onmessage = ({ data }) => block(data);
  context.createMediaStreamSource(stream).connect(blocks);
  blocks.connect(context.destination);
  await context.resume();
}
listen(window.ear).catch((error) => {
  const denied = error.name === "NotAllowedError";
  window.ear.ended(denied ? "no_permission" : "failed");
});
