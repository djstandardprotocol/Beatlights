#!/bin/sh
# Installs Beat Lights on a Raspberry Pi or other Debian-based Linux computer. Run it from the folder you downloaded:
#     sudo sh install.sh
# It installs what the app needs, lets it talk to a SoundSwitch Micro USB interface, starts the app at every boot,
# and allows the control page's Shut down button. Run it again any time: it is safe to repeat.
#     sudo sh install.sh --no-service     only install the packages and the USB permission
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || exec sudo sh "$0" "$@"

USER_NAME=${SUDO_USER:-}
if [ -z "$USER_NAME" ] || [ "$USER_NAME" = root ]; then
  echo "Run this as your normal user with sudo (sudo sh install.sh), not while logged in as root."
  exit 1
fi
SERVICE=yes
[ "$1" = "--no-service" ] && SERVICE=no

echo "== 1/5 Installing packages (nodejs, python3-usb, alsa-utils)"
apt-get update
apt-get install -y nodejs python3-usb alsa-utils
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Node.js $NODE_MAJOR is too old: version 18 or newer is needed."
  echo "Raspberry Pi OS Bookworm or newer has it. On older systems see https://nodejs.org/"
  exit 1
fi

echo "== 2/5 Letting $USER_NAME use the USB interface and the sound card"
# the SoundSwitch Micro: vendor 15e4, product 0053
echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="15e4", ATTR{idProduct}=="0053", MODE="0660", GROUP="plugdev"' > /etc/udev/rules.d/50-beatlights-usb.rules
udevadm control --reload-rules
udevadm trigger --subsystem-match=usb --action=add || true
for g in plugdev audio; do
  getent group "$g" >/dev/null && usermod -aG "$g" "$USER_NAME"
done

echo "== 3/5 Setting up your config folder"
mkdir -p "$HERE/config/fixtures" "$HERE/config/rigs"
[ -f "$HERE/config/config.json" ] || cp "$HERE/config.example.json" "$HERE/config/config.json"
chown -R "$USER_NAME" "$HERE/config"

if [ "$SERVICE" = no ]; then
  echo
  echo "DONE (packages and permissions only). Start the app with:  node src/server.js"
  exit 0
fi

echo "== 4/5 Allowing the page's Shut down button"
RULE=/etc/sudoers.d/beatlights-power
printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl poweroff\n' "$USER_NAME" > "$RULE"
chmod 440 "$RULE"
if visudo -cf "$RULE" >/dev/null; then
  echo "Shut down button: ready"
else
  rm -f "$RULE"
  echo "Shut down button: could not be set up (everything else is fine)"
fi

echo "== 5/5 Starting the app now and at every boot"
printf '%s\n' '[Unit]' 'Description=Beat Lights' 'After=sound.target network.target' '' \
  '[Service]' "User=$USER_NAME" "WorkingDirectory=$HERE" "ExecStart=$(command -v node) src/server.js" \
  'Restart=always' 'RestartSec=2' 'KillMode=mixed' '' \
  '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/beatlights.service
systemctl daemon-reload
systemctl enable beatlights
systemctl restart beatlights
sleep 3
echo
if systemctl is-active --quiet beatlights; then
  echo "DONE. Beat Lights is running and will start on every boot."
  echo "Open this on a phone or computer on the same network:  http://$(hostname).local:8080"
  echo "Next: edit config/config.json for your mixer and add your lights (README.md, docs/FIXTURES.md)."
  echo "If you plugged in the USB interface just now, unplug it and plug it back in, then run:  sudo systemctl restart beatlights"
else
  echo "It did not start. Here is why:"
  journalctl -u beatlights -n 15 --no-pager
  exit 1
fi
