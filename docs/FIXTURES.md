# Adding your lights

Two kinds of file describe your lights. Both live in your `config/` folder, which is never uploaded or overwritten by updates.

| File | Says | Where |
| --- | --- | --- |
| Fixture profile | What one fixture model looks like: which DMX channel is red, which is the dimmer, and so on | `config/fixtures/<name>.json` |
| Rig | Which fixtures you own, their DMX addresses, and where they hang | `config/rigs/<name>.json` |

The file name (without `.json`) is the name you use to refer to it. Profiles that ship with the app are in `fixtures/`; yours in `config/fixtures/` win if both have the same name. If `config/rigs/` is empty, the app shows a demo rig from `examples/rigs/` so you can see how the page works. The banner at the top of the page tells you when that is the case.

Every mistake is reported in plain words when the app starts, for example `Rig "gig": Wash L and Wash R both use DMX channel 4`. Run `node src/server.js` in a terminal to see the message, or `journalctl -u beatlights -n 20`.

## Rigs

```
{
  "name": "My gig rig",
  "show": "rows",
  "fixtures": [
    { "name": "Par left",  "profile": "template-light", "address": 1,  "x": -1 },
    { "name": "Head",      "profile": "template-head",  "address": 11, "x": 0 },
    { "name": "Par right", "profile": "template-light", "address": 21, "x": 1 }
  ]
}
```

- `show` is `"rows"` (lights hung in a row) or `"grid"` (pixel bars side by side). It decides which show runs and which kinds of fixture are allowed.
- `address` is the DMX start address you set on the fixture, 1 to 512. Fixtures cannot overlap: a fixture with 6 channels at address 1 uses channels 1 to 6, so the next one starts at 7 or later.
- `x` (rows show only) is where the fixture hangs, from -1 (far left as the crowd sees it) to 1 (far right). Leave it out and the fixtures are spread evenly in the order you list them.
- You can have up to 32 fixtures per rig, and as many rigs as you like. The control page has a rig picker when there is more than one, and remembers each rig's settings separately.

How many fixtures you use does not matter: the show is designed for a row of 7 lights or 4 bars of 20 pixels and is stretched or squeezed to fit what you own, so 3 lights or 10 lights both look right.

| Show | Allowed kinds |
| --- | --- |
| `rows` | `light`, `head`, `beams`, `pixels` |
| `grid` | `bar`, `head` |

## Fixture profiles

Every profile has:

- `name`: a label.
- `kind`: one of the kinds below.
- `channels`: how many DMX channels the fixture uses **in the mode you run it in**. Many fixtures have several modes (6 channel, 12 channel) and the channel chart is different for each.
- `fixed` (optional): channels to hold at a constant value, like `"fixed": { "6": 0, "7": 255 }`. Use it for macro, program, reset or speed channels you want to stay put.
- `notes` (optional): anything you want to remember.

Channel numbers are the fixture's own, counting from 1. The app adds the rig's `address` for you.

### `light`: a par, wash or flood with color channels

```
{
  "name": "RGB par, 6 channel",
  "kind": "light",
  "channels": 6,
  "map": { "dimmer": 1, "red": 2, "green": 3, "blue": 4, "white": 5 },
  "strobe": { "channel": 6, "min": 10, "max": 255 },
  "fixed": {}
}
```

`red`, `green`, `blue` are required. `dimmer` and `white` are optional. Without a `dimmer`, brightness is done by scaling the colors. `strobe` is optional: `min` and `max` are the channel values for slowest and fastest flash. Without one, the show flickers the light itself.

### `head`: a moving head

```
{
  "name": "Moving head, 12 channel",
  "kind": "head",
  "channels": 12,
  "map": { "pan": 1, "tilt": 2, "speed": 3, "red": 6, "green": 7, "blue": 8, "white": 9 },
  "dimmer": { "channel": 4, "min": 1, "max": 255 },
  "strobe": { "channel": 5, "min": 10, "max": 255 }
}
```

Only `pan` is required. `tilt`, `speed` (the pan/tilt speed channel) and the colors are optional; give red, green and blue together or not at all. A head with a color wheel instead of RGB can leave the colors out and use `fixed` to pick a color. `dimmer` and `strobe` have a `channel` and the value range the fixture uses for them.

Many heads put dimmer and strobe on **one** channel (for example 8 to 134 dimmer, 135 to 239 strobe). Give both the same `channel` and non-overlapping `min`/`max`.

Which way is pan "left"? If the head swings the wrong way, use the Reverse head pan / Reverse head tilt buttons on the control page, not the profile.

### `beams`: a bar of fixed-color beams on tilting arms

```
{
  "name": "Beam bar",
  "kind": "beams",
  "channels": 10,
  "tilt": [1, 2],
  "master": 3,
  "strobe": { "channel": 4, "min": 10, "max": 255 },
  "beams": [
    { "channel": 5, "color": [255, 0, 0] },
    { "channel": 6, "color": [0, 255, 0] },
    { "channel": 7, "color": [0, 0, 255] },
    { "channel": 8, "color": [255, 255, 255] }
  ]
}
```

`tilt` is the two tilt channels, one per arm. `beams` is a list with one entry per beam: its dimmer channel and the color of its lamp. The list must have an even number of beams (2 to 32): the first half are arm 1, the second half are arm 2. `master` and `strobe` are optional.

### `pixels`: a panel of RGB cells in rows

```
{
  "name": "Pixel panel",
  "kind": "pixels",
  "channels": 56,
  "rows": [
    { "rgb": 1,  "count": 8 },
    { "rgb": 25, "count": 8, "mirror": true }
  ],
  "white": { "start": 49, "count": 8 }
}
```

Each row is a run of RGB cells, 3 channels per cell, starting at channel `rgb`. `count` is the number of cells. `mirror` flips a row's direction. `white` is an optional run of single-channel white cells. `dimmer` is an optional master channel. There is no hardware strobe for this kind, the show flashes the cells itself.

### `bar`: a pixel bar (grid show)

```
{
  "name": "Pixel bar, 20 pixels",
  "kind": "bar",
  "channels": 62,
  "dimmer": 1,
  "pixels": { "start": 2, "count": 20, "order": "rgb" },
  "strobe": { "channel": 62, "min": 10, "max": 255 }
}
```

`pixels.start` is the channel of the first pixel's first color, `count` the pixel number (up to 170), and `order` the color order: `"rgb"`, `"grb"`, `"bgr"` and so on. `dimmer` and `strobe` are optional.

The grid show draws on a virtual wall of 4 bars of 20 pixels. If you own a different number of bars or pixels, it is scaled to fit. Moving heads in a grid rig get a generic routine: they aim at the middle of what is lit and nod on the beat.

## Checking your work

1. Start the app and watch for an error message. Fix what it says and start again.
2. On the control page open **Tools**, then **Fixture test**. It lights one fixture at a time on its own address, and a guided run goes through each fixture in turn. If the wrong light answers, the address is wrong. If the right light shows the wrong color, the channel numbers in the profile are wrong.
3. `npm test` still passes (it checks the example rigs and the shows, not your files).

## Sharing a profile

If you got a fixture working, please send it in: see [CONTRIBUTING.md](../CONTRIBUTING.md).
