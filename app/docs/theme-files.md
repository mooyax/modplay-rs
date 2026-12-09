# Featherplay theme files

English | [日本語](theme-files.ja.md)

A theme sets Featherplay's colours, corner rounding and borders. Themes are data only (no code), so anyone can make one: write a small JSON file, open it in the app, and it appears in Settings → Theme next to the built-in ones (Dark, Amiga, MUI, Light).

## Making a theme

The easiest start is an existing theme:

1. In the app, pick the theme closest to what you want.
2. Settings → **Export this theme**. This shares a JSON file (a built-in theme is exported with the id `<id>-custom`).
3. Change the colours in any text editor, and give it your own `id` and `name`.
4. Settings → **Import a theme**, and pick the file. The theme is added and selected.

To remove an imported theme, long-press it in the theme list. Built-in themes cannot be removed.

## The file

```json
{
  "featherplayTheme": 1,
  "id": "sunset",
  "name": { "ja": "夕焼け", "en": "Sunset" },
  "author": "mooyax",
  "bg": "#1B1024",
  "panel": "#26172F",
  "panel2": "#311D3B",
  "text": "#FBEFE6",
  "dim": "#C9A9B8",
  "faint": "#5A3C5E",
  "acc": "#FF8A5B",
  "note": "#FFD27A",
  "onAcc": "#1B1024",
  "patBg": "#140B1A",
  "rowNow": "#4A2A44",
  "rowBeat": "#1F1229",
  "chipOn": "#4A2A44",
  "radius": 10,
  "border": 0,
  "borderColor": "transparent",
  "statusBar": "light"
}
```

This example is in [`themes/sunset.json`](themes/sunset.json). The file name does not matter; `.json` is the usual extension (`.fptheme` works too).

## Fields

| Field | Required | What it is |
|---|---|---|
| `featherplayTheme` | yes | Always `1` (the file format's version) |
| `id` | yes | Letters, digits, `-` or `_`, up to 40. Must not be a built-in theme's id (`dark`, `amiga`, `mui`, `light`). Importing a file with the same `id` again replaces that theme |
| `name` | — | `{ "ja": "…", "en": "…" }`, or one text for both languages. Up to 30 characters. Defaults to the `id` |
| `author` | — | Your name, up to 60 characters |
| `radius` | — | Corner rounding of panels and buttons, 0–24 |
| `border` | — | Border width, 0–4 (not used with `bevel`) |
| `bevel` | — | `{ "light": colour, "dark": colour }`: 3D frames (light top-left, dark bottom-right) in place of flat borders, like Amiga's MUI. See "Bevelled frames" below |
| `statusBar` | — | `"light"` (white status bar text, for dark themes) or `"dark"` |
| `font` | — | `"amiga"`: all text in the Amiga's Topaz bitmap font (Japanese in PixelMplus), as in the built-in Amiga theme. Leave it out for the system font |

### Colours

| Field | Used for |
|---|---|
| `bg` | The screen background |
| `panel` | Panels, the player bar, list rows |
| `panel2` | Panels inside panels, unselected buttons |
| `text` | Main text |
| `dim` | Secondary text (artist, labels) |
| `faint` | Empty pattern fields, unlit meters, lines |
| `acc` | The accent: play button, selection, meters, links |
| `onAcc` | Text and icons on an `acc` background |
| `note` | Notes in the pattern |
| `patBg` | The pattern's background |
| `rowNow` | The row being played |
| `rowBeat` | Every fourth row of the pattern |
| `chipOn` | The background of a selected choice (Detail / Notes / …) |
| `borderColor` | Borders (when `border` is above 0 and there is no `bevel`) |

A colour is `#RGB`, `#RRGGBB`, `#RRGGBBAA`, `rgb(…)`, `rgba(…)` or `transparent`. Any field you leave out is taken from the Dark theme, so a theme can be as small as an `id` and two or three colours.

The pattern text is always monospace, and the instrument colours in the overview and the visuals are the same in every theme.

### Bevelled frames (`bevel`)

Besides `light` and `dark`, `bevel` can have these (all optional):

| Field | Meaning |
|---|---|
| `halfLight`, `halfDark` | A second, inner line in between colours (MUI's half shine and half shadow). Used only when both are given. The light and shade then change in steps, which softens the frame |
| `corner` | `"stepped"` rounds the corners off in steps of whole pixels (like MUI's buttons on the Amiga). Square if left out |

The app sets the width of a frame's lines from the screen's density (an Amiga pixel, rounded to whole device pixels so it stays sharp); `border` is not used. A pressed button's frame sinks in, and its label moves a little down-right.

The built-in MUI theme has:

```json
"bevel": { "light": "#FFFFFF", "halfLight": "#D4D4D4", "dark": "#2E2E2E", "halfDark": "#7E7E7E", "corner": "stepped" }
```

## Checks on import

The app refuses a file and says why when:

- it is not JSON, or has no `"featherplayTheme": 1`;
- the `id` is missing, malformed, or a built-in theme's id;
- a colour is not one of the forms above.

Numbers out of range are brought into range (for example `radius: 40` becomes 24).

## Sharing a theme

A theme file can be shared any way a file can: send it, post it, or put it in a repository. If you would like a theme to be built into the app, open a pull request on [mooyax/modplay-rs](https://github.com/mooyax/modplay-rs) that adds it to `BUILTIN_THEMES` in [`app/src/theme.ts`](../src/theme.ts), with a screenshot.
