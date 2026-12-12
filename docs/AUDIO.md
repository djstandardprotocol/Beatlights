# Audio input

Beat Lights listens to a stereo signal with `arecord` (ALSA) and works out bass, mids and highs from it 60 times a second. Everything is set in the `audio` part of `config/config.json`. Every setting is optional.

```
{
  "audio": {
    "device": "hw:USB",
    "channels": 2,
    "format": "S16_LE",
    "rate": 48000,
    "left": 1,
    "right": 2
  }
}
```

| Setting | Meaning | Default |
| --- | --- | --- |
| `device` | The ALSA device to record from. `default` is whatever the system picks. `hw:NAME` picks a sound card by its name. | `default` |
| `channels` | How many channels the device records. Some USB mixers expose 4, 8 or more. | `2` |
| `format` | Sample format: `S16_LE`, `S24_3LE` or `S32_LE`. The device supports specific ones. | `S16_LE` |
| `rate` | Sample rate | `48000` |
| `left`, `right` | Which two channels (counting from 1) to listen to | `1`, `2` |
| `setup` | Commands to run before recording, each a list of words, like `[["amixer", "-c", "USB", "sset", "Input", "Rec"]]` | none |
| `playSilence` | Play silence into the sound card while running. A few devices only deliver audio while something is playing. | `false` |
| `label` | The name shown in the page's warning, like "the mixer's USB input" | `the audio input` |

## Finding the right values

```
sh scripts/list-audio.sh
```

lists each sound card that can record, then the formats, channel counts and rates it supports. Use `hw:NAME` where `NAME` is the word after `card N:`. Pick a `format` and `channels` from what it lists.

## Which channels?

Most USB sound cards: `channels` 2, `left` 1, `right` 2.

Mixers with a USB sound card that has many channels send the booth, master or record-out signal on one pair of them. Your mixer's manual lists the USB channels. Set `channels` to the number the device has and `left` and `right` to that pair. Some mixers choose which signal goes to which USB pair with a switch on the mixer or a control in `alsamixer`; use `setup` to set it at start-up.

## Troubleshooting

- The page says the audio input is silent or gone: check `journalctl -u beatlights -n 30`. `arecord` prints the exact error, such as "Sample format non available", which means the `format` is wrong for that device.
- Test by hand: `arecord -D hw:NAME -c 2 -f S16_LE -r 48000 -d 3 /tmp/test.wav` should record without errors.
- The lights move but look unrelated to the music: you probably picked a silent pair of channels. Try other `left` and `right` values.
- Another program using the sound card blocks recording on some devices. Stop it first.

## Works for others

If your mixer works, please add its `config.json` here: see [CONTRIBUTING.md](../CONTRIBUTING.md).
