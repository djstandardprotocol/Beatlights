#!/bin/sh
# Shows what the Pi can record from, so you can fill in "audio" in config/config.json.
#     sh scripts/list-audio.sh
command -v arecord >/dev/null || { echo "Install alsa-utils first:  sudo apt-get install alsa-utils"; exit 1; }
echo "== Sound cards that can record =="
arecord -l
echo
echo "Each card shows as  card N: NAME [Description], device M.  In config.json use:"
echo '  "device": "hw:NAME"        (or "hw:N,M" if two cards share a name)'
echo
for card in $(arecord -l | sed -n 's/^card [0-9]*: \([^ ]*\) .*/\1/p' | sort -u); do
  echo "== What $card supports =="
  # arecord prints the accepted formats, channel counts and rates, then stops
  timeout 2 arecord -D "hw:$card" --dump-hw-params -d 1 /dev/null 2>&1 | grep -E '^(FORMAT|CHANNELS|RATE):' || echo "  (could not read it: another program may be using it)"
  echo
done
echo "Pick a format from the FORMAT line (S16_LE, S24_3LE or S32_LE) and a CHANNELS count."
echo '"left" and "right" are the two channels to listen to (counting from 1). On a stereo input they are 1 and 2.'
echo 'USB mixers with many channels send the booth or record-out signal on one pair: check your mixer manual.'
