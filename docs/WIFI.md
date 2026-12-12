# Wi-Fi: home and gig

At home, the Pi joins your Wi-Fi like any computer, and you reach the page at `http://<pi-name>.local:8080`. At a venue you usually have no network you control, so the Pi can make its own.

## Set it up

At home, while the Pi is online:

```
sudo sh scripts/wifi-hotspot.sh
```

It asks for a **network name** and a **password** (8 to 63 characters). The password is saved by NetworkManager on the Pi. It is never put in this folder, so it cannot end up in a git repo by accident.

The network uses 5 GHz channel 36 so it stays out of the way of 2.4 GHz wireless DMX, and the Pi is always at `http://10.42.0.1:8080` on it. Phones must support 5 GHz Wi-Fi to see it.

Try it without leaving home:

```
sudo sh scripts/wifi-hotspot.sh test
```

Your SSH session freezes. Join the new network on your phone and open `http://10.42.0.1:8080`. After 5 minutes the Pi reboots back to normal.

## Two modes

On the control page, under **Network**, tap **Developer** or **Deployment** (two taps, so you cannot hit it by accident):

| Mode | What the Pi does at boot |
| --- | --- |
| Developer | Joins your home Wi-Fi. If it is not found within 40 seconds, makes its own network instead. |
| Deployment | Makes its own network right away and ignores home Wi-Fi. |

The Network section only appears after you have run `wifi-hotspot.sh`.

## Locked out?

If you cannot reach the Pi because it is in Deployment mode away from the network you made, take the SD card out, put it in any computer, and create an empty file called `dev-mode` on the drive called `bootfs` (the small one that opens). Put the card back in. The next boot is in Developer mode.

## Changing the name or password

Run `sudo sh scripts/wifi-hotspot.sh` again.

## Notes

- Needs NetworkManager (the default on Raspberry Pi OS Bookworm and newer). On older systems or other distributions the hotspot script will not work, but everything else will.
- Not all Wi-Fi chips can make a network and join one at the same time. This setup never needs both at once.
