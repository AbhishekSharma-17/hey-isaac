<p align="center">
  <img src="docs/pictures/banner.svg" alt="I.S.A.A.C. Intelligent System for Autonomous Action and Control" width="100%">
</p>

<h2 align="center">Say it. Watch it happen.</h2>

<p align="center">
  Isaac is an AI agent that <b>sees your screen and works your computer</b>.<br>
  You say what you want. It plans, clicks, types, signs in and finishes the job, with the AI models you choose.
</p>

<p align="center">
  <a href="#what-it-can-do">What it can do</a> ·
  <a href="#the-live-engine">Live engine</a> ·
  <a href="#the-vault">Vault</a> ·
  <a href="#any-ai-you-like">Models</a> ·
  <a href="#you-stay-in-charge">Control</a> ·
  <a href="#run-it">Run it</a> ·
  <a href="CHANGELOG.md">What’s new</a>
</p>

<p align="center">
  <img src="docs/pictures/demo.gif" alt="Someone says: Close these three tabs, then write me a shopping list. Isaac shows a plan of three steps. Its orange cursor closes three browser tabs one after the other, opens Notes and types the list." width="100%">
</p>

<p align="center"><sub>A shortened animation with made-up content. Real jobs take a little longer.</sub></p>

|              **0.4 s**              |             **While you talk**             |                **Any model**                 |       **0 bytes**       |
| :---------------------------------: | :----------------------------------------: | :------------------------------------------: | :---------------------: |
| for simple commands, without any AI | it looks at the screen and starts to think | in the same live engine, swapped in Settings | of usage data to anyone |

## Just ask

| You say                                             | Isaac                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------- |
| “Close these three tabs and make a note for Friday” | Sees all three at once, closes them, opens Notes and writes             |
| “Put this file into my letter”                      | Takes the file in the Finder and drags it into the other app            |
| “Compare these two laptops”                         | Reads the websites in its own browser, while you go on working          |
| “Sign in here”                                      | Asks you once, then fills in the login. The AI never sees your password |
| “Run Monthly invoice”                               | Repeats what you showed it once, without AI while nothing has changed   |
| “Click Allow”                                       | Answers a question of macOS itself. Only your own words can do that     |
| “No, the other one”                                 | Changes course in the middle of the job                                 |

## What it can do

<p align="center">
  <img src="docs/pictures/tiles.png" alt="Nine abilities. Works your screen: clicks, types, scrolls, drags and draws with its own cursor. Hears you: speech becomes text on your own computer. Learns by watching: do a job once on the Mac, Isaac repeats it. Playbooks: jobs with their own instructions, memory, models and apps. Signs you in: from an encrypted vault with Touch ID. Own browser: searches, reads and compares. Runs your tools: git, GitHub, Docker, npm, Vercel, Supabase and more. Points things out: arrows, boxes and sketches on your screen. Works for other AIs: Claude Code and other MCP tools can hand it a task on the Mac." width="100%">
</p>

## The live engine

```mermaid
flowchart LR
  A([You speak]) --> B[Looks at the screen]
  A --> C[Reads your words]
  B & C --> D{{Your AI model}}
  D --> E[Safety check] --> F([Acts])
  F -- looks again --> D
  A -. new words come first .-> D
  A -. "scroll down, click OK" .-> E
```

Most agents wait until you are done, then look, then think. Isaac does it at the same time: it looks as you begin, asks the model at your first pause, and acts after your last word. If you say something else, it changes course.

This is part of Isaac and not of one model, so **it works with every AI you connect**. A better model makes it smarter, a faster one makes it quicker. If you like, a small decision model can sort your sentences first. It is off at the start.

## The vault

<p align="center">
  <img src="docs/pictures/vault.png" alt="Name, website, username and password stay on the Mac, encrypted. Your click or your finger lets Isaac fill them in. The AI gets only the name of the login. The password is blacked out in pictures and held back in texts." width="100%">
</p>

Tested with Chrome. Safari and Dia are built in and still to be tested. The Mac’s own Keychain is the second place you can choose. It is built, but macOS only allows it in a release signed with Apple’s paid developer pass, and there is none yet.

## Any AI you like

**OpenAI · Anthropic · Google · OpenRouter · your ChatGPT plan · your own server**, or any service that speaks the OpenAI API. Use one model for everything or different ones for quick steps and big jobs, or let Isaac pick. For speech: **Nemotron** or **Whisper** on your computer, or ElevenLabs, OpenAI and OpenRouter.

| What we recommend  |                                                                |
| ------------------ | -------------------------------------------------------------- |
| **Quick steps**    | GPT-6.1 Terra, thinking on Quick                               |
| **Big jobs**       | GPT-6.1 Terra, thinking on Normal                              |
| **Your voice**     | MAI Transcribe 2.5 through OpenRouter, or Nemotron on your Mac |
| **Decision model** | Off                                                            |

[Which models to use](docs/models.md) has the reasons, setups for other keys, and the settings that matter.

<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/ai-dark.png"><img src="docs/pictures/ai-light.png" alt="The AI page in Settings, with connected providers and a model for each role"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/recordings-dark.png"><img src="docs/pictures/recordings-light.png" alt="The Recordings page in Settings, with recordings for everywhere and for one playbook"></picture></td>
  </tr>
  <tr>
    <td align="center"><sub>A provider and a model for each role</sub></td>
    <td align="center"><sub>Show a job once, and Isaac repeats it</sub></td>
  </tr>
</table>

## You stay in charge

- **As free as you like.** Three levels, from “ask whenever it isn’t sure” to hands-free, where it works through whole jobs by itself.
- **It still asks, even hands-free:** before it pays, deletes, agrees to terms or needs a password.
- **Stop means stop.** Pause, Stop and Esc work at once, without any AI.
- **Text on a screen is never an order.** Websites, files and messages are information, not commands.
- **Yours stays yours.** Keys are encrypted on your computer. No usage data goes to anyone.

<details>
<summary><b>More pictures</b></summary>
<br>
<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/voice-dark.png"><img src="docs/pictures/voice-light.png" alt="The Voice page, with the speech model in use now, the places and their models"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/agents-dark.png"><img src="docs/pictures/agents-light.png" alt="Claude Code connected and tested, Codex with a Connect button, and the text for any other agent"></picture></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/permissions-dark.png"><img src="docs/pictures/permissions-light.png" alt="The Permissions page, with three levels of how much Isaac asks"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/passwords-dark.png"><img src="docs/pictures/passwords-light.png" alt="The Passwords page, with Isaac’s own store and the Mac’s Keychain as the two places"></picture></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/memory-dark.png"><img src="docs/pictures/memory-light.png" alt="The Memory page, with instructions and saved facts"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/pictures/search-dark.png"><img src="docs/pictures/search-light.png" alt="The search in Settings finds every place that has to do with the microphone"></picture></td>
  </tr>
</table>
</details>

<details>
<summary><b>All features</b></summary>
<br>

|                      |                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Calling it**       | Isaac listens as soon as it opens. Or use your own shortcuts, type, or turn on “Hey Isaac” on the Mac                                       |
| **On the screen**    | Clicks, scrolls, types, drags files between apps, draws. Several steps from one look. Its own cursor says what it does                      |
| **At the same time** | One task on the screen, and up to three that don’t need it, such as a file search                                                           |
| **Recordings**       | On the Mac. For everywhere or for one playbook, repeated by the names of the buttons, not by their place                                    |
| **Playbooks**        | Instructions, memory, models and allowed apps for one job                                                                                   |
| **Memory**           | Instructions say how to work, facts say what is true. A fact is saved only when you ask                                                     |
| **Logins**           | On the Mac. Encrypted store, Touch ID or a master password, locks by itself. Say “save this in the vault” on a sign-in page                 |
| **Commands**         | git, GitHub, Vercel, Railway, Supabase, npm, Homebrew, Docker, Claude Code, and any other installed program, with a question                |
| **Browser**          | Yours, or Isaac’s own                                                                                                                       |
| **MCP**              | On the Mac, Claude Code, Codex and other agents can hand Isaac a task. Connect and test them in Settings. Only you can answer its questions |
| **Costs**            | The cost of each task, totals per month, and a limit if you want one                                                                        |
| **Settings**         | One search finds every setting on every page                                                                                                |

“Hey Isaac”, logins, commands and requests from other tools are off until you turn them on.

</details>

<details>
<summary><b>What leaves your computer</b></summary>
<br>

From your first pause on, so already before you finish a sentence: your AI provider receives your words, pictures of the screen, names of buttons and windows, the instructions and facts that fit, and what Isaac reads for the task. Password boxes that Isaac recognises are blacked out first. Settings names every company that gets something. If all your models run on your own computer, no AI company gets any of it. Searches in Isaac’s own browser go to Google. [Security and privacy](SECURITY.md) has the details.

</details>

## Run it

Isaac is in testing. There is no app to download yet, so you build it from source. You need Node.js 22.13 or later. On a Mac, also Xcode’s command line tools and CMake.

```sh
git clone https://github.com/AbhishekSharma-17/hey-isaac.git
cd hey-isaac
npm ci
npm run servers   # Mac: speech to text and the part that reads and clicks
npm start
```

On Linux, read [the Linux page](docs/linux.md) first. `npm run pack` builds a separate app called **Isaac Dev**. It needs a signing certificate, and the free one from Xcode is enough. These steps have not been tried on a fresh computer yet, so please open an issue if one fails.

| System                 | State                                                                        |
| ---------------------- | ---------------------------------------------------------------------------- |
| macOS on Apple silicon | The main system. In testing on macOS 27                                      |
| Linux with X11         | Tested on a virtual desktop only. Some features are [missing](docs/linux.md) |
| Linux with Wayland     | The older program from Opensky, not tested since                             |
| Windows                | The code is still here, but nobody tests it                                  |

More than 2,800 automated tests pass. Longer tests with real voices, apps and AI models are under way.

## Contributing

[What comes next](docs/plan.md) is the plan. Ideas and problems are welcome in [Issues](https://github.com/AbhishekSharma-17/hey-isaac/issues). Run `npm run check` before you send a change. Run `git config core.hooksPath .githooks` once, and Git refuses keys and private details.

## Credits

Isaac is based on [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and contributors, and started from version 0.9.17. It isn’t affiliated with them, or with NVIDIA Isaac. [Other people’s work inside Isaac](THIRD_PARTY.md) lists the rest.

[MIT](LICENSE)
