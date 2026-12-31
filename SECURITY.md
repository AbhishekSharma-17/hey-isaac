# Security and privacy

Report a problem privately through [GitHub’s security form](https://github.com/AbhishekSharma-17/hey-isaac/security/advisories/new). Say which version and system you use and how to repeat it. Leave out keys, private screenshots and personal details.

**Isaac can see your screen and use your mouse and keyboard.** An AI can be wrong, and a page on your screen can try to mislead it. Stay at the computer, close what is private and press **Stop** when something looks wrong.

## What leaves your computer

| What you use                          | What is sent, and to whom                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Built-in commands, like “scroll down” | Nothing                                                                                                                                                                                                                                                                                                                                                       |
| Your voice                            | Nothing with Nemotron or Whisper on this computer. A cloud speech service that you choose gets the recording of each sentence. One marked “Live” gets the sound while you speak                                                                                                                                                                               |
| An AI provider                        | Your request, the instructions and facts that fit, the recent conversation, what the last steps did, names of buttons, windows, open apps and menu bar icons, pictures of the screen, and what Isaac reads or finds for the task. OpenRouter passes these to the company behind the model. On Gemini’s free plan, Google may use them to improve its products |
| Your own server                       | The same, to the address you enter                                                                                                                                                                                                                                                                                                                            |
| Isaac’s own browser                   | Searches go to Google, and the pages it opens see a visit                                                                                                                                                                                                                                                                                                     |

Password boxes that Isaac recognises are blacked out before a picture is sent. If it can’t check what an app shows, it asks you first. Settings names every company that receives something.

Isaac sends no usage figures, crash reports or analytics. It doesn’t look for updates.

Lists of models are loaded from the service you choose. On Linux without a speech server, Isaac asks you to type.

## Keys

A key you enter is encrypted with the system’s own key store and saved in Isaac’s settings folder. It’s sent only to the service it belongs to. You can also set `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, or `ISAAC_CUSTOM_API_KEY` together with `ISAAC_CUSTOM_BASE_URL`.

## Saved logins

On the Mac, Isaac can fill in logins if you turn that on. They are in one encrypted file on your computer (XChaCha20-Poly1305). Its key opens with a key in the Mac’s security chip, after Touch ID or your Mac password, or with a master password (Argon2id). A model gets only the name you gave the login. Isaac fills only a page whose address belongs to the login, over HTTPS, and asks you first. For two minutes afterwards nothing that holds the password is sent on. A website can still show your username after you sign in.

Isaac shouldn’t be the only place where your passwords are.

## Your own server

Use one you trust to see your screen. Use HTTPS, except on this computer or your own network, where Isaac also accepts HTTP and warns you first. Isaac refuses redirects and addresses with a password in them.
