# Other people’s work inside Isaac

Isaac is based on **Opensky** by Saad Kamal and contributors, MIT. Its copyright line is in [LICENSE](LICENSE).

| Part                                                                         | What Isaac uses it for                            | License                                                                          |
| ---------------------------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Electron](https://github.com/electron/electron)                             | Windows, tray, screen pictures                    | MIT. The app includes `LICENSES.chromium.html` for Chromium and everything in it |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp)                       | Turning speech into text                          | MIT. Its license is packed next to the program                                   |
| [Whisper base model](https://github.com/openai/whisper) by OpenAI            | Turning speech into text                          | MIT                                                                              |
| [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) 0.6.0     | Turning speech into text with Nemotron, on the Mac | MIT. Its licenses are packed next to it                                          |
| [Nemotron 3.5 ASR](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) by NVIDIA | Turning speech into text. Not packed: loaded only if the user picks it | OpenMDW-1.1 |
| [Koffi](https://koffi.dev)                                                   | Calling system functions                          | MIT                                                                              |
| [tesseract-wasm](https://github.com/robertknight/tesseract-wasm)             | Reading labels in screen pictures                 | BSD-2-Clause                                                                     |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) and its English data | Reading labels in screen pictures                 | Apache-2.0                                                                       |
| [Leptonica](http://www.leptonica.org)                                        | Part of Tesseract                                 | BSD-2-Clause                                                                     |
| [Kelpie](https://github.com/HenriGrimm/Kelpie)                               | Parts of the Mac library in `native/mac`, changed | Apache-2.0. `native/mac/NOTICE` lists the files                                  |
| [Monocypher](https://monocypher.org) 4.0.3                                   | Encrypting the logins file                        | BSD-2-Clause or CC0-1.0. `native/logins/LICENSE-monocypher.md` is its text       |
