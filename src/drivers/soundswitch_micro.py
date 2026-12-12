#!/usr/bin/env python3
"""Reads 512-byte DMX frames on stdin and sends them to the SoundSwitch Micro 40 times a second.

USB message format from the Apache-2.0 project github.com/jloops412/qlcplus-soundswitch-integration
"""
import os
import signal
import sys
import threading
import time

import usb.core
import usb.util

OUT = 0x01
BLANK = bytes(512)
latest, stamp, closed = BLANK, 0.0, False


def reader():
    global latest, stamp, closed
    data = b""
    while True:
        chunk = os.read(0, 65536)
        if not chunk:
            closed = True
            return
        data += chunk
        whole = len(data) // 512 * 512
        if whole:
            latest, stamp = data[whole - 512:whole], time.monotonic()  # newest frame only
            data = data[whole:]


def main():
    # Ctrl+C and closing the window reach us too; wait for the app to close stdin so we can black out first
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    dev = usb.core.find(idVendor=0x15E4, idProduct=0x0053)
    if dev is None:
        sys.exit("SoundSwitch interface not found, will keep trying")
    try:
        if dev.is_kernel_driver_active(0):
            dev.detach_kernel_driver(0)
        dev.set_configuration(1)
        usb.util.claim_interface(dev, 0)
        dev.clear_halt(OUT)
    except usb.core.USBError as err:
        sys.exit(f"cannot open the interface ({err}). Has setup.sh been run?")

    def write(data):
        if dev.write(OUT, data, timeout=500) != len(data):
            raise IOError("short write")

    def send(frame):
        write(b"sTRt" + bytes([1, 0, 2, 2, 0, 0]) + frame)

    write(b"sTRt" + bytes([2, 0, 4, 0, 0, 0, 1, 0]))
    write(b"sTRt" + bytes([2, 0, 4, 0, 1, 0, 0xFF, 0xFF]))
    time.sleep(0.2)
    for _ in range(50):
        send(BLANK)
        time.sleep(0.025)
    threading.Thread(target=reader, daemon=True).start()
    print("ready", flush=True)

    try:
        while not closed:
            # if the app freezes, black out instead of holding the last look
            send(latest if time.monotonic() - stamp < 1 else BLANK)
            time.sleep(0.025)
        for _ in range(3):
            send(BLANK)
            time.sleep(0.025)
    except (usb.core.USBError, IOError) as err:
        sys.exit(f"lost the interface ({err}), reconnecting")


if __name__ == "__main__":
    main()
