# Nacon Pad Bridge

Use a wired **NACON Pro Compact** controller with **GeForce NOW in Chrome on a
Mac**.

macOS lists this pad under System Information > USB but does not accept it as
a game controller: it never shows up in System Settings > Game Controllers, in
the GeForce NOW app or in browser gamepad testers. This Chrome extension reads
the pad directly over USB and shows it to the GeForce NOW web page as a
standard Xbox gamepad.

No driver, no kernel extension, no `sudo`. Everything runs inside Chrome.

Tested with a NACON Pro Compact (USB `3285:0618`) on an Apple Silicon MacBook
Pro, macOS Sequoia 15.7, Chrome 159, playing on play.geforcenow.com.

This project is not affiliated with NACON, NVIDIA, Microsoft or Google.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `chrome_extension` folder.

## Connect the controller (first time)

1. Plug the controller in. Quit the GeForce NOW desktop app and any other tool
   that reads the controller: only one program can hold it at a time.
2. Click the puzzle-piece icon in Chrome's toolbar, then **Nacon Pad Bridge**.
   The bridge page opens in its own window.
3. Click **Connect controller**, select **Pro Compact** in Chrome's box and
   click **Connect**.
4. Press a button on the pad. Its name appears next to "Pressed".

Chrome remembers the permission. From then on the bridge connects by itself as
soon as you open it.

## Check that it works

Open https://hardwaretester.com/gamepad and press a button. The page should
show an Xbox controller and react to every button, stick and trigger.

## Play

1. Open the bridge (toolbar icon). Wait for "Controller: Connected".
2. Open https://play.geforcenow.com in Chrome and launch your game.
3. While the game is loading, press a button or move a stick.

Keep the bridge tab open while you play. It can stay in the background, behind
the game.

Some games only accept a controller that is present when the game starts, and
some need a setting. Dragon Age: Inquisition, for example, needs
Options > Controls switched to gamepad mode, and only offers that option when
a controller was there at launch. If a game ignores the pad, quit the game,
check that the bridge says "Connected", and launch it again.

## If something does not work

| What you see | What to do |
| --- | --- |
| The pad is not in Chrome's box, or the log says the controller could not be opened | Quit the GeForce NOW desktop app and any script or tool using the pad, unplug and replug it, then click **Connect controller** again. |
| "Game tabs listening" stays at 0 | Reload the game or tester tab. Tabs that were open before the extension was installed or reloaded need a reload. |
| The tester works but the game ignores the pad | See the note about games above: the pad must be connected before the game starts. |
| You reloaded or updated the extension | The bridge tab closes. Open it again from the toolbar icon and reload the game tab. |
| Developer mode or Load unpacked is not available | Chrome is managed by your organisation and blocks unpacked extensions. This extension cannot be used there. |

The log box at the bottom of the bridge page shows what happened, including
Chrome's own error message when a connection fails.

## Limits

- Chrome only. It does not make the pad work in the GeForce NOW desktop app or
  in other Mac games.
- No vibration.
- It only runs on play.geforcenow.com and hardwaretester.com. To use it on
  another site, add the site to `matches` in `chrome_extension/manifest.json`.
- Only tested with the Pro Compact. Other NACON pads are offered in Chrome's
  box too, but may not speak the same protocol.
- While the bridge is connected, the page sees this pad only. Other gamepads
  are hidden from it.

## How it works

The pad speaks the Xbox One/Series USB protocol ("GIP"). It stays silent until
it receives a short start packet, then sends a report each time a button,
stick or trigger changes.

- `bridge.html` / `bridge.js`: the bridge page. Opens the pad with WebUSB,
  sends the start packet and decodes the reports.
- `relay.js`: runs in the game tab and receives the pad's state from the
  bridge page.
- `inject.js`: runs inside the game page itself. Replaces
  `navigator.getGamepads()` so the page reads the pad as a standard-mapping
  Xbox gamepad, and sends the `gamepadconnected` event on the first button
  press.
- `background.js`: opens the bridge page when the toolbar icon is clicked.

The extension asks for no permissions and sends nothing over the network.

## Test script (optional)

`read_controller.py` reads the pad in the Terminal with Python instead of
Chrome. It is useful to check that the pad can be read at all, or to look at
the raw packets of a different controller.

    brew install libusb
    python3 -m pip install pyusb

    python3 read_controller.py          # print button and stick changes
    python3 read_controller.py --raw    # also print every packet in hex
    python3 read_controller.py --info   # print the USB layout and exit

Stop it with Ctrl+C before using the extension.

## License

MIT. See [LICENSE](LICENSE).
