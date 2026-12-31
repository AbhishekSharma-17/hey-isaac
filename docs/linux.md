# Isaac on Linux

Isaac works on **X11** as on the Mac, apart from the points below. Under Wayland you still get the older program that Isaac began as: on **Hyprland** with one active display and on **GNOME**. It has a small test mode for niri and Sway. KDE Plasma and COSMIC on Wayland don’t work yet. If your login screen offers an X11 session, use that one. Run Isaac as your normal user, never as root.

## What is different on X11

- **Not there:** recordings of what you do, commands with administrator rights, requests from other programs, your contacts, events and reminders.
- **Commands:** every program on X11 can see the screen and use the mouse. Isaac can’t keep the programs it starts from doing that.
- **Web pages:** let Isaac open Chrome and apps like it. If they were open before, they don’t tell what is on a page, and Isaac can’t look at them. Firefox always works.
- **Apps that say nothing:** Isaac switches on the accessibility service of your desktop, so that apps tell what is in their windows. Some never do. Then Isaac asks you before it looks at them, and doesn’t type there.

## Desktop tools

| Desktop            | Install                                                               |
| ------------------ | --------------------------------------------------------------------- |
| X11                | `pactl`, for the volume and for answering “Allow” with your voice     |
| Hyprland           | `grim`, `wtype`, `xorg-xwayland` and `wlrctl`                         |
| GNOME with Wayland | `python3-gi` and `xdg-desktop-portal-gnome`, then log out and back in |

The tray icon needs a desktop that shows status icons. To save a key, unlock Secret Service or KWallet.

## Shortcuts

**Hyprland** can take Ctrl + Space and Esc for itself. Copy the lines you want from [isaac.lua](../packaging/omarchy/isaac.lua) into `~/.config/hypr/bindings.lua`.

**GNOME** doesn’t let Isaac register Ctrl + Space. In **Settings → Keyboard → Custom Shortcuts**, add one that runs `isaac` and one that runs `isaac --stop`. Use the full path if `isaac` isn’t in your `PATH`.

## Sharing the screen on GNOME

1. When Isaac asks, press **Choose a screen**.
2. In GNOME’s window, choose a display and turn on **Allow Remote Interaction**.
3. Press **Share**. An orange sign stays in the top bar while Isaac can see and control the desktop. Click it to stop.

Clicking or pressing a key takes back control. GNOME can’t say which window has the keyboard, so typing pauses while something on the screen moves.

## Voice

Isaac turns speech into text on your own computer with [whisper.cpp](https://github.com/ggml-org/whisper.cpp). On Linux you start that server yourself. Isaac looks for it at port 8178.

On Arch Linux:

```sh
sudo pacman -S whisper-cpp
curl -L -o ~/ggml-base.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin
whisper-server --port 8178 --model ~/ggml-base.bin
```

On other systems, build `whisper-server` as its own page describes, then use the last two lines. The model is 148 MB.

Leave the server running and turn on **Settings → Voice**. Without it you type. To use another port, start Isaac with `ISAAC_WHISPER_PORT` set to it.

## Test mode for niri and Sway

```sh
ISAAC_WAYLAND_LOCAL=1 isaac --ozone-platform=wayland
```

This accepts `scroll`, `screenshot`, `open` and `label` on one display. It uses no AI, and typing and clicking are off, because Isaac can’t check there where a key would go.
