# Featherplay visual presets

English | [日本語](visual-presets.ja.md)

> New to presets? Start with the [tutorial](visual-tutorial.md): one example, built up in six steps with pictures.

A visual preset is a visual written as **data (JSON)**: it contains no program. Every effect of the Visual view is one, the built-in ones included (they can be exported from the settings, as the start of your own). The app's layers do the heavy work (trails, warps, mirrors, glowing balls, 3-D points); a preset only says which layers to stack, with which values. Values can be short **expressions** of the song's state.

The app runs no code from outside: a new kind of layer is added to the app itself. If a look you want cannot be made with the layers below, please suggest it in an issue.

## Using presets

- **Import:** in the settings, "Visual presets" → "Import a preset" and pick the file, or open the file with Featherplay from the Files app or another app. An imported preset is added after the built-in effects of the Visual view
- **Built-in presets:** all the built-in effects of the Visual view are presets themselves. Export one from the settings list as the start of your own
- **Export / remove:** long-press a preset in the settings list (or tap "⋯"); a built-in one can only be exported
- **Sharing:** pass the exported file on by mail, GitHub and so on; the app has no place for sharing inside it

> The format is `"featherplayVisual": 1`. More layer types may come; what is written now will keep working.

## Example

```json
{
  "featherplayVisual": 1,
  "id": "my-copper",
  "name": { "ja": "わたしのコッパー", "en": "My copper" },
  "author": "you",
  "license": "CC0-1.0",
  "layers": [
    { "type": "clear", "color": "#000000" },
    {
      "type": "perChannel",
      "shape": "bar",
      "y": "0.5 + sin(time*(0.9 + i*0.13) + i*0.8)*0.36",
      "size": "0.6 + vu*0.9 + flash*0.6",
      "alpha": "0.25 + vu*0.75 + flash*0.3",
      "line": "0.5 + flash*0.5",
      "color": "instrument"
    }
  ]
}
```

The built-in presets are all the effects of the Visual view (copper bars, afterglow, vector bobs, pattern rain, aurora, scope, kaleido, superscope, tracker fire, liquid neon, prism, full course, ripple, starfield, video echo, mosaic, interference, dot plane, bump) ([`copper.json`](../src/visuals/presets/copper.json), [`milk.json`](../src/visuals/presets/milk.json), [`bobs.json`](../src/visuals/presets/bobs.json)). A test checks that they draw **exactly the same** as the code versions they replaced (`copper.ts` and so on) (`app/tests/visual-presets/run.js`).

## The file

| Field | Contents |
|---|---|
| `featherplayVisual` | always `1` |
| `id` | optional; a-z, digits, `.` `_` `-` (up to 64) |
| `name` | a text, or `{ "ja": …, "en": … }` |
| `author`, `license` | optional, for sharing |
| `audio` | optional; the music values' band borders and smoothing (below) |
| `groups` | optional; groups of instruments or channels (below) |
| `vars` | optional; variables kept from frame to frame (below) |
| `layers` | the layers, drawn in order (up to 16) |

An unknown field is an error when the preset is loaded (so a misspelling shows). Errors name the place, such as `layers[1].shapes[0].x`.

## Expressions

A number field takes a number or an expression (a text). An expression is read once, when the preset is loaded, and calculated every frame. It can only calculate: no strings, loops, assignment, or access to anything else.

- Operators: `+ - * / %`, comparisons `< > <= >= == !=` (1 when true), `&& || !`, `condition ? a : b`, brackets
- Functions: `sin cos tan asin acos atan atan2 sqrt cbrt abs floor ceil round sign exp log pow min max mod fract clamp mix step smoothstep if rand`
  - `mod(a, b)` is a remainder that is never negative (`mod(-1, 4)` is 3)
  - `if(condition, a, b)`, `clamp(x, lo, hi)`, `mix(a, b, t)`, `step(edge, x)`, `smoothstep(e0, e1, x)`
  - `rand()`: a random number 0..1 (a new one each time)
- Constants: `pi`, `tau` (2π)
- Dividing by 0 gives 0, and so does a result that is not a number (such as `sqrt(-1)`)

### Values everywhere

| Name | Contents |
|---|---|
| `time` | seconds since the view started |
| `dt` | seconds since the last frame |
| `energy` | the song's overall level, smoothed, 0..1 |
| `channels` | how many channels sound in this song |
| `order`, `row` | the song position and the pattern row |
| `notes` | how many notes started in this frame |
| `lowNote` | 1 when a low note (below E-3) started |
| `w`, `h` | the view's size in points |
| names in `vars` | your own variables |

### Values of a channel (`perChannel` expressions, and `spread` / `size` of `points`)

| Name | Contents |
|---|---|
| `i` | the channel's place in the list (from 0) |
| `ch` | the channel number |
| `vu` | the channel's level, 0..1 |
| `flash` | 1 when the channel plays a note, then falling every frame |
| `ins` | the instrument heard last |
| `pitch` | the last note's pitch in semitones (C-0 is 0) |

### Music values (MilkDrop's names, worked out from the score)

The names MilkDrop uses (`bass`, `mid`, `treble` and so on) are there too, **worked out from the tracker data rather than from the sound**. Each channel counts as bass, mid or treble by the pitch of its last note, and its level (`vu`) goes to that band. Expressions can be written the MilkDrop way, but the values come from the score (so it is known exactly which instrument plays the bass).

| Name | Contents |
|---|---|
| `bass`, `mid`, `treble` | the band's channels' levels added up |
| `bassAvg`, `midAvg`, `trebleAvg` | that total divided by the number of channels (does not grow with many channels) |
| `bassMax`, `midMax`, `trebleMax` | the band's loudest channel |
| `bassAtt`, `midAtt`, `trebleAtt` | the total, smoothed (follows slowly) |
| `rms` | the root mean square of all channels' levels |
| `peak` | the loudest channel |

The bands' borders and the smoothing are set with `"audio"` (pitch in semitones with C-0 as 0: C-3 is 36, C-5 is 60):

```json
"audio": { "bassBelow": 36, "trebleFrom": 60, "smoothing": 0.85 }
```

| Field | Contents |
|---|---|
| `bassBelow` | notes below this are bass (default 36 = C-3) |
| `trebleFrom` | notes from this up are treble (default 60 = C-5); mid is between |
| `smoothing` | how smooth `...Att` is, 0..0.999 (higher = slower, default 0.85) |
| `beatRows` | rows in a beat (default 4) |
| `barRows` | rows in a bar (default 4 beats) |

### The beat (`beat`, `bar` and so on)

Featherplay knows the score, so the beat is not guessed from the sound: it is counted from the rows, and the song's speed and BPM give each row's length.

| Name | Contents |
|---|---|
| `beat` | 1 when a beat starts, falling to 0 over the beat (a beat is `beatRows` rows; a new pattern starts one too) |
| `bar` | the same for a bar (`barRows` rows, and every new pattern) |
| `beatPhase`, `barPhase` | how far into the beat / bar, 0..1, moving smoothly through each row |
| `rowTime` | a row's length in seconds (speed × 2.5 / BPM; it changes when the song changes speed) |

`beat` falls in a straight line; `pow(beat, 4)` makes a sharp flash, `beat > 0.9` a pulse for the first tenth of the beat. Presets written before these were built in may have variables named `beat` and so on: their own variables are used (see "Variables").

### Groups of instruments or channels (`groups`)

A group of instruments or channels gives values of its own. A group can be made of:

- `kind`: what the instruments are, so the preset works with any song: `"drums"`, `"bass"`, `"lead"` (melodies), `"pad"` (chords and held sounds) or `"other"`, or a list of them
- `instruments`: instrument numbers, as shown in the app (from 1); what a number means differs from song to song
- `channels`: channel numbers, as shown in the app (from 1)

```json
"groups": {
  "drums": { "kind": "drums" },
  "tune": { "kind": ["bass", "lead"] },
  "left": { "channels": [1, 4] }
}
```

The kind of each instrument is guessed when the song is loaded, from how the patterns use it (one fixed pitch, low lines, chords, held notes), how its sample sounds (noise or a tone, how low, how short) and its name. It is a guess: an instrument that does two jobs, or an unusual sample, can land in the wrong group. Before version 1.1 the app guesses from the names alone, so instruments without a telling name count as `"other"`.

| Name | Contents |
|---|---|
| `drums` | the levels of the group's channels added up (channels whose instrument now is in the group) |
| `drumsMax` | the loudest of them |
| `drumsHit` | how many of the group's notes started in this frame |
| `drumsAtt` | the total, smoothed |

With more than one of `kind`, `instruments` and `channels`, only what fits all of them counts. Up to 8 groups.

## Variables (`vars`)

```json
"vars": {
  "turn": { "add": "0.006 + energy*0.05" },
  "pulse": { "set": "energy > 0.6 ? 1 : pulse*0.9", "init": 0 }
}
```

- `add`: added every frame (an angle that keeps turning, for example)
- `set`: replaced every frame (may use its own last value)
- `init`: the first value (0 if left out)

Variables are calculated at the start of each frame, in the order written; up to 32.

A variable cannot take a built-in name, except the beat values (`beat`, `bar`, `beatPhase`, `barPhase`, `rowTime`): a preset that made its own `beat` before they were built in keeps working, with its own.

## Layers

Any layer can have a `"blend"`, how it is laid over what is under it: `"normal"` (default), `"additive"` (added up: for light on light), `"screen"`, `"multiply"`, `"lighten"`, `"darken"`, `"difference"`, `"exclusion"`, `"overlay"`, `"softLight"`, `"hardLight"`, `"colorDodge"`, `"colorBurn"`, and the colour ones `"hue"`, `"saturation"`, `"color"`, `"luminosity"` (the layer's hue, saturation, both, or lightness over what is under it).

### `clear`: fill the view

| Field | Contents |
|---|---|
| `color` | the colour (black if left out) |

### `fade`: paint thinly over the last frame, for trails

| Field | Contents |
|---|---|
| `alpha` | how strongly, 0..1 (expression) |
| `color` | the colour (black if left out) |

### `feedback`: the last picture, zoomed and turned (the MilkDrop melt)

Draws its own `layers` on a smaller surface that keeps the last frame; every frame it draws that frame zoomed and turned, then its layers on top.

| Field | Contents |
|---|---|
| `zoom` | zoom per frame (expression, e.g. `1.03 + energy*0.05`) |
| `rotate` | turn per frame in radians (expression) |
| `keep` | how much of the last picture stays, 0..1 (default 0.93) |
| `fade` | black painted over each frame (default 0.06) |
| `blur` | blurs the last picture each time it is laid down again (AVS's blur): a radius in points of the view, up to 32 (expression, default none). What stays softens more and more: fire and liquid look right with 1–2 |
| `resolution` | pixels on the surface's long side (64–1024, default 480); inside, `w` and `h` are the surface's size, so positions and sizes written with them fit it |
| `warp` | bends the last picture point by point (see below) |
| `mirror` | a kaleidoscope: 2–16 (see below) |
| `spin` | with `mirror`: turns the whole pattern, radians counter-clockwise (expression, default 0) |
| `layers` | the layers inside (no `feedback` inside a `feedback`) |

#### `warp`: a grid that bends the picture (MilkDrop's per-vertex equations)

With `warp`, the last picture is drawn through a grid of points instead of being zoomed as a whole. Each point works out, from its own expressions, where its part of the picture comes from; between the points the picture stretches smoothly. Swirls, ripples and tunnels that grow stronger at the edge or the centre are made this way.

| Field | Contents |
|---|---|
| `grid` | columns of the grid (2–48, default 24); the rows follow the shape of the view, so the cells are square |
| `zoom` | zoom at this point, on top of the layer's `zoom` (expression, default 1) |
| `rotate` | turn at this point in radians, added to the layer's `rotate` (expression, default 0) |
| `dx`, `dy` | moves the picture at this point right / down, part of the width / height per frame (expressions, default 0) |

These expressions can also use the point's own values:

| Name | Contents |
|---|---|
| `x`, `y` | where the point is, 0..1 from the left / top |
| `rad` | its distance from the centre, 0 (centre) .. 1 (corners) |
| `ang` | its direction from the centre in radians (0 is right, π/2 is up) |

```json
"warp": {
  "grid": 20,
  "rotate": "(0.025 + midAtt*0.03) * pow(1 - rad, 2)",
  "zoom": "1 + drumsAtt * 0.04 * sin(rad*14 - time*7)"
}
```

The sample [`swirl.json`](visuals/swirl.json) ("Swirl") is made this way: the centre turns fastest, and the drums send ripples out. Open it in the app to try it. Every point's expressions are calculated every frame, so a finer grid costs more: 20–24 columns are enough for most effects.

#### `mirror`: a kaleidoscope

With `"mirror": n`, the layer shows one slice of its picture, repeated around the centre with every other copy reflected, like a kaleidoscope with n pairs of mirrors. The slice runs from the centre to the right, from the horizontal line up to 180° / n (30° for 6). Only what the layers inside draw in that slice is seen, so put the shapes there, or let them move through it:

```json
"x": "0.5 + cos(0.26) * 0.2 * min(w, h) / w",
"y": "0.5 - sin(0.26) * 0.2 * min(w, h) / h"
```

(0.26 radians is 15°, the middle of the slice for 6; y goes down the view, hence the minus.) Past the picture's edge, the picture is reflected, so the corners of a tall view show more of the pattern. `spin` turns the pattern as a whole, like turning the tube: a variable that adds a little every frame (`"turn": { "add": "0.004 + energy*0.01" }`, then `"spin": "turn"`) turns it faster as the music gets louder. The built-in "Kaleido" visual is made this way.

### `perChannel`: one thing per channel

`shape: "bar"`: a band of light across the view (copper bars)

| Field | Contents |
|---|---|
| `y` | where the band is, 0..1 from the top (expression) |
| `size` | its thickness, times the basic thickness (expression) |
| `alpha` | how strong (expression) |
| `line` | strength of the white line in the middle (0 for none; expression) |
| `color` | `"instrument"` (the instrument's colour) or `"#rrggbb"` |
| `flash` | `{ "decay": 0.9 }`: how `flash` falls (multiplied by this every frame) |

`shape: "ring"`: the channel's waveform drawn as part of a ring (the ring is shared out between the channels)

| Field | Contents |
|---|---|
| `radius` | the ring's radius, part of the view's short side (expression) |
| `angle` | the ring's turn in radians (expression) |
| `amp` | the wave's size, part of the radius (default 0.7) |
| `alpha`, `width`, `color`, `flash` | strength, line width, colour, how `flash` falls |

### `points`: a 3-D cloud of glowing balls (vector bobs)

Places `count` points in one of the `shapes`; on a new song position (order) the cloud morphs smoothly into another shape. Each point belongs to a channel and bursts outward on its notes. Points further back are smaller and dimmer and are drawn first.

| Field | Contents |
|---|---|
| `count` | number of points (up to 512, default 96) |
| `channel` | the channel of point `i`, as a place in the list of channels that sound (default `mod(i, channels)`) |
| `shapes` | the shapes (up to 16, below) |
| `morph` | `{ "on": "order" or "none", "pick": "random" or "next", "speed": expression }`: when to change shape, how to pick the next, how fast (part of the way per frame) |
| `flash` | `{ "decay": 0.86 }` |
| `spread` | how far points move outward (per channel, e.g. `1 + flash*0.45`) |
| `rotate` | `{ "y": expression, "x": expression }`: angles round the vertical and horizontal axes, in radians, applied in that order |
| `radius` | the cloud's size, part of the view's short side (expression) |
| `size` | the balls' size (per channel, expression) |
| `color` | `"instrument"` or `"#rrggbb"` |
| `hue` | instead of `color`: a hue (per point, expression; `i`, `n` and the channel's values can be used), in 48 steps round the wheel |
| `sprite` | the ball's picture; only `"glow"` for now |

A shape (one of `shapes`):

```json
{ "name": "knot",
  "let": { "u": "i/n*6.283", "r": "1 + 0.45*cos(3*u)" },
  "x": "r*cos(2*u)*0.75", "y": "r*sin(2*u)*0.75", "z": "0.45*sin(3*u)" }
```

- `x`, `y`, `z`: where point `i` (from 0) goes, about -1..1; `n` is the number of points. The values everywhere (`time` and so on) can be used too
- `let`: names for steps of the calculation (up to 16); a later `let` can use earlier ones

### `rain`: falling glyphs (the pattern rain)

Splits the view into columns that belong to the channels and drops glyphs down them: a bright head and a trail behind it. The glyphs are the channel's own pattern text (notes, instruments, effects) mixed with a pool of characters (katakana by default). A note sends fresh drops down its channel's columns, lit up. It keeps its trails on a surface of its own, so it cannot be inside a `feedback`.

| Field | Contents |
|---|---|
| `size` | glyph size in points (expression of `w`, `h`; default `max(12, round(min(w, h) / 34))`) |
| `chars` | the pool: `"kana"` (katakana, or hex digits if the font has none), `"hex"`, or the characters themselves (up to 400) |
| `mix` | how often the pattern's own text is used, 0..1 (default 0.55) |
| `fade` | black painted over every frame (default 0.09; smaller = longer trails) |
| `speed` | rows fallen per frame (per column; `rand` = the column's random 0..1, `hot` = how lit, 1 → 0, `i`, `ch` too; default `(0.6 + rand + energy*3 + hot*1.5) * 0.18`) |
| `noteChance` | chance that a note drops into each of its channel's columns (default 0.5) |
| `restartAbove` | a drop lower than this part of the view starts again from the top (default 0.3) |
| `cool` | `hot` is multiplied by this every frame (default 0.97) |
| `hotOver` | while `hot` is above this, the lit colours are used (default 0.3) |
| `trail`, `head` | the usual trail and head colours (default `#22d36b`, `#c8ffd8`) |
| `hotTrail`, `hotHead` | trail and head while lit (default `"instrument"`, `#ffffff`) |

### `gradient`: fill the view with a vertical gradient

| Field | Contents |
|---|---|
| `colors` | the colours, top to bottom (2 to 8) |
| `stops` | where each colour is, 0..1 (evenly if left out) |

### `stars`: twinkling stars

Placed at random once.

| Field | Contents |
|---|---|
| `count` | how many (up to 1000, default 110) |
| `top` | how far down they go (part of the view from the top, default 0.85) |
| `radius` | `[smallest, largest]` radius in points (default `[0.6, 1.9]`) |
| `alpha` | brightness (per star; `p` = the star's phase 0..2π, `size` = its radius; default `0.18 + 0.5*abs(sin(p + time*(0.6 + energy*2)))`) |
| `color` | colour (default `#cfe4ff`) |

### `rings`: a ring from the centre at each new song position

| Field | Contents |
|---|---|
| `max` | how many at once (default 5) |
| `speed` | growth per second, part of the view's long side (default 0.55) |
| `fade` | brightness lost per second (default 0.9) |
| `alpha`, `width`, `color` | starting strength (default 0.35), line width (default 2), colour (default white) |

### `beams`: a line of light down the view for each note

| Field | Contents |
|---|---|
| `x` | where across, 0..1 (expression of the note: `pitch`, `ins`, `ch`; default `clamp((pitch - 24) / 60, 0, 1)`, the pitch) |
| `width`, `alpha`, `color` | width (default 2), strength (expression, default 0.1), colour (default `"instrument"`) |

### `ribbon`: a wavy band per channel (aurora curtains)

The height of each point of the band is an expression; the band is drawn more than once (glow, body, edge), with thin rays hanging under it. Back channels are drawn first.

| Field | Contents |
|---|---|
| `flow` | how much `flow` grows per second (expression, default `0.25 + energy*1.6`), for the band's drift |
| `base`, `amp`, `sway` | per channel: height, wave size, phase (expressions; `i` = its place, `n` = how many, `ch`, `vu`, `flash`, `ins`, `flow`) |
| `y` | the height of each point (expression; the names above and `base`, `amp`, `sway`, `u` = 0..1 from the left, `scope` = the waveform there, -1..1) |
| `segments` | how many points (expression of `n`; default `n > 16 ? 24 : 48`) |
| `strokes` | the passes (up to 6), each with `width` and `alpha` (channel expressions) |
| `rays` | the hanging rays: `when` (expression of `n`, default `n <= 16`), `every` (every how many points, default 4), `width` (default 1.5), `alpha`, `length` (point expression); `false` for none |
| `flash` | `{ "perSecond": 0.02 }`: what `flash` is multiplied by per second |
| `color` | colour (default `"instrument"`) |

### `sparks`: particles let loose by notes

For each note, particles start as each of the `bursts` says; they fall with gravity and fade with their life.

| Field | Contents |
|---|---|
| `bursts` | up to 8, each with `count`, `when` (expression: whether), `x`, `y` (start), `vx`, `vy` (movement per second), `size`. Note expressions: `pitch`, `ins`, `ch`, `px` = the pitch's position across in points, and `rand()` |
| `max` | how many at once (default 240) |
| `gravity` | added to `vy` per second (default 14) |
| `life`, `alpha`, `radius` | particle expressions (`size`, `life` = 1 → 0): life lost per second, strength, radius |
| `color` | colour (default `"instrument"`) |
| `hue` | instead of `color`: a hue, worked out when a particle is born (note expression: `pitch / 12` gives each note of the scale its own colour) |

### `waveform`: the waveform as a line or a circle

Draws the channels' waveforms (as the player sees them, 40 points each).

| Field | Contents |
|---|---|
| `source` | `"mix"` (default): the channels added up into one wave; `"channels"`: one wave per channel |
| `shape` | `"line"` (default) or `"circle"` |
| `group` | only the channels of this group (a name from `groups`, e.g. the drums) |
| `x`, `y` | the centre, 0..1 across / down (expressions; default 0.5; one band per channel with `"channels"`) |
| `length`, `angle` | a line's length (part of the width, default 1) and its turn in radians (expressions; for a circle, `angle` turns where it starts) |
| `radius` | a circle's radius, part of the view's short side (expression, default 0.25) |
| `amp` | the wave's height: part of the short side for a line, part of the radius for a circle (expression) |
| `alpha`, `width`, `color` | strength, line width (default 2), colour (`"#rrggbb"`, or `"instrument"`: with `"mix"`, the loudest channel's instrument) |
| `hue` | instead of `color`: a hue (expression; per channel with `"channels"`), e.g. `time*0.1` for MilkDrop's drifting colours |
| `flash` | with `"channels"`: how `flash` falls |

With `"channels"`, the expressions can use the channel's values (`i`, `ch`, `vu`, `flash`, `ins`, `pitch`), as in `perChannel`. The built-in "Scope" visual is made of a faint wave per channel and the mixed wave, inside a `feedback` for an afterglow.

### `shape`: polygons and stars moved by expressions

Draws polygons (or stars) whose every value is an expression, like MilkDrop's custom shapes. `count` copies are drawn; their expressions also get `i` (0 .. `n`-1) and `n` (the count), to spread them out.

| Field | Contents |
|---|---|
| `count` | how many (1–64, default 1) |
| `sides` | corners (expression, kept in 3..64, default 4; many sides make a circle) |
| `inner` | below 1, a star: every other corner at this part of the radius (expression, default 1) |
| `x`, `y` | the centre, 0..1 across / down (expressions, default 0.5) |
| `radius` | part of the view's short side (expression, default 0.1) |
| `angle` | turn in radians; at 0 a corner points up (expression) |
| `color` | fill colour (`"#rrggbb"`, default white) |
| `edge` | with it, the fill fades from `color` at the centre to `edge` at the corners |
| `alpha` | fill strength (expression, default 0.5; 0 draws no fill) |
| `hue` | instead of `color`: a hue (expression, in turns: 0 red, 1/3 green, 2/3 blue, wrapping around); with `edge`, the edge becomes a darker neighbour hue, and the border a lighter one |
| `border`, `borderAlpha`, `width` | outline colour (none without it), its strength (expression, default 1) and width (expression, default 2) |

```json
{ "type": "shape", "count": 6, "sides": 5, "inner": 0.45,
  "x": "0.5 + cos(i/n*2*pi + time) * 0.25 * min(w, h) / w",
  "y": "0.5 + sin(i/n*2*pi + time) * 0.25 * min(w, h) / h",
  "radius": "0.04 + bassAtt*0.05", "hue": "time*0.05 + i/n", "edge": "#000000" }
```

`min(w, h) / w` keeps the ring round on a view that is not square.

### `tint`: a colour over everything (AVS's colour modifier)

Lays one colour over the whole view, with a blend: by default `"color"`, so what is under it takes the colour's hue and saturation and keeps its lightness. With `"blend": "multiply"` it darkens towards the colour, with `"screen"` it lightens, with `"hue"` it only turns the hues, with `"overlay"` it adds contrast.

| Field | Contents |
|---|---|
| `color` | the colour (`"#rrggbb"`) |
| `hue` | instead of `color`: a hue (expression), with `saturation` (default 0.85) and `lightness` (default 0.5), 0..1 |
| `alpha` | strength (expression, default 1) |

```json
{ "type": "tint", "hue": "time*0.05", "alpha": "0.3 + beat*0.3" }
```

It colours what was drawn before it in the same picture: put it last, or inside a `feedback` to colour the trails too.

### `ripple`: water over a picture (the classic two-buffer ripple)

Draws its own `layers` every frame as the picture under the water, and lays water over it. The water is a height map, one height per point of a grid; every step each point becomes the sum of its four neighbours / 2 minus its height two steps before, and is damped (the ripple effect of the demo days). Where the water slopes, the picture under it is moved (a displacement map: the left neighbour minus the right, the upper minus the lower), and a slope facing the light (up and left) is brightened. Notes, beats or bars drop bumps into the water. While the water is calm the picture is drawn as it is, at no extra cost. It must be a layer of the preset itself (not inside a `feedback`), and a `feedback` or `rain` cannot be inside it.

| Field | Contents |
|---|---|
| `grid` | columns of the height map (8–64, default 48); the rows follow the shape of the view. The picture bends at these points, so a finer grid shows finer ripples and costs more |
| `damping` | what a wave keeps each step, 0.5–0.999 (default 0.97; lower = calms sooner) |
| `speed` | steps a second (10–120, default 60): how fast the rings spread |
| `refraction` | how far the picture moves for a slope of 1, in points (expression, default 12) |
| `light` | how bright a slope facing the light gets (expression, default 0.35; 0 for none) |
| `resolution` | pixels on the long side of the picture under the water (64–1024, default 480); inside, `w` and `h` are its size |
| `drops` | up to 4, each with `on` (`"note"` by default, `"beat"` or `"bar"`), `when` (expression: whether), `x`, `y` (where, 0..1 across / down), `radius` (in cells of the grid, up to 8, default 1.5), `strength` (height, default 1). Their expressions can use the note's `pitch`, `ins`, `ch`, its channel's place `i` and level `vu`, and `rand()`. A note drop falls by default where its pitch is across, at a random height |
| `layers` | the picture under the water |

```json
{ "type": "ripple", "grid": 44, "refraction": 16, "light": 0.4,
  "drops": [
    { "x": "clamp((pitch - 24) / 60, 0, 1)", "y": "0.12 + mod(i*0.618, 1)*0.76", "strength": "(pitch < 36 ? 2.4 : 1.2) * (0.5 + vu*0.7)" },
    { "on": "bar", "radius": 5, "strength": 2.5 }
  ],
  "layers": [ { "type": "gradient", "colors": ["#021018", "#0e6b6b"] } ] }
```

At most 16 drops fall in one frame. The built-in "Ripple" visual is made this way: each channel drops at its own height, the bass makes bigger rings, and every bar drops one in the middle.

### `starfield`: stars flying out of the middle (the classic starfield)

Stars in 3-D come towards you from far away, out of a vanishing point, and grow brighter, bigger and longer as they come near; a star that passes you, or leaves the view, starts again far away. Near stars are drawn as short streaks (where the star was a little further away), so fast flight leaves lines of light.

| Field | Contents |
|---|---|
| `count` | number of stars (1–1000, default 240) |
| `speed` | how fast you fly: the depth crossed in a second, 1 = from the far end to you (expression, default `"0.3 + energy*0.8 + pow(beat, 3)*1.6"`: faster with the music, a push at each beat) |
| `x`, `y` | the vanishing point, 0..1 across / down (expressions, default 0.5) |
| `turn` | how far the field is turned around the vanishing point, in radians (expression, default 0; `"time*0.1"` turns slowly) |
| `size` | the width of the nearest stars, in points (expression, default 2.5) |
| `streak` | how long a streak is, as depth per unit of speed (expression, default 0.08; 0 for dots) |
| `alpha` | how bright the stars are (expression, default 1) |
| `color` | one colour for all (default `"#ffffff"`), or |
| `hue` | instead: a hue for all, 0..1 (expression; `"time*0.05"` goes round the colours) |

`blend` can be added as on any layer: `"additive"` makes overlapping stars glow.

```json
{ "type": "starfield", "count": 260, "streak": 0.06, "color": "#d6e4ff",
  "x": "0.5 + sin(time*0.13)*0.12", "y": "0.5 + cos(time*0.11)*0.08", "turn": "time*0.05" }
```

The built-in "Starfield" visual is made this way, with a second field of coloured stars added over it.

### Picture layers: `echo`, `mosaic`, `interference`, `bump`

These draw their own `layers` on a picture of their own every frame and then draw that picture to the view, changed. Like `ripple`, they must be layers of the preset itself (not inside a `feedback` or another picture layer), and neither another picture layer nor a `ripple` can be inside them; a `feedback` can. `resolution` is the pixels on the long side of their picture (64–1024, default 480); inside, `w` and `h` are its size.

### `echo`: the picture again, zoomed and fainter (MilkDrop's video echo)

Draws the picture, then up to 3 copies of it over it, each zoomed by `zoom` once more, turned by `rotate` once more and drawn with `alpha` once more (the second copy at `alpha`², and so on). The copies can be mirrored, and can show the picture of a few frames before, so they lag behind it.

| Field | Contents |
|---|---|
| `copies` | number of copies (1–3, default 1) |
| `zoom` | how much bigger each copy is (expression, default 1.25; below 1 makes it smaller) |
| `rotate` | how far each copy is turned, in radians (expression, default 0) |
| `alpha` | how strong the first copy is (expression, 0..1, default 0.5) |
| `flip` | `"none"` (default), `"x"` (left-right), `"y"` (up-down), `"xy"` (both), or an expression giving 0–3 in that order (MilkDrop's `echo_orient`) |
| `delay` | frames each copy lags behind the one before (0–8, default 0; copies × delay at most 8) |
| `mode` | how the copies are laid over the picture: a blend name (default `"normal"`; `"screen"` and `"additive"` brighten). The layer's own `blend` lays the whole result over what is under it |
| `resolution` | see above |
| `layers` | the picture |

```json
{ "type": "echo", "copies": 2, "zoom": "1.22 + pow(beat, 2)*0.18", "flip": "x", "delay": 3, "mode": "screen",
  "resolution": 420,
  "layers": [ { "type": "feedback", "blur": 1, "layers": [ { "type": "waveform", "source": "channels" } ] } ] }
```

The built-in "Video echo" visual is made this way.

### `mosaic`: the picture in coarse squares (AVS's mosaic)

Draws the picture in square cells of one colour each. The picture is shrunk to one pixel per cell and drawn back large without smoothing, so it costs little. When the cells are smaller than 2 points the picture is drawn as it is.

| Field | Contents |
|---|---|
| `size` | the side of a cell in points (expression, up to 64, default `"1 + pow(beat, 3)*16"`: sharp, breaking into squares at each beat) |
| `resolution` | see above |
| `layers` | the picture |

```json
{ "type": "mosaic", "size": "1 + pow(beat, 4)*16 + pow(bar, 10)*22",
  "layers": [ { "type": "gradient", "colors": ["#1a0636", "#05222e"] },
              { "type": "waveform", "source": "channels", "width": 4 } ] }
```

The built-in "Mosaic" visual is made this way: the cells grow at each beat, and grow larger at each bar.

### `interference`: the picture several times round a circle (AVS's interferences)

Draws the picture 2–8 times, each moved the same distance from where it belongs in a different direction, evenly round a circle, and adds the copies together over what is under the layer. With `rgb` (the default) each copy keeps only red, green or blue, in turn: where the copies meet the picture is whole again, and its edges split into colours. The copies are made fainter so that, together, they are as bright as the picture.

| Field | Contents |
|---|---|
| `copies` | number of copies (2–8, default 3) |
| `distance` | how far each copy is moved, in points (expression, default `"4 + pow(beat, 2)*28"`: close together, flying apart at each beat) |
| `angle` | the direction of the first copy, in radians (expression, default `"time*0.8"`: the copies turn round) |
| `rgb` | `true` (default) to split the copies into red, green and blue, `false` to add them as they are |
| `alpha` | how strong the copies are together (expression, 0..1, default 1) |
| `resolution` | as for the other picture layers |
| `layers` | the picture (on black: add a `clear` or `gradient` under the layer for a background) |

```json
{ "type": "interference", "copies": 3, "distance": "3 + pow(beat, 2)*24", "angle": "time*0.7",
  "layers": [ { "type": "waveform", "source": "mix", "shape": "circle", "radius": 0.3, "color": "#ffffff" } ] }
```

The built-in "Interference" visual is made this way, with an afterglow inside the picture.

### `dotPlane`: a landscape of dots (AVS's dot plane)

A flat grid of glowing dots seen from above at a slant, turning slowly. Every so often a new row of heights comes in at the front, and the rows before it move back, so the plane shows the last moments of the song as hills. With `"source": "channels"` each channel is a hill across the plane, as high as its level; with `"mix"` the row is the mixed waveform, so the plane ripples up and down. Dots are coloured from `low` to `high` as they rise, and far dots fade.

| Field | Contents |
|---|---|
| `cols`, `rows` | the grid (4–64 each, default 32 × 32; cols × rows at most 2304) |
| `source` | `"channels"` (default) or `"mix"` |
| `speed` | new rows a second (expression, default 14) |
| `height` | how high a level of 1 lifts a dot, as a share of the plane's width (expression, default 0.45) |
| `tilt` | how far the plane is tipped towards you, in radians (expression, default 0.55; 0 looks along it, 1.57 straight down) |
| `turn` | how far the plane is turned, in radians (expression, default `"time*0.12"`) |
| `size` | the size of the nearest dots, in points (expression, default 6) |
| `low`, `high` | the colours of low and high dots (defaults `"#2b6cff"`, `"#ffd23f"`) |
| `alpha` | how bright the dots are (expression, default 1) |

```json
{ "type": "dotPlane", "cols": 36, "rows": 36, "speed": "10 + energy*12", "tilt": 0.5, "turn": "time*0.1",
  "low": "#1f5bff", "high": "#ffcf4a" }
```

The built-in "Dot plane" visual is made this way, over a night sky, with `"blend": "additive"` so the dots glow where they overlap.

### `bump`: the picture in relief, lit by a moving light (AVS's bump)

Treats the brightness of the picture as heights and lights it from a light that moves over it: each pixel's slope turns it towards the light or away from it, so bright shapes stand out like relief, with a shine where they face the light. The light also brightens the flat parts near it, as a soft spot. A small shader works this out every frame, on the screen's GPU. On a device that cannot run the shader the picture is drawn as it is.

| Field | Contents |
|---|---|
| `x`, `y` | where the light is, 0..1 across / down (expressions, default `"0.5 + cos(time*0.7)*0.3"`, `"0.5 + sin(time*0.9)*0.3"`: round and round) |
| `height` | how high the light is above the picture, as a share of its short side (expression, default 0.2; lower makes longer shadows) |
| `reach` | how far the light reaches, as a share of the picture's long side (expression, default 0.6) |
| `depth` | how deep the relief is (expression, up to 50, default `"4 + bassAtt*6"`: deeper with the bass) |
| `ambient` | how bright the picture is where the light does not reach (expression, 0..1, default 0.3) |
| `shine` | how strong the shine is (expression, default 0.5; 0 for none) |
| `resolution` | as for the other picture layers |
| `layers` | the picture. Smooth pictures (soft edges, a `feedback` with `blur`) make the best relief |

```json
{ "type": "bump", "depth": "4 + pow(beat, 2)*10", "ambient": 0.25, "shine": 0.7,
  "layers": [ { "type": "feedback", "blur": 2, "keep": 0.9,
                "layers": [ { "type": "waveform", "source": "channels", "shape": "circle", "width": 5 } ] } ] }
```

The built-in "Bump" visual is made this way, with a dark gradient over the picture so the light shows on the background too. Its relief swells with each drum note (a `drums` group by `kind`) and, in songs without drums, with the beat. Sums of many channels, such as `bassAtt`, grow with the number of channels and can stay high for seconds in a song with long bass notes, so the beat and note hits follow the music more closely.

## Limits

16 layers, 32 variables, 16 shapes and 512 points in a `points` layer, 16 `let`s, 64 copies in a `shape` layer, 48 columns in a `warp` grid, 64 columns in a `ripple` grid, 1000 stars in a `starfield`, 3 copies in an `echo`, 8 in an `interference`, 64 × 64 dots in a `dotPlane` (2304 in all), 1000 characters per expression.
