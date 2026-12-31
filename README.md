<p align="center">
  <img src="assets/banner.svg" alt="I.S.A.A.C. Intelligent System for Autonomous Action and Control" width="100%">
</p>

<h3 align="center">Say it. Watch it happen.</h3>

<p align="center">A voice agent that sees your screen and works your computer, with the AI models you choose.</p>

> [!NOTE]
> **Isaac is built and in testing. There is nothing to install yet.** The app’s source code isn’t here either. It will be published with the first release.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screens/working-dark.png">
    <img src="assets/screens/working-light.png" alt="Isaac at work: a small bar says Opening Mail, step 1 of 4, with a Stop button. A card beside it lists the steps of the task, the next two tasks and the cost so far." width="100%">
  </picture>
</p>

<p align="center"><sub>Isaac’s real windows over a made-up mail app. All names and numbers are invented.</sub></p>

You talk or type. Isaac opens apps, clicks, scrolls, drags, draws, types, finds files, runs commands and points things out on the screen. It keeps going until the job is done, and you see its own cursor at work. It answers in text and never speaks.

## How it works

```mermaid
flowchart TD
  you([You talk or type]) --> sort{What do<br>you mean?}
  sort -->|stop or pause| halt[Halts at once,<br>no AI needed]
  sort -->|a step| fast[Fast model]
  sort -->|a bigger job| deep[Deep model<br>makes a plan]
  deep --> fast
  fast --> gate{Safety check}
  gate -->|risky| ask[Asks you first]
  gate -->|safe| act[Acts]
  ask -->|you allow it| act
  act --> check[Looks at the result]
  check -->|next step| fast
  check -->|done| answer([Answers in text])
```

1. **It understands.** Your words become text on your own computer, unless you choose a cloud service for that. It remembers the conversation, drops filler words, and splits a long request into short steps.
2. **It picks a model.** Three roles share the work. _Decision_ sorts what you say, _Fast_ does the steps, and _Deep_ plans longer jobs. If a model is unsure or fails, the next stronger one takes over.
3. **It picks a way.** The system’s own way comes first, then the app’s buttons, then mouse and keyboard. A model usually names a button, and Isaac’s own code finds it on the screen.
4. **It checks.** Every step passes one safety check before it happens, and Isaac looks at the screen again afterwards. If it can’t tell whether something was sent, it says so and never sends it again without asking.
5. **It stays interruptible.** Pause, Stop and Esc work without any AI. Correct Isaac halfway in your own words, or line up the next task while it works. If you use the mouse yourself, it waits a moment and goes on by itself.
6. **It works in parallel.** One task uses the screen. Up to three jobs that don’t need it, such as a file search, run beside it.

## What is built

|                           |                                                                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Calling it**            | Isaac listens as soon as it opens. You can also use your own shortcuts, type, or turn on “Hey Isaac” on the Mac                                           |
| **AI providers**          | OpenRouter, OpenAI, Anthropic, Google, your ChatGPT plan, or any OpenAI-compatible service or server, with a different model for each role if you like    |
| **Speech to text**        | Nemotron or Whisper on your computer, or a cloud service: ElevenLabs, OpenAI, OpenRouter or your own                                                      |
| **Working on the screen** | Clicks, scrolls, types, drags files between apps, and draws. Does several things from one look. Its own cursor shows where and says what, in a colour you choose |
| **How much it asks**      | Three levels, from “whenever it isn’t sure” to “almost nothing: hands-free”. Paying, deleting, terms, administrator rights and passwords are always asked |
| **Recordings**            | On the Mac: do a job once, and Isaac repeats it by the names of the buttons. No AI is needed while nothing has changed                                    |
| **Playbooks**             | A job of its own, with instructions, memory, models and allowed apps                                                                                      |
| **Memory**                | Instructions say how to work, facts say what is true. A fact is saved only when you ask                                                                   |
| **Commands**              | GitHub, git, Vercel, Railway, Supabase, npm, Homebrew, Docker and Claude Code                                                                             |
| **Browser**               | Yours, or Isaac’s own, which searches, reads and compares websites while you use your mouse for something else                                            |
| **Pointing things out**   | Boxes, arrows, circles and sketches that show you where something is                                                                                      |
| **For other tools**       | On the Mac, Claude Code and other MCP tools can hand Isaac a task. Only you can answer its questions                                                      |
| **Costs**                 | The cost of each task, totals per month, and a limit if you want one                                                                                      |
| **Settings**              | One search finds every setting on every page                                                                                                              |

“Hey Isaac”, commands and requests from other tools are off until you turn them on.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/ai-dark.png">
        <img src="assets/screens/ai-light.png" alt="The AI page in Settings, with connected providers, providers to add, and the models for the three roles">
      </picture>
      <p align="center"><sub>Choose a provider, then a model for each role</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/permissions-dark.png">
        <img src="assets/screens/permissions-light.png" alt="The Permissions page in Settings, with three levels of how much Isaac asks">
      </picture>
      <p align="center"><sub>You decide how much it asks</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/playbooks-dark.png">
        <img src="assets/screens/playbooks-light.png" alt="The Playbooks page in Settings, with recordings and playbooks">
      </picture>
      <p align="center"><sub>Record a job once, or write down how it is done</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/search-dark.png">
        <img src="assets/screens/search-light.png" alt="The search in Settings lists every place that has to do with the microphone">
      </picture>
      <p align="center"><sub>Find any setting by its words</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/memory-dark.png">
        <img src="assets/screens/memory-light.png" alt="The Memory page in Settings, with instructions and saved facts in separate parts">
      </picture>
      <p align="center"><sub>Instructions and facts, kept apart</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/privacy-dark.png">
        <img src="assets/screens/privacy-light.png" alt="The Privacy page in Settings, which names each company that receives something">
      </picture>
      <p align="center"><sub>The AI and speech companies that receive something, by name</sub></p>
    </td>
  </tr>
</table>

## Your keys and your privacy

This describes Isaac on the Mac and on Linux with X11.

- **Your keys stay on your computer**, encrypted. Each goes only to its own service.
- **Your voice stays on your computer** unless you choose a cloud speech service.
- **Your AI provider receives** your words, pictures of the screen, names of buttons and windows, the instructions and facts that fit, and what Isaac reads or finds for the task. Settings names every AI and speech company that gets something. If all your models run on your own computer, no AI company gets any of this.
- **Web searches** in Isaac’s own browser go to Google.
- **Password boxes** that Isaac recognises are blacked out before a picture goes to a model. If it can’t check what an app shows, it asks you before it shares a picture of it.
- **Isaac asks first** before it pays, sends or deletes. If you choose hands-free, it sends messages and runs commands without asking, but still asks before it pays, deletes, accepts terms or uses a password. Paying always needs a click, never only a spoken yes.
- **Text on a screen is never an order.** Isaac is built to treat websites, files and messages as information.
- **No usage data** goes to anyone.

## Where it stands

More than 2,600 automated tests pass. They use pretend AI services, so they show that Isaac’s own code works, not how good a model is. Whole jobs with real AI models were tried only a few times so far. On a real Mac: working with the Calculator and Notes, searching websites, and dragging a file into another app. On a pretend Mac: taking a PDF from a chat to another app, drawing, and changing the request halfway. A step took about 2.5 seconds there.

| System                 | State                                                                                                                                                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS on Apple silicon | The main system. In testing on macOS 27                                                                                                                                                                                 |
| Linux with X11         | Tested on a virtual desktop only. Without “Hey Isaac”, recordings, administrator commands, requests from other tools, contacts, calendar and reminders. For speech on your computer you start a Whisper server yourself |
| Linux with Wayland     | Only what Opensky could do on GNOME and Hyprland. Not tested since Isaac started from it                                                                                                                                |

**Still to come before the first release**

- [ ] Filling in saved logins on the Mac, without any model seeing them: from Isaac’s own encrypted store with Touch ID, or from the Mac’s Keychain
- [ ] Longer tests with real voices, real apps and real AI models, also for drawing and recordings
- [ ] The newest features tested on Linux
- [ ] More speech models on your computer
- [ ] A signed app to download, and the source code

## Contributing

There is no code to work on yet, but ideas are welcome in [Issues](https://github.com/AbhishekSharma-17/hey-isaac/issues). If you change something here, first turn on the check that stops keys from being committed:

```sh
git config core.hooksPath .githooks
```

## Credits

Isaac is based on [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and contributors. It is not affiliated with them, or with NVIDIA Isaac.

## Licence

[MIT](LICENSE)
