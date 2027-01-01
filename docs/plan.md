# What comes next: the plan

Written on 1 January 2027. **Nothing in here is built yet.**

Isaac was compared with [Freefall](https://github.com/walidboulanouar/freefall) 0.6.0 (MIT licence, commit `fa158a3`). This is the list of what Isaac takes over, what it keeps, and how real-time models fit in.

**How far to trust it.** Freefall's code was read, not run, and not every line of it. Most of Isaac's own gaps below were found by reading too. So each one starts with a test that fails first. If the test doesn't fail, the gap isn't real and the item is dropped. Sizes (S, M, L) are guesses.

**Start with step 0, then 1.1.**

## The order

| Step                            | What you will notice                                                               | Size   |
| ------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| **0. Safety net**               | Nothing. Every change is tested by itself                                          | S      |
| **1. Did it work?**             | No false "done", no going in circles, the right questions                          | M      |
| **2. See and press everything** | Works under other windows, waits for a button that is about to appear, sees faster | L      |
| **3. Better hands**             | Adds text instead of writing it all again, uses the browser you are in             | M      |
| **4. Real time**                | Words sooner. Then, if you want it, a live voice model in front                    | L      |
| **5. The app around it**        | Menu bar shows what it does, help with permissions, updates                        | M to L |
| **6. Work in the background**   | You go on working while Isaac uses another app                                     | L      |

Each step is usable alone. After each one: all tests, a real try on a Mac, then a new build.

## What makes Freefall good

It isn't the model: both can use the same ones. It is what the app does around the model.

1. **Look, act, look again.** After each step it reads back what really happened, and an order without effect ends the rest of that answer. → Step 1
2. **It doesn't believe "done".** Fixed rules and a second look can say no. → Step 1
3. **It changes its way** after two rounds without effect, and tells the model what didn't work and why. → Step 1
4. **It uses more of what macOS offers:** text and buttons of covered windows, and presses without the mouse. → Steps 2 and 6
5. **It waits for things** inside one answer, so it needs fewer rounds with the model. → Step 2
6. **The screen runs along,** so a fresh picture is always there. → Step 2
7. **One model can hear, see and act at the same time,** and hand over long work. → Step 4

## What stays as it is

Isaac is ahead here, and nothing in this plan may make it worse:

- Always listening, "Hey Isaac", a spoken yes, hands-free levels, "Always allow"
- Words you add go into the running task; a "no" skips only that step
- Head start while you still speak, with any model
- Long tasks, several at once, pause and carry on
- Saved logins that the model never sees; one that isn't saved is asked for
- Its own browser, recordings, playbooks, undo, files, calendar, reminders, chats
- Your ChatGPT plan, another AI at its limit, costs and a money limit
- Hindi and mixed speech, the noise filter
- Anything not checked for passwords stays black
- The decision model stays off by default

Already the same in both: a numbered list of buttons for the model, buttons by name, an own cursor, marks on the screen, simple commands without AI.

## Step 0: the safety net

| #   | What                                                                                                                                                                                             | Where                                       | Size |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- | ---- |
| 0.1 | **All tests on every change**, on GitHub's own Macs and Linux machines. Today only the search for secrets runs there. First find out which tests need a real screen; those stay on a Mac at hand | `.github/workflows/`                        | S    |
| 0.2 | **30 real tasks as a yardstick:** ten short, ten with several steps, ten that were hard so far. Right or wrong, seconds, cost. Measured before step 1 and after each step                        | `scripts/`                                  | M    |
| 0.3 | The log says **why** a look or a press was refused, as a code, never with words from the screen                                                                                                  | `app/isaac/eyes/sight.js`, `hands/touch.js` | S    |

## Step 1: did it work?

Freefall checks after each step whether it had an effect. Isaac mostly trusts it.

| #   | What                                                                                                                                      | Where in Isaac                                                | Freefall's way                               | The test that must fail first                                     | Size |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------- | ---- |
| 1.1 | **Never "done" without an effect.** If the last step changed nothing, look once more before saying so                                     | `tasks/worker.js`, `hands/on-screen.js`, `brains/briefing.js` | `brain/readback.py`                          | A button that does nothing, then "done": the task must not end    | S    |
| 1.2 | **Stop after a dead press.** The next step goes on only if it names its own target                                                        | `tasks/stepper.js`                                            | `brain/loop.py`                              | A dead press, then typing: nothing may be typed                   | S    |
| 1.3 | **Notice that nothing helps.** After 2 useless rounds tell the model why and use the stronger one. After 4, stop and say so               | `tasks/worker.js`, `tasks/stepper.js`                         | `brain/recover.py`                           | Five different buttons that all do nothing                        | S    |
| 1.4 | **Read a switch back:** "is now on" or "still off"                                                                                        | `hands/on-screen.js`                                          | `brain/readback.py`                          | A switch that doesn't move                                        | S    |
| 1.5 | **Know that a page still loads**, with a firm end                                                                                         | `eyes/sight.js`, `native/mac/Sources/AX.swift`                | `brain/settle.py`                            | A page whose list comes after 1.5 s                               | M    |
| 1.6 | **A price nearby is no payment.** "Next" beside "₹3,200 per night" and "View order" ask nothing. A "Continue" that really pays still asks | `hands/risk.js`, `hands/judge.js`                             | `safety/gate.py`                             | A list of about 60 made-up buttons with the right answer for each | M    |
| 1.7 | **Restart, shut down, log out** only if you asked for it, and then one question. Today there is no rule                                   | `hands/risk.js`                                               | `safety/gate.py`                             | The same list                                                     | S    |
| 1.8 | After about 10 minutes or 40 rounds ask once: "Shall I go on?"                                                                            | `tasks/worker.js`                                             | It ends after 120 s. Too short for real work | A task that never ends                                            | S    |

## Step 2: see and press everything

**What "sees the whole screen" means.** Both apps take a picture of the whole screen. A window that lies under another one is not in that picture, in neither app. Freefall also asks macOS for the **text and buttons** of the app it works in, and macOS gives them for covered windows too.

| #   | What                                                                                                                                                                                                                          | Where in Isaac                                                   | Freefall's way                                               | The test that must fail first                                                           | Size |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ---- |
| 2.1 | **Read covered windows** of the app the task is about, marked "behind another window"                                                                                                                                         | `eyes/find.js`, `eyes/sight.js`, `native/mac/Sources/Read.swift` | `ClientSession.swift`, `ElementTable.swift`                  | A note under another window: its text must be in the list                               | M    |
| 2.2 | **Press covered buttons** through macOS, without the mouse. A dialog of the same app still blocks what is under it                                                                                                            | `hands/touch.js`, `native/mac/Sources/Act.swift`                 | `Executor.swift`                                             | The same window: press its button                                                       | M    |
| 2.3 | **Fewer refused looks.** Needs the reasons from 0.3. Then only the part that couldn't be checked turns black, not the whole picture                                                                                           | `eyes/sight.js`                                                  | `SecureFieldMask`                                            | One slow window beside a checked one. And: a password box in any window must stay black | M    |
| 2.4 | **Wait for a button that is about to appear**, up to 6 s, inside one answer: "open the menu, press Export, press Save". Saves 2 to 3 s for each new page. A risky button still needs a fresh picture                          | `eyes/find.js`, `hands/facts.js`, `brains/briefing.js`           | `named_press.py`: looks again as soon as the picture changes | A button that comes after 2 s                                                           | M    |
| 2.5 | **A picture that is always ready.** While Isaac listens or works, the screen runs along (up to 4 a second, faster for 2 s after a step). Nothing is sent before it is checked as today. Would save up to about 0.5 s per look | `eyes/`, `native/mac/Sources/`                                   | `capture/ring.py`                                            | Time from "look" to picture, and the battery                                            | M    |
| 2.6 | **"The second result", "the last one".** Found without a model when it is clear                                                                                                                                               | `eyes/find.js`                                                   | `live/resolve.py`                                            | A list with five equal buttons                                                          | S    |
| 2.7 | If several things fit a name, tell the model which ones                                                                                                                                                                       | `hands/facts.js`                                                 | `named_press.py`                                             | Two "Delete" buttons                                                                    | S    |
| 2.8 | A window of the same app in the way comes forward first                                                                                                                                                                       | `native/mac/Sources/Act.swift`                                   | `Executor.swift`                                             | Two windows of one app                                                                  | S    |

2.1 changes what leaves the Mac: the text of covered windows of that one app then goes to the AI you chose. The Privacy page and `SECURITY.md` must say so before it ships.

## Step 3: better hands

| #   | What                                                                                                                                                    | Where in Isaac                           | Size |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ---- |
| 3.1 | **Add text at the cursor.** Today a box is always filled anew. "Add milk to my list" must not touch the rest                                            | `hands/on-screen.js`, `browser/steps.js` | S    |
| 3.2 | **Check the address bar.** Freefall's authors found that text put in the quick way opens nothing. If that is so here, use real keys                     | `hands/on-screen.js`                     | S    |
| 3.3 | **Open addresses in the browser you are using**, not always in the default one                                                                          | `hands/on-system.js`                     | S    |
| 3.4 | **Click instead of press** where a press says "done" and nothing happens: browser tabs, entries of web lists, web menus. First test which of these fail | `native/mac/Sources/Act.swift`           | M    |
| 3.5 | Cmd-click, shift-click, triple click, hover                                                                                                             | `hands/on-screen.js`, `hands/judge.js`   | S    |
| 3.6 | Open a page of System Settings by name, from a fixed list                                                                                               | `hands/on-system.js`, `brains/rules.js`  | S    |
| 3.7 | Short tips for single apps (Notes, Mail, Music, search boxes), given only when that app is open                                                         | `brains/briefing.js`                     | S    |
| 3.8 | Your own notes per app, such as "sign my mails with A."                                                                                                 | `brains/briefing.js`, settings           | S    |
| 3.9 | More without AI: reload, undo, "search YouTube for …", folders by name                                                                                  | `brains/rules.js`                        | S    |

## Step 4: real time

### What Freefall's Live does

One speech model of Google or OpenAI stays connected. It hears you all the time, sees the screen about once a second, and calls six tools: `act`, `find`, `check`, `say`, `draw` and `task`. Longer work goes from there to the normal planner. Freefall calls it a preview, and its README says that the OpenAI part was never run against the real service.

Good ideas in it, worth taking whatever model is used:

- Sound and pictures stop after 15 s without anything happening. The last 0.5 s of sound is kept, so that no first syllable is lost.
- The same order arriving twice, for example after a lost connection, is never done twice.
- After a question to you, orders from before that question no longer count.
- Several steps stop at the first that fails, and the model hears which ones didn't run.
- The model names a thing, and the app finds it. It never clicks at a place it guessed.
- If sound or pictures can't be sent, Live ends and says why.
- If a model can't connect, only another one of the same company is tried.
- What the speaker just said is recognised and isn't taken for your words.

### Why a live model alone isn't enough

In a public test ([DuplexCUA-Bench](https://arxiv.org/abs/2612.32416), December 2026) live models working alone finished 12 to 28% of plain tasks on a Mac. With a strong model behind the voice it was 75%, but "stop" then worked in only 40%, because the model behind went on. The newest models weren't in that test.

So the live model may be the **voice and ears**. The work stays with Isaac and the model you chose for it, and "stop" stays with Isaac too.

### How it fits into Isaac

```mermaid
flowchart LR
  You -->|voice| Ear[Isaac's own ear]
  Ear -->|stop, yes, no| Tasks
  Ear -->|sound, only while Live is on| Voice[Live voice model, any]
  Voice -->|do, change, status| Tasks[Isaac's tasks]
  Tasks --> Work[The model you chose, such as Terra]
  Work --> Gate[Isaac's checks and questions]
  Gate --> Screen
  Tasks -->|what was done| Voice
  Voice -->|short answer| You
```

Rules that don't change with Live on:

1. Every action passes the same checks and the same questions.
2. "Stop" and a spoken "yes" are heard by Isaac itself, never decided by the live model.
3. Live is off at the start, shows that it is on, and ends by itself when nothing happens.
4. It counts toward the money limit.

### Which models, and what they cost

Prices from Google, OpenAI and OpenRouter on 1 January 2027, for a full hour with the connection open. The model that does the work comes on top; with a ChatGPT plan that one costs nothing extra.

| Model                                                     | Sees the screen     | Hands work to Isaac  | About per hour                                                                                           |
| --------------------------------------------------------- | ------------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| **MAI Transcribe 2.5** (today's choice, writes down only) | –                   | –                    | **$0.10 of sound**                                                                                       |
| Gemini Live 1, 4 Live                                     | Yes                 | Through tools        | $0.30 sound, and $0.90 (Live 1) or $0.12 (4 Live) for pictures, plus its answers and what it reads again |
| GPT-Live 1.2                                              | Not over OpenRouter | **Yes, made for it** | $3.00, $4.20 with video                                                                                  |
| Gemini Live Duplex 1                                      | Yes                 | Through tools        | $6.30. Google: not for always-on use                                                                     |
| GPT-Realtime 2.1 and mini                                 | Single pictures     | Through tools        | By use: $32 and $10 per million sound tokens                                                             |
| Grok, Qwen, Microsoft, ElevenLabs, Fish                   | Mostly no           | Through tools        | Look up when needed                                                                                      |

**Not two companies, but any of them.** OpenRouter offers these models at one address, and most of them in one language of messages. Isaac already uses that address for live writing (`app/isaac/brains/live-speech.js`). So a live voice model is mostly a few more translators beside the ones that are there. It is an alpha version and can change. It is not known whether a ChatGPT plan can be used for OpenAI's live models; nothing was found that says so.

### The steps

| #   | What                                                                                                                                                                                    | Where in Isaac                                      | Ready when                                                             | Size |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------- | ---- |
| 4.1 | **MAI writes at the first pause.** What it wrote counts if only silence followed                                                                                                        | `ear/hearing.js`, `ear/cloud.js`                    | The words come 0.15 to 1.1 s sooner, and "stop" still waits for nobody | S    |
| 4.2 | These early words also start the head start                                                                                                                                             | `tasks/early.js`, `ear/hearing.js`                  | It counts in more sentences than today                                 | S    |
| 4.3 | **Measure before building Live:** ten spoken tasks, three ways: today's way, Gemini Live 1 and GPT-Live 1.2 in front. Seconds, right or wrong, cost. A small paid test, asked for first | `scripts/`                                          | The numbers are in this file                                           | S    |
| 4.4 | **One connection for any live voice model:** sound and pictures in; words, tool calls, interruptions and costs out. A pretend model for the tests                                       | new `brains/live-voice.js`, beside `live-speech.js` | Two models of two companies pass the same tests                        | M    |
| 4.5 | **The voice in front.** It gets four tools: `do`, `change`, `status`, `say`. They become ordinary tasks and corrections                                                                 | `tasks/sentences.js`, `ear/along.js`                | The ten tasks pass, and "stop" ends the work at once in 10 of 10       | M    |
| 4.6 | **Small steps by itself:** scrolling, opening an app, pressing one clear button. Only for models that see the screen, only if 4.3 shows that it is faster                               | `tasks/`, `hands/`                                  | At least as often right as today, and faster                           | M    |
| 4.7 | **Spoken answers**, off at the start, with the check that Isaac doesn't hear itself                                                                                                     | new, and `ear/`                                     | Its own voice never starts a task                                      | M    |
| 4.8 | **Settings:** which models write along, which talk live, which see the screen, what each costs per hour                                                                                 | the Voice page                                      | You can choose without knowing the technical names                     | S    |

If 4.3 shows no clear gain, 4.4 to 4.6 wait. MAI with the head start stays the standard either way.

## Step 5: the app around it

| #   | What                                                                                                                                    | Where in Isaac                                  | Size |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---- |
| 5.1 | **The menu bar shows what it is doing:** resting, listening, working, asking, stopped. Its status line is always empty today, a mistake | `app/isaac/main.js`, `show/presence.js`         | S    |
| 5.2 | **Help with each macOS permission**, and a test whether it really works                                                                 | `personal/access.js`, `personal/pages/setup.js` | S    |
| 5.3 | **"What is sent, and to whom"** as a page of its own before the first use                                                               | `personal/pages/`                               | S    |
| 5.4 | "Copy a report" for a fault, without private words                                                                                      | settings                                        | S    |
| 5.5 | History with search and the time per step                                                                                               | settings                                        | M    |
| 5.6 | Try it without a key, with a small practice window                                                                                      | setup                                           | M    |
| 5.7 | **Updates by itself**, and an installer. Only signed versions, with a way back                                                          | `package.json`, `scripts/`                      | L    |
| 5.8 | Correct the README: "Hey Isaac" works whenever the microphone is on. It has no switch                                                   | `README.md`                                     | S    |

5.7 needs a Developer ID certificate from Apple, so that the app opens on other Macs without a warning. That is part of Apple's paid membership.

## Step 6: work in the background

Isaac reads, presses and types in an app behind yours. Your mouse doesn't move, and you go on working. This is Freefall's strongest idea, and the largest change: today each check assumes that the app is in front.

1. It builds on 2.1 and 2.2. First only: press, fill in, choose from a menu.
2. Then single keys and scrolling, sent to that one app and always read back.
3. Known limits, in Freefall too: file windows don't work, and in web pages and apps like Slack only what macOS lists.
4. Where it doesn't work, Isaac says so and asks for the screen.
5. It gets a plan of its own before it is built.

## Not taken over

| What                                           | Why                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------ |
| Acting while the answer is still being written | Saves at most about 0.4 s, and steps would run from half an answer |
| 120 s per task, 10 s to answer a question      | Too short for real work                                            |
| A question for every menu and every quit       | Isaac should ask less, not more                                    |
| The model types passwords                      | Saved logins stay hidden from it                                   |
| The last 12 tasks sent along each time         | Old tasks would mix into new ones                                  |
| Stopping whenever the mouse moves              | You may use the mouse while it works                               |
| A second small model that checks each round    | Step 1 gets most of that without one                               |

## Decisions that are needed

| Before | Question                                                                 | Suggestion                                                                                                   |
| ------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 1.6    | Cookie banners: which button?                                            | **Decided on 1 January 2027:** Isaac presses "Only necessary" by itself. If there is no such button, it asks |
| 2.1    | May the text of covered windows of the task's app go to the AI?          | Yes, and the Privacy page says so                                                                            |
| 2.3    | Keep looking while a password manager is open, with its window black?    | Yes                                                                                                          |
| 3.6    | May Isaac turn on privacy switches in System Settings if you ask for it? | No, it opens the page                                                                                        |
| 4.1    | May MAI get the sound at the first pause, before the sentence is over?   | Yes. Some sentences are then paid twice, a tiny amount                                                       |
| 4.3    | A small paid test of two live models                                     | Yes, with a limit set before                                                                                 |
| 5.7    | Apple's paid membership                                                  | Only when others are to install Isaac                                                                        |

## Rules while building

- The test that fails comes first. One item, one change.
- "Done" means tried on a real Mac, not only with a pretend AI.
- If code from Freefall is copied, and not just the idea, its MIT notice goes into `THIRD_PARTY.md`.
- README, `SECURITY.md` and the Privacy page change together with what they describe.

## Where the facts come from

- Freefall: its code and README at commit `fa158a3`. File names above are short for `src/freefall/…` and `app/Sources/…`
- Prices: [Google](https://ai.google.dev/gemini-api/docs/pricing), [OpenAI](https://developers.openai.com/api/docs/pricing)
- Live models at one address: [OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/realtime)
- Handing work to your own app: [GPT-Live](https://developers.openai.com/api/docs/guides/live)
