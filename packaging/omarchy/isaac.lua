-- Copy the lines you want into ~/.config/hypr/bindings.lua.
-- Change the chords if your keymap already uses them.
o.bind("SUPER + ALT + O", "Open Isaac", "isaac")
o.bind("SUPER + ALT + ESCAPE", "Stop Isaac", "isaac --stop")

hl.window_rule({
    name = "isaac-bar",
    match = { title = "^Hey Isaac$" },
    float = true,
    pin = true,
    move = { "monitor_w * 0.5 - window_w * 0.5", 40 },
})
hl.window_rule({
    name = "isaac-annotations",
    match = { title = "^Hey Isaac Overlay$" },
    float = true,
    no_focus = true,
    no_initial_focus = true,
    move = { 0, 0 },
    size = { "monitor_w", "monitor_h" },
})
