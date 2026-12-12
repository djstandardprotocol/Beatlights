#!/bin/sh
# Removes the boot service, the USB rule and the Wi-Fi hotspot helpers. Your config folder and this folder are left alone.
#     sudo sh uninstall.sh
[ "$(id -u)" = 0 ] || exec sudo sh "$0" "$@"
systemctl disable --now beatlights 2>/dev/null
systemctl disable --now beatlights-wifi 2>/dev/null
rm -f /etc/systemd/system/beatlights.service /etc/systemd/system/beatlights-wifi.service
rm -f /etc/udev/rules.d/50-beatlights-usb.rules
rm -f /etc/sudoers.d/beatlights-power /etc/sudoers.d/beatlights-net
rm -f /usr/local/bin/beatlights-wifi /usr/local/sbin/beatlights-netmode
rm -f /etc/beatlights-netmode /etc/beatlights-wifi.conf
systemctl daemon-reload
udevadm control --reload-rules
echo "Removed. The hotspot's saved Wi-Fi profile (if you made one) can be deleted with:  nmcli connection delete <name>"
