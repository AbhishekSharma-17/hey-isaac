// What Isaac can't do on this computer, for the setup (PLT-2, PLT-3, CMD-10).
// Empty on the Mac.

/** supports(name): of the computer. hears: a speech model is ready. -> [{ title, text }] */
function lacks({ supports, hears, platform = process.platform, tr }) {
  if (platform !== "linux") return [];
  return [
    !hears && {
      title: tr("Your voice"),
      text: tr(
        "Isaac needs whisper-server to hear you, and it isn’t running. Until then you type.",
      ),
    },
    !supports("volume") && {
      title: tr("Sound"),
      text: tr(
        "Isaac needs pactl to change the volume and to take a spoken yes. Until then you answer its questions with a click.",
      ),
    },
    {
      title: tr("Web pages"),
      text: tr(
        "Let Isaac open Chrome and apps like it. If they were open before, they don’t tell what is on a page, and Isaac can’t look at them. Firefox always works.",
      ),
    },
    {
      title: tr("What apps say"),
      text: tr(
        "Isaac switches on the accessibility service of your desktop, so that apps tell what is in their windows. Some never do. Then Isaac asks you before it looks at them, and doesn’t type there.",
      ),
    },
    {
      title: tr("Commands"),
      text: tr(
        "On this desktop every program can see the screen and use the mouse. Isaac can’t keep the programs it starts from doing that.",
      ),
    },
    {
      title: tr("Not on Linux"),
      text: tr(
        "Recordings of what you do, commands with administrator rights, requests from other programs, filling in logins, your contacts, events and reminders.",
      ),
    },
  ].filter(Boolean);
}

module.exports = { lacks };
