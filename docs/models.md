# Which models to use

Isaac works with any AI you connect. This page says what we recommend, and why. As of 31 December 2026.

## The short answer

| For            | Where               | Choose                                                                    |
| -------------- | ------------------- | ------------------------------------------------------------------------- |
| Quick steps    | Settings → AI, Fast | **GPT-6.1 Terra**, thinking **Quick**                                     |
| Big jobs       | Settings → AI, Deep | **GPT-6.1 Terra**, thinking **Normal**                                    |
| Your voice     | Settings → Voice    | **MAI Transcribe 2.5** through OpenRouter, or Nemotron to stay on the Mac |
| Decision model | Settings → AI       | **Off**                                                                   |

With a ChatGPT plan, the first two rows and the last one are already set. You only choose the speech model.

## Pick your setup

| You have                      | Fast                           | Deep                           | Good to know                                                                            |
| ----------------------------- | ------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------- |
| **A ChatGPT plan** (our pick) | `gpt-6.1-terra`, Quick         | `gpt-6.1-terra`, Normal        | No money per request, it uses your plan’s limits. The only one with the faster lane     |
| **An OpenRouter key**         | `openai/gpt-6.1-terra`, Quick  | `openai/gpt-6.1-terra`, Normal | One key for thinking and for speech. Choose Terra yourself, Automatic takes Claude here |
| **An Anthropic key**          | `claude-haiku-5-5`, Quick      | `claude-sonnet-5-6`, Normal    | What Automatic takes. Don’t use Haiku for big jobs                                      |
| **A Google key**              | `gemini-3.5-flash-lite`, Quick | `gemini-3.8-flash`, Normal     | What Automatic takes. We haven’t measured whole jobs with it                            |
| **Your own server**           | A model that sees pictures     | The same, or a larger one      | Nothing goes to an AI company. Speed and quality depend on your model                   |

**Fast** does the steps on your screen. **Deep** gets longer jobs and hard questions, and Isaac decides by itself which one a request needs. Both should be able to see pictures. The list in Settings says so for each model, and **Test** tries one.

## Why these

Nine jobs on a pretend Mac with real models, such as closing tabs, writing a list, signing in, and finding a file in a chat to send it on. The end result was checked each time.

| Fast and Deep                              | Right  | One thought | Cost per job |
| ------------------------------------------ | ------ | ----------- | ------------ |
| Terra and Terra, ChatGPT plan, faster lane | 9 of 9 | 2.3 s       | in the plan  |
| Terra and Terra, OpenRouter                | 9 of 9 | 2.9 s       | about 1.5 ct |
| Haiku and Sonnet, with a decision model    | 9 of 9 | 1.8 s       | about 4 ct   |
| Haiku for both                             | 7 of 9 | 1.4 s       | about 0.3 ct |

The time is the median. Each job ran only once per row, so read this as a direction. The first row still used a little thinking for quick steps. Without it, the time was the same in our tests.

## Speech

| Model                     | Runs        | Good for                                        | Price                                                                      |
| ------------------------- | ----------- | ----------------------------------------------- | -------------------------------------------------------------------------- |
| **MAI Transcribe 2.5**    | OpenRouter  | The best hearing we tried, also Hindi and mixed | [$0.10 per hour of sound](https://microsoft.ai/models/mai-transcribe-2-5/) |
| **Nemotron 3.5 ASR 0.6B** | On your Mac | Privacy, no internet, English and Hindi         | Free. 751 MB to download, 320 MB of memory, Apple silicon only             |
| **Whisper base**          | On your Mac | Already there. Short requests in English        | Free                                                                       |

### Live models: the text is there while you speak

These get the sound as you speak, so the text is ready sooner after your last word. They carry the mark **Live** in Settings, with their price. All of them run through your OpenRouter key.

| Model                         | Text after your last word | Price                                                                                                 | What we saw                                                        |
| ----------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Inworld STT-1.5 Realtime**  | About 0.6 s               | [$0.10 per hour of sound](https://openrouter.ai/inworld/inworld-stt-1.5-realtime)                     | Cheap and good. It misheard “WhatsApp”                             |
| **ElevenLabs Scribe v3 Live** | About 0.6 s               | [$0.22 per hour](https://openrouter.ai/elevenlabs/scribe-v3-live) while connected, silence counts too | A little better in mixed Hindi and English. It misheard “WhatsApp” |
| MAI Transcribe 2.5, not live  | About 1.8 s               | $0.10 per hour of sound                                                                               | The fewest mistakes, so it stays our recommendation                |

If a live connection isn’t there or breaks, MAI Transcribe 2.5 reads the finished sentence, so nothing is lost. OpenRouter’s live connection is still a test version. A live model of another family needs a small addition to Isaac first.

ElevenLabs and OpenAI work with their own keys, and OpenRouter offers many more models. A ChatGPT plan has no speech for Isaac, so you need one of the above as well.

- **How we compared:** few sentences, in English, Hindi and mixed, spoken by computer voices. Your own voice may give another result.
- **A service gets your voice, a model on your Mac doesn’t.** The Voice page always says which one is in use.
- **Keep a model on the Mac even with a service.** It hears “stop” without waiting, and it lets Isaac start to think at your first pause.
- **Other services get a sentence when you have finished it**, a live one gets it while you speak.

## Settings that matter

| Setting                          | We recommend                  | Why                                                                                                              |
| -------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| AI → Thinking, for Fast          | Quick                         | Leaves thinking out where the model allows it                                                                    |
| AI → Thinking, for Deep          | Normal                        | Only big jobs are worth the wait                                                                                 |
| AI → Faster answers from ChatGPT | On                            | About half the time per thought. It may use up your plan’s limit sooner                                          |
| AI → Use a decision model        | Off                           | It took 0.4 s per sentence and got no more jobs right                                                            |
| Permissions → Ask me before      | Only what matters             | Choose “Almost nothing: hands-free” once you trust it. It still asks before it pays, deletes or needs a password |
| Voice → I speak                  | Your one language, if you can | With several languages, short commands are misheard more often                                                   |
| Costs → Monthly limit            | An amount you’re fine with    | Only for keys. Isaac asks you when it is reached                                                                 |

**When to turn the decision model on:** if other people talk in the room. It can tell when you speak to someone else, and without it Isaac takes everything it hears as meant for it. Two are good at this:

| Model             | Sorted right | Harmful mistakes | Usual time |
| ----------------- | ------------ | ---------------- | ---------- |
| Jev 1.16          | 38 of 40     | 0                | 0.36 s     |
| Gemini Decision 2 | 38 of 40     | 0                | 0.55 s     |

## If something is slow or wrong

| What you see                                    | Try                                                                                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The first sentence takes long, later ones don’t | Nothing is wrong. The first request to a speech service took 1.5 to 3 s in our tests. Isaac now wakes the service when you begin to speak |
| It mishears names or short words                | Another speech model, and one language instead of several                                                                                 |
| It gives up on longer jobs                      | A stronger model for Deep, or Thinking on Thorough                                                                                        |
| The ChatGPT plan reaches its limit              | Turn the faster lane off, or choose what takes over under AI, “When your ChatGPT plan is used up”                                         |
| It answers people who aren’t talking to it      | Turn the decision model on, or the microphone off meanwhile                                                                               |

Models change quickly. If you find a better mix, tell us in [Issues](https://github.com/AbhishekSharma-17/hey-isaac/issues).
