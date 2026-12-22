#!/usr/bin/env python3
"""
Read the NACON Pro Compact over USB and print button presses.

It does not create a gamepad and does not send any input to the Mac or to
games. It only opens the USB device, sends the short "start" packet the
controller needs before it reports anything, and prints what comes back.

Setup (once):
    brew install libusb
    python3 -m pip install pyusb

Run:
    python3 read_controller.py          # print button / stick changes
    python3 read_controller.py --raw    # also print every packet in hex
    python3 read_controller.py --info   # print the USB layout and exit

Stop with Ctrl+C. Quit GeForce NOW and any other controller tool first:
only one program can hold the controller at a time.
"""

import argparse
import struct
import sys
import time

try:
    import usb.core
    import usb.util
    import usb.backend.libusb1
except ImportError:
    sys.exit("pyusb is missing. Install it with:  python3 -m pip install pyusb")

VENDOR_ID = 0x3285   # NACON
PRODUCT_ID = 0x0618  # Pro Compact (as shown in System Information > USB)

# Places where libusb usually lives on a Mac (Homebrew, conda).
LIBUSB_PATHS = [
    "/opt/homebrew/lib/libusb-1.0.dylib",
    "/usr/local/lib/libusb-1.0.dylib",
    "/opt/homebrew/opt/libusb/lib/libusb-1.0.dylib",
]

# --- Xbox One / Series protocol ("GIP") -------------------------------------
GIP_POWER_ON = bytes([0x05, 0x20, 0x00, 0x01, 0x00])
# Extra packets some third-party pads want before they start reporting.
GIP_LED_ON = bytes([0x0A, 0x20, 0x00, 0x03, 0x00, 0x01, 0x14])
GIP_AUTH_DONE = bytes([0x06, 0x20, 0x00, 0x02, 0x01, 0x00])

GIP_BUTTONS = [  # (byte index in packet, bit mask, name)
    (4, 0x04, "Menu"), (4, 0x08, "View"),
    (4, 0x10, "A"), (4, 0x20, "B"), (4, 0x40, "X"), (4, 0x80, "Y"),
    (5, 0x01, "D-pad Up"), (5, 0x02, "D-pad Down"),
    (5, 0x04, "D-pad Left"), (5, 0x08, "D-pad Right"),
    (5, 0x10, "LB"), (5, 0x20, "RB"),
    (5, 0x40, "Left stick click"), (5, 0x80, "Right stick click"),
]

# --- Xbox 360 protocol ("XInput"), in case the pad uses that instead --------
X360_BUTTONS = [
    (2, 0x01, "D-pad Up"), (2, 0x02, "D-pad Down"),
    (2, 0x04, "D-pad Left"), (2, 0x08, "D-pad Right"),
    (2, 0x10, "Start"), (2, 0x20, "Back"),
    (2, 0x40, "Left stick click"), (2, 0x80, "Right stick click"),
    (3, 0x01, "LB"), (3, 0x02, "RB"), (3, 0x04, "Guide"),
    (3, 0x10, "A"), (3, 0x20, "B"), (3, 0x40, "X"), (3, 0x80, "Y"),
]

STICK_STEP = 6000    # print a stick only when it moved this much (of 32767)
TRIGGER_STEP = 0.10  # print a trigger only when it moved this much (of 1.0)


def hexdump(data):
    return " ".join(f"{b:02x}" for b in data)


def find_device():
    """Find the controller, trying the default libusb and then known paths."""
    backends = [None]
    for path in LIBUSB_PATHS:
        backend = usb.backend.libusb1.get_backend(find_library=lambda _n, p=path: p)
        if backend is not None:
            backends.append(backend)

    last_error = None
    for backend in backends:
        try:
            dev = usb.core.find(idVendor=VENDOR_ID, idProduct=PRODUCT_ID, backend=backend)
        except usb.core.NoBackendError as err:
            last_error = err
            continue
        if dev is not None:
            return dev
        last_error = None  # a backend worked, the device is just absent

    if last_error is not None:
        sys.exit("libusb was not found. Install it with:  brew install libusb")
    sys.exit(
        f"Controller {VENDOR_ID:04x}:{PRODUCT_ID:04x} not found. "
        "Check that it is plugged in and listed in System Information > USB."
    )


def configure(dev):
    """macOS may leave the device unconfigured, so select configuration 1."""
    try:
        dev.get_active_configuration()
    except usb.core.USBError:
        dev.set_configuration()
    return dev.get_active_configuration()


def print_layout(dev, cfg):
    print(f"Device  {dev.idVendor:04x}:{dev.idProduct:04x}  "
          f"class 0x{dev.bDeviceClass:02x}")
    for intf in cfg:
        print(f"  Interface {intf.bInterfaceNumber} alt {intf.bAlternateSetting}: "
              f"class 0x{intf.bInterfaceClass:02x} "
              f"subclass 0x{intf.bInterfaceSubClass:02x} "
              f"protocol 0x{intf.bInterfaceProtocol:02x}")
        for ep in intf:
            direction = "IN " if usb.util.endpoint_direction(ep.bEndpointAddress) \
                == usb.util.ENDPOINT_IN else "OUT"
            kind = {1: "isochronous", 2: "bulk", 3: "interrupt"}.get(
                usb.util.endpoint_type(ep.bmAttributes), "control")
            print(f"    Endpoint 0x{ep.bEndpointAddress:02x}  {direction}  {kind}  "
                  f"max {ep.wMaxPacketSize} bytes")


def pick_endpoints(cfg):
    """Use the first interface that has an interrupt IN endpoint."""
    for intf in cfg:
        ep_in = ep_out = None
        for ep in intf:
            if usb.util.endpoint_type(ep.bmAttributes) != usb.util.ENDPOINT_TYPE_INTR:
                continue
            if usb.util.endpoint_direction(ep.bEndpointAddress) == usb.util.ENDPOINT_IN:
                ep_in = ep_in or ep
            else:
                ep_out = ep_out or ep
        if ep_in is not None:
            return intf, ep_in, ep_out
    sys.exit("No interrupt IN endpoint found. Run with --info and share the output.")


class Printer:
    """Remembers the last state and prints only what changed."""

    def __init__(self):
        self.buttons = {}
        self.axes = {}

    def button(self, name, pressed):
        if self.buttons.get(name, False) != pressed:
            self.buttons[name] = pressed
            print(f"{name:<18} {'pressed' if pressed else 'released'}")

    def axis(self, name, value, step, fmt):
        last = self.axes.get(name)
        at_rest = abs(value) < step
        if last is None:
            self.axes[name] = value
            return
        if abs(value - last) >= step or (at_rest and abs(last) >= step):
            self.axes[name] = value
            print(f"{name:<18} {fmt(value)}")


def parse_gip_input(data, out):
    if len(data) < 18:
        return
    for index, mask, name in GIP_BUTTONS:
        out.button(name, bool(data[index] & mask))
    lt, rt, lx, ly, rx, ry = struct.unpack_from("<HHhhhh", data, 6)
    pct = lambda v: f"{v * 100:.0f}%"
    out.axis("LT", lt / 1023, TRIGGER_STEP, pct)
    out.axis("RT", rt / 1023, TRIGGER_STEP, pct)
    for name, value in (("Left stick X", lx), ("Left stick Y", ly),
                        ("Right stick X", rx), ("Right stick Y", ry)):
        out.axis(name, value, STICK_STEP, lambda v: f"{v:+d}")


def parse_x360_input(data, out):
    if len(data) < 14:
        return
    for index, mask, name in X360_BUTTONS:
        out.button(name, bool(data[index] & mask))
    lt, rt = data[4], data[5]
    lx, ly, rx, ry = struct.unpack_from("<hhhh", data, 6)
    pct = lambda v: f"{v * 100:.0f}%"
    out.axis("LT", lt / 255, TRIGGER_STEP, pct)
    out.axis("RT", rt / 255, TRIGGER_STEP, pct)
    for name, value in (("Left stick X", lx), ("Left stick Y", ly),
                        ("Right stick X", rx), ("Right stick Y", ry)):
        out.axis(name, value, STICK_STEP, lambda v: f"{v:+d}")


def main():
    parser = argparse.ArgumentParser(description="Print NACON Pro Compact button presses.")
    parser.add_argument("--raw", action="store_true", help="print every packet in hex")
    parser.add_argument("--info", action="store_true", help="print the USB layout and exit")
    args = parser.parse_args()

    dev = find_device()
    try:
        cfg = configure(dev)
    except usb.core.USBError as err:
        sys.exit(f"Could not open the controller ({err}). "
                 "Quit GeForce NOW and other controller tools, replug, and retry.")

    print_layout(dev, cfg)
    if args.info:
        return

    intf, ep_in, ep_out = pick_endpoints(cfg)
    is_x360 = intf.bInterfaceSubClass == 0x5D
    protocol = "Xbox 360 (XInput)" if is_x360 else "Xbox One/Series (GIP)"
    print(f"\nUsing interface {intf.bInterfaceNumber}, protocol guess: {protocol}")

    try:
        usb.util.claim_interface(dev, intf.bInterfaceNumber)
    except usb.core.USBError as err:
        sys.exit(f"Could not claim the controller ({err}). "
                 "Another program is probably using it.")

    def send(packet, label):
        if ep_out is None:
            return
        try:
            ep_out.write(packet, timeout=500)
            if args.raw:
                print(f"-> {label}: {hexdump(packet)}")
        except usb.core.USBError as err:
            print(f"Could not send {label}: {err}")

    if not is_x360:
        send(GIP_POWER_ON, "power on")

    print("Listening. Press buttons on the controller (Ctrl+C to stop).\n")
    out = Printer()
    started = time.monotonic()
    got_input = False
    sent_extra = False
    unknown_seen = set()

    try:
        while True:
            try:
                data = bytes(ep_in.read(ep_in.wMaxPacketSize, timeout=500))
            except usb.core.USBTimeoutError:
                data = b""
            except usb.core.USBError as err:
                if getattr(err, "errno", None) in (60, 110):  # timeout on some builds
                    data = b""
                else:
                    print(f"\nUSB error: {err}. The controller may have disconnected.")
                    break

            if data:
                if args.raw:
                    print(f"<- {hexdump(data)}")
                kind = data[0]
                if is_x360:
                    if kind == 0x00:
                        got_input = True
                        parse_x360_input(data, out)
                elif kind == 0x20:                      # buttons, triggers, sticks
                    got_input = True
                    parse_gip_input(data, out)
                elif kind == 0x07 and len(data) >= 5:   # Xbox (guide) button
                    got_input = True
                    out.button("Xbox button", bool(data[4] & 0x01))
                    if data[1] & 0x10:                  # the pad wants an acknowledgement
                        send(bytes([0x01, 0x20, data[2], 0x09, 0x00, 0x07, 0x20,
                                    data[4], 0x00, 0x00, 0x00, 0x00, 0x00]), "ack")
                elif kind == 0x02:                      # the pad announcing itself
                    send(GIP_POWER_ON, "power on")
                elif kind not in (0x01, 0x03) and kind not in unknown_seen:
                    unknown_seen.add(kind)
                    print(f"(packet type 0x{kind:02x}: {hexdump(data)})")

            # No input after 3 seconds: try the extra start packets once.
            if (not is_x360 and not got_input and not sent_extra
                    and time.monotonic() - started > 3):
                sent_extra = True
                print("No input yet, sending the extra start packets...")
                send(GIP_POWER_ON, "power on")
                send(GIP_LED_ON, "LED on")
                send(GIP_AUTH_DONE, "auth done")
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        try:
            usb.util.release_interface(dev, intf.bInterfaceNumber)
        except usb.core.USBError:
            pass
        usb.util.dispose_resources(dev)


if __name__ == "__main__":
    main()
