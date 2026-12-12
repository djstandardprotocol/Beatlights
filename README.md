# Beat Lights

Turns the audio from your mixer into a live DMX light show, and puts the controls on your phone.

Plug a USB DMX interface into a Raspberry Pi, feed it the mixer's audio, tell it which lights you own, and the show follows the music: colors, movement, strobes and drops. No internet needed at the gig. The Pi can make its own Wi-Fi network, so a phone is all you need to run it.

- **Bring your own lights.** Each fixture model is a small JSON file that says which DMX channel does what. A rig file says which fixtures you own and their DMX addresses. Nothing about any particular fixture is built in.
- **Bring your own mixer.** Anything Linux can record from works: a USB mixer, a USB audio interface, a line-in dongle.
- **Two shows.** *Lights in a row* (pars, washes, moving heads, beam bars, pixel panels hung across a stage) and *Pixel bars* (LED pixel bars side by side, plus an optional moving head).
- **Control page.** Effects, color palettes, sliders, strobe on/off, a live preview of the room, and a fixture test page for checking addresses.
- **Offline.** Runs entirely on the Pi.

> Status: built and tested on a Raspberry Pi with a SoundSwitch Micro. The test suite runs without hardware, but only the setup the author uses has been tried on real lights. Please open an issue if something does not work on yours.

## What you need

| Part | Notes |
| --- | --- |
| Raspberry Pi 3 or newer (or another Debian-based Linux computer) | Raspberry Pi OS Bookworm or newer. The Wi-Fi hotspot needs NetworkManager, which that OS has. |
| A USB DMX interface | Today the only driver is the **SoundSwitch Micro** (`"soundswitch-micro"`). More drivers are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). |
| An audio source Linux can record from | A USB mixer, a USB sound card, and so on. See [docs/AUDIO.md](docs/AUDIO.md). |
| DMX lights and cables | |
| A phone or laptop | For the control page. |

## Install

On the Pi, with internet access:

```
git clone https://github.com/djstandardprotocol/Beatlights.git
cd beatlights
sudo sh install.sh
```

Then open `http://<your-pi-name>.local:8080` on a phone or computer on the same network. The installer prints the exact address.

The first time, you see a demo rig, not your lights. Set up your mixer and lights next.

## Try it with no lights

You can run the app on any Linux computer, or a Pi with nothing plugged in, to see the control page. The page shows a banner that says what is missing.

```
node src/server.js
```

To run it with no DMX interface and no audio hardware at all, create `config/config.json` containing `{ "dmx": { "driver": "none" } }`.

## Set up your mixer

Run:

```
sh scripts/list-audio.sh
```

It lists the sound cards and what each supports. Put the result in `config/config.json`:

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

Then restart: `sudo systemctl restart beatlights`. [docs/AUDIO.md](docs/AUDIO.md) explains every setting, including mixers that send the signal on a pair of channels out of many.

## Add your lights

1. Find your fixture's manual and its DMX channel chart for the mode you run it in.
2. Copy the closest `fixtures/template-*.json` to `config/fixtures/my-fixture.json` and edit the channels.
3. Copy `examples/rigs/demo-rows.json` (or `demo-grid.json`) to `config/rigs/my-rig.json`. List your fixtures, their profile file names (without `.json`) and their DMX addresses.
4. Restart the app. Mistakes are reported in plain words ("Wash L: address 510 runs past channel 512").
5. Open the **Tools** section on the control page and use the fixture test to check each light answers to its own address.

Full details with every setting: [docs/FIXTURES.md](docs/FIXTURES.md). You can keep several rigs, for example one for home and one for gigs, and switch between them on the control page.

## Take it on the road (own Wi-Fi network)

```
sudo sh scripts/wifi-hotspot.sh
```

It asks for a network name and a password and saves them on the Pi only. Then the control page has a **Developer / Deployment** switch: Developer joins your home Wi-Fi, Deployment makes the Pi's own network. Details and recovery steps: [docs/WIFI.md](docs/WIFI.md).

## Updating

```
cd Beatlights
git pull
sudo systemctl restart beatlights
```

Your `config/` folder is never touched by updates.

## Tests

```
npm test
```

Runs the profile checks, a stress test of the shows against many fixture layouts, a channel safety test, a server test that uses fake audio and a fake USB device, and (if Playwright is installed) a browser test of the control page. None of it needs hardware.

## Credits and license

MIT, see [LICENSE](LICENSE). The SoundSwitch Micro USB protocol comes from [jloops412/qlcplus-soundswitch-integration](https://github.com/jloops412/qlcplus-soundswitch-integration) (Apache 2.0), see [NOTICE](NOTICE). Not affiliated with any hardware maker.
