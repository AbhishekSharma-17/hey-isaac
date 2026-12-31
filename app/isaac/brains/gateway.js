const ChatCompletions = require("./chat-completions");
const { complete } = require("./complete");
const { ready, transcribe } = require("../ear/local-services");
const { normalizeBaseUrl, chatCompletionsPath } = require("./gateway-url");

// Speech becomes text on this computer. A service only ever gets the words.
class WhisperGateway extends ChatCompletions {
  static rate = 16000;

  constructor(...args) {
    super(...args);
    this.speech.useLocalTranscription(
      (audio, signal) =>
        transcribe(audio, this.request, signal, this.language, this.tr),
      this.partial && ((text) => this.partial(text)),
      (text) => complete(text, this.shortcuts, this.language),
    );
  }
  voiceReady() {
    return ready("whisper", this.request);
  }
}

class CustomGateway extends WhisperGateway {
  static label = "Custom gateway";

  constructor(key, options, request) {
    super(key, options, request);
    const root = normalizeBaseUrl(options.baseUrl);
    this.endpoint = root + chatCompletionsPath(root);
  }
}

module.exports = { CustomGateway, WhisperGateway };
