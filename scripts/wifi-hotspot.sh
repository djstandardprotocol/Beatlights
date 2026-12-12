#!/bin/sh
# Gives the Pi its own Wi-Fi network for gigs, with no router needed. Run once, at home, while the Pi is online:
#     sudo sh scripts/wifi-hotspot.sh
# It asks for a network name and password. The password is kept by NetworkManager on the Pi and is never written
# into this folder.
#     sudo sh scripts/wifi-hotspot.sh test     switch to the hotspot for 5 minutes, then reboot back to normal Wi-Fi
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || exec sudo sh "$0" "$@"
IFACE=${IFACE:-wlan0}
CONF=/etc/beatlights-wifi.conf
[ -r "$CONF" ] && . "$CONF"
NAME=${AP_NAME:-BeatLights}

if [ "$1" = "test" ]; then
  nmcli -g connection.id connection show "$NAME" >/dev/null 2>&1 || { echo "Run  sudo sh scripts/wifi-hotspot.sh  first."; exit 1; }
  systemctl stop beatlights-wifi-test.timer 2>/dev/null || true
  systemd-run --quiet --on-active=5min --unit=beatlights-wifi-test systemctl reboot
  systemd-run --quiet --on-active=5s nmcli connection up "$NAME"
  echo
  echo "In 5 seconds your SSH window will freeze. That is expected."
  echo "1. On your phone, join the Wi-Fi network $NAME"
  echo "2. Open  http://10.42.0.1:8080"
  echo "The Pi reboots in 5 minutes and goes back to your normal Wi-Fi."
  exit 0
fi

command -v nmcli >/dev/null || { echo "NetworkManager is missing on this Pi. This script needs Raspberry Pi OS Bookworm or newer."; exit 1; }
dpkg -s dnsmasq-base >/dev/null 2>&1 || { apt-get update; apt-get install -y dnsmasq-base; }

printf 'Name for the Pi'"'"'s own Wi-Fi network [%s]: ' "$NAME"
read -r ANSWER
[ -n "$ANSWER" ] && NAME=$ANSWER
while :; do
  printf 'Pick a password for the %s network (8 to 63 characters, hidden as you type): ' "$NAME"
  stty -echo 2>/dev/null || true
  read -r PASS
  stty echo 2>/dev/null || true
  echo
  [ ${#PASS} -ge 8 ] && [ ${#PASS} -le 63 ] && break
  echo "That needs to be 8 to 63 characters."
done

nmcli connection delete "$NAME" >/dev/null 2>&1 || true
# 5 GHz, so it stays out of the way of 2.4 GHz wireless DMX
nmcli connection add type wifi ifname "$IFACE" con-name "$NAME" ssid "$NAME" \
  connection.autoconnect no connection.autoconnect-priority -50 \
  802-11-wireless.mode ap 802-11-wireless.band a 802-11-wireless.channel 36 802-11-wireless.powersave 2 \
  ipv4.method shared ipv4.addresses 10.42.0.1/24 ipv6.method disabled \
  wifi-sec.key-mgmt wpa-psk wifi-sec.proto rsn wifi-sec.pairwise ccmp wifi-sec.group ccmp wifi-sec.pmf 1 \
  wifi-sec.psk "$PASS"

printf 'AP_NAME=%s\nIFACE=%s\n' "$NAME" "$IFACE" > "$CONF"
chmod 644 "$CONF"
install -m 755 "$HERE/beatlights-wifi" /usr/local/bin/beatlights-wifi
install -m 755 "$HERE/beatlights-netmode" /usr/local/sbin/beatlights-netmode
[ -f /etc/beatlights-netmode ] || echo dev > /etc/beatlights-netmode

USER_NAME=${SUDO_USER:-$(logname 2>/dev/null || echo pi)}
RULE=/etc/sudoers.d/beatlights-net
printf '%s ALL=(root) NOPASSWD: /usr/local/sbin/beatlights-netmode dev, /usr/local/sbin/beatlights-netmode deploy\n' "$USER_NAME" > "$RULE"
chmod 440 "$RULE"
visudo -cf "$RULE" >/dev/null || { rm -f "$RULE"; echo "Could not set up the Developer/Deployment switch (the hotspot itself is fine)."; }

printf '%s\n' '[Unit]' 'Description=Choose home Wi-Fi or the hotspot at boot' 'After=NetworkManager.service' '' \
  '[Service]' 'ExecStart=/usr/local/bin/beatlights-wifi' '' '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/beatlights-wifi.service
systemctl daemon-reload
systemctl enable beatlights-wifi
echo
echo "DONE. Network name: $NAME"
echo "The Pi starts in Developer mode: it joins your home Wi-Fi, and makes $NAME only if home is out of range."
echo "Switch modes from the Network section on the control page. Deployment mode always makes $NAME."
echo "Try it now with:  sudo sh scripts/wifi-hotspot.sh test"
