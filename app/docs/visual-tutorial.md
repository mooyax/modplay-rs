# Making a visual preset

English | [日本語](visual-tutorial.ja.md)

This walks through making your own visual, using an example called "Neon ring". It starts from one line on a black screen and gets to the picture below in six steps.

| 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|
| ![](visuals/tutorial/step1.jpg) | ![](visuals/tutorial/step2.jpg) | ![](visuals/tutorial/step3.jpg) | ![](visuals/tutorial/step4.jpg) | ![](visuals/tutorial/step5.jpg) | ![](visuals/tutorial/step6.jpg) |
| One waveform | A ring that pulses on the beat | A ring per channel | Trails | Sparks from notes | A flash of colour each bar |

The finished file is [`visuals/neon-ring.json`](visuals/neon-ring.json). Every field is listed in the [reference](visual-presets.md); this page explains why things are written the way they are.

## What you need

- A text editor (you write JSON; one that points out JSON mistakes, such as VS Code, makes it easier)
- A way to get the file onto your phone (AirDrop, the Files app, a cloud drive, email ...)

Trying it is the same at every step: save the file, send it to the phone, and in Featherplay go to Settings → "Visual presets" → "Import a preset" (opening the file in Featherplay from the Files app works too). Importing a file with the same `id` replaces the old one, so you can edit and import again as often as you like.

## 0. Three things to know

**Positions go from 0 to 1.** For `x`, 0 is the left edge and 1 the right; for `y`, 0 is the top and 1 the bottom (it grows downwards). The picture looks the same on any screen size.

**Sizes are mostly a fraction of the screen's short side.** A circle's `radius: 0.25` is a quarter of the short side, so circles stay round on tall and wide screens.

**Anywhere a number goes, you can write an expression.** Written as a string, such as `"0.28 + beat*0.04"`, it is worked out every frame. It can use values that follow the music: `time` (seconds), `energy` (how loud the whole song is), `beat` (1 on the beat, falling until the next) and more, listed under [Expressions](visual-presets.md#expressions) in the reference.

## 1. Draw one waveform

![](visuals/tutorial/step1.jpg)

```json
{
  "featherplayVisual": 1,
  "id": "neon-ring",
  "name": { "ja": "ネオンリング", "en": "Neon ring" },
  "layers": [
    { "type": "clear" },
    { "type": "waveform", "color": "#40E0FF", "amp": 0.2, "width": 2 }
  ]
}
```

- `featherplayVisual: 1` marks the file as a Featherplay visual, format 1. It is always there
- `layers` are the pictures, **drawn from the top of the list down**, each over the last
  - `clear` paints the screen black every frame. Without it, the last frame's picture would stay
  - `waveform` draws the sound's waveform as a line. `amp` is how tall the wave is (a fraction of the short side)

That gives a cyan line that moves with the music.

## 2. Make it a ring that pulses on the beat

![](visuals/tutorial/step2.jpg)

```json
{ "type": "waveform", "shape": "circle",
  "radius": "0.28 + beat*0.04", "amp": 0.35, "width": 3, "hue": "time*0.05" }
```

- `shape: "circle"` bends the line into a ring. For a circle, `amp` is a fraction of the radius
- `radius` is now an expression. `beat` is 1 at the start of each beat and falls to 0 by the next, so the ring swells a little on every beat. Featherplay counts beats from the score itself, which is more exact than guessing them from the sound
- `hue` in place of `color` sets the colour by an expression. A hue of 1 is the whole way round (0 red → 1/3 green → 2/3 blue → 1 red again), so `time*0.05` goes round the rainbow every 20 seconds

> For a sharper pulse, use `pow(beat, 4)`; to light up only at the very start of each beat, `beat > 0.9`.

## 3. Add a ring for each channel

![](visuals/tutorial/step3.jpg)

```json
{ "type": "waveform", "source": "channels", "shape": "circle", "x": 0.5, "y": 0.5,
  "radius": "0.12 + i*0.025", "amp": 0.5, "width": 1.5,
  "alpha": "0.15 + vu*0.6", "color": "instrument" }
```

Put this layer **before** the ring from step 2 (higher up in `layers`). Later layers are drawn on top, so the main ring stays in front.

- `source: "channels"` draws one line per channel, and the expressions can then use `i` (which channel, counting from 0) and `vu` (that channel's volume)
- `radius: "0.12 + i*0.025"` gives each channel a slightly bigger radius, so the rings sit inside one another
- `alpha: "0.15 + vu*0.6"` makes the channels that are playing brighter
- `color: "instrument"` is each instrument's own colour
- With `"channels"`, the waves are spread out in bands across the screen unless you say otherwise; `x` and `y` at 0.5 put them all in the middle

## 4. Add trails (`feedback`)

![](visuals/tutorial/step4.jpg)

```json
{ "type": "clear" },
{
  "type": "feedback",
  "zoom": "1.01 + bassAtt*0.02", "rotate": 0.004,
  "keep": 0.9, "fade": 0.06, "blur": 1,
  "layers": [ …the channel rings from 3…, …the ring from 2… ]
},
…the ring from 2 again…
```

`feedback` is what makes things feel like MilkDrop. It lays the last frame's picture down again, slightly zoomed and turned, and draws its own `layers` on top. Frame after frame, whatever was drawn flows outwards and fades.

- `zoom`: how much it grows each frame. Adding `bassAtt` (the bass volume, smoothed) makes the flow speed up when the bass plays
- `rotate`: how much it turns each frame, in radians. 0.004 gives a slow swirl
- `keep`, `fade`: how much of the last picture stays, and how much it is darkened. A higher `keep` means longer trails
- `blur`: softens the picture a little each time, so the light seems to glow

The main ring is both **inside** `feedback` and **outside** it. The one inside leaves the trails; the one outside is drawn last, as a sharp line in front.

## 5. Sparks from the notes (`sparks`)

![](visuals/tutorial/step5.jpg)

```json
{
  "type": "sparks", "max": 300, "gravity": 0,
  "bursts": [{
    "count": 5,
    "x": "w/2 + cos(pitch/12*tau)*min(w, h)*0.3",
    "y": "h/2 - sin(pitch/12*tau)*min(w, h)*0.3",
    "vx": "cos(pitch/12*tau)*60 + (rand() - 0.5)*40",
    "vy": "-sin(pitch/12*tau)*60 + (rand() - 0.5)*40",
    "size": "2 + rand()*2"
  }],
  "life": 0.8, "alpha": "min(1, life)", "radius": "size*(0.3 + life*0.7)",
  "hue": "pitch/12", "blend": "additive"
}
```

Add it at the end of the `feedback`'s `layers` (so the sparks leave trails too).

- `sparks` sends out particles, as `bursts` says, every time a note plays. Their expressions can use the note's `pitch` (in semitones)
- `pitch/12*tau` is the angle of the note's name on a clock face: one octave (12 semitones) goes all the way round, so every C comes from the same place, every E from another. `hue: "pitch/12"` gives each note name its own colour too
- Here `x` and `y` are in **points** (`w` and `h` are the screen's width and height), not 0..1: particles move around the screen, so their fields are written this way
- `blend: "additive"` adds light together: where sparks overlap, they get brighter

## 6. A flash of colour at each bar (`tint`)

![](visuals/tutorial/step6.jpg)

```json
{ "type": "tint", "hue": "time*0.05 + 0.5", "alpha": "bar*0.35", "blend": "screen" }
```

This goes last. `tint` puts one colour over the whole screen.

- `bar` is `beat` for bars: 1 at the start of each bar, falling until the next. The whole screen glows briefly at every bar
- The `hue` is the ring's (`time*0.05`) plus 0.5, so the flash is in the colour opposite the ring's
- `blend: "screen"` lightens. The default, `"color"`, keeps the brightness and changes only the colour

And that's the finished preset.

## When it doesn't work

- **An error when importing:** the error says where, such as `layers[1].radius`. Unknown field names are errors too, so this is where spelling mistakes show up
- **Nothing shows:** check there is a `clear` first and that `alpha` isn't 0. An expression that doesn't give a number (dividing by 0, for instance) counts as 0
- **It's slow:** lower the `feedback`'s `resolution` (480 by default), have fewer particles (`max`) or points, or use a coarser `warp` `grid`

## Where next

- **Export a built-in one and change it:** long-press a built-in visual in the preset list in Settings to export it. Seeing how Aurora veil or Vector bobs are written and changing the numbers is the quickest way to learn (change the `id` and `name` before you import it)
- **Follow the kinds of instrument:** with `"groups": { "drums": { "kind": "drums" } }` you get `drumsAtt` (the drums' volume) and `drumsHit` (how many drum notes just played). Change step 4's `zoom` from `bassAtt` to `drumsAtt` and the flow speeds up with the drums
- **More to try:** a kaleidoscope (`feedback`'s `mirror`), warping the picture (`warp`), a 3-D shape of glowing balls (`points`) and more, in the [reference](visual-presets.md)

You are free to hand your presets around by email or on GitHub. Filling in `author` and `license` (for example `"CC0-1.0"`) makes them easier for others to use.
