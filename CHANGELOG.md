# What’s new

Isaac has no numbered releases yet. This is what changed at the turn of the year 2026/27.

## Faster, and it works while you talk

- **The live engine.** Isaac looks at the screen as you begin to speak and thinks from your first pause on. On our test jobs, the time from the last word to the first action fell from 4 to 6 s to 2.4 to 3.9 s. It works with every model.
- **One model is enough.** GPT-6.1 Terra is the automatic choice for a ChatGPT plan, for quick steps and big jobs. The decision model is optional and off at the start.
- **A faster lane** for ChatGPT plans, and a connection to OpenAI that stays open between questions.
- **Quick steps leave thinking out** where the model allows it. Big jobs still get it.
- **Live speech models.** Two models that write along while you speak, marked “Live” in Settings, with their price. In our tests the text was there 0.6 s after the last word instead of 1.8 s.
- **Noise is taken out**, on the Mac itself: music, a fan or typing no longer starts a sentence or keeps one open. In our tests with recordings, Isaac was as quick in a loud room as in a silent one. Other people’s voices stay in.
- **Talk in the room is ignored**: the news, a song or a phone call that asks nothing of Isaac ends without a word or a step.
- **An empty tab holds nothing up.** A new tab in Dia has no page yet, so Isaac takes no picture of it. It now types or opens the address at once instead of trying to click there again and again.
- **A wait ends when the thing is there.** It used to last the seconds the model guessed, once 30 of them.
- **Simple commands need no AI**: click a name, open any app, scroll to the end.
- **Several things from one look**, such as closing three tabs, without a new thought for each.

[Which models to use](docs/models.md) has our recommendations.

## It listens to you first

- **“Click Allow”** answers a permission question of macOS. Only your own words can do that, never a model or a website. Tested with a question we made ourselves, not yet with a real one from macOS.
- **New words go first.** They end a thought or a wait that doesn’t know them yet.
- **The card shows the newest task only**, with its steps: done, now and next. A step or a task goes with one click.
- **Old requests don’t come back** into new ones.

## On your screen

- **Hands-free**, if you want it: whole jobs without questions, except before it pays, deletes, agrees to terms or needs a password.
- **Its own cursor**, in the colours of your theme, that says what it does.
- **It draws**, and drags files between apps.
- **It sees every visible window**, also a second one of the same app, and knows which apps are open and which icons are in the menu bar.
- **It sees its own browser**, also while that window is behind another. “Close this pop-up” works there too.
- **Exact marks.** Boxes and circles hug the thing you name, arrows point at it, and a mark stays until that very place changes.

## Fewer questions

- **Always allow**, beside Allow once. Not for payments, administrator rights, passwords and terminal commands.
- **A yes is never lost** when something else happens at the same moment.
- **Codes:** say the one you received, and Isaac types it, also into six single boxes.

## Logins

- **An encrypted vault on the Mac**, with Touch ID or a master password. The AI never gets the password.
- **“Save this in the vault”** on a sign-in page.
- Tested with Chrome. Safari and Dia are still to be tested.
- **“Allow” in your own words.** “Yes, allow it” or a name heard as two words no longer counts as a no. If the site’s name is missing, the question stays open and says what it needs.
- **The Mac’s window for choosing a file** is visible when a browser or a web app has opened it, so uploads work there. Before, Isaac took it for a web page it couldn’t check. `attach_file` also works while that window is open.
- **The browser’s own list of saved logins** in Chrome and Dia is visible to Isaac. Choosing one there is asked first, like a login of its own.
- **“Sign out” works right after signing in.** Copying out of the browser stays blocked for 2 minutes.

## Settings

- **New pages:** Voice shows the one speech model in use, then where it runs, then the models. Recordings have their own page.
- **Connect Claude Code, Codex and other agents** with a button, and test the connection.
- **One search** over every page.
- **A small log on your computer**, without the contents of your tasks. Nothing is sent.
