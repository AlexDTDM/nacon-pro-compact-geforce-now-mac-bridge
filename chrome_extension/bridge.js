// Reads the controller with WebUSB and sends its state to the game tabs.

const VENDOR_ID = 0x3285; // NACON

const GIP_POWER_ON = new Uint8Array([0x05, 0x20, 0x00, 0x01, 0x00]);
const GIP_LED_ON = new Uint8Array([0x0a, 0x20, 0x00, 0x03, 0x00, 0x01, 0x14]);
const GIP_AUTH_DONE = new Uint8Array([0x06, 0x20, 0x00, 0x02, 0x01, 0x00]);

// Order of the "standard" browser gamepad buttons.
const NAMES = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu",
  "L3", "R3", "Up", "Down", "Left", "Right", "Xbox"];

const state = { connected: false, buttons: new Array(17).fill(0), axes: [0, 0, 0, 0] };
const ports = new Set();
let device = null;
let reading = false;

const $ = (id) => document.getElementById(id);

function log(text) {
  const el = $("log");
  el.textContent += text + "\n";
  el.scrollTop = el.scrollHeight;
}

function broadcast() {
  for (const port of ports) {
    try { port.postMessage(state); } catch (e) { ports.delete(port); }
  }
}

function render() {
  $("status").textContent = state.connected ? "Connected" : "Not connected";
  $("tabs").textContent = String(ports.size);
  $("pressed").textContent = NAMES.filter((_, i) => state.buttons[i] > 0.5).join("  ");
  $("axes").textContent = state.connected
    ? `L ${state.axes[0].toFixed(1)},${state.axes[1].toFixed(1)}  R ${state.axes[2].toFixed(1)},${state.axes[3].toFixed(1)}`
    : "-";
}

// Game tabs connect here (see relay.js).
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "nacon-pad") return;
  ports.add(port);
  port.onDisconnect.addListener(() => { ports.delete(port); render(); });
  port.postMessage(state);
  render();
});

const axis = (v) => Math.max(-1, Math.min(1, v / 32767));

// Xbox One / Series report (type 0x20).
function parseGip(d) {
  if (d.byteLength < 18) return;
  const b4 = d.getUint8(4), b5 = d.getUint8(5), s = state.buttons;
  s[0] = b4 & 0x10 ? 1 : 0;  // A
  s[1] = b4 & 0x20 ? 1 : 0;  // B
  s[2] = b4 & 0x40 ? 1 : 0;  // X
  s[3] = b4 & 0x80 ? 1 : 0;  // Y
  s[4] = b5 & 0x10 ? 1 : 0;  // LB
  s[5] = b5 & 0x20 ? 1 : 0;  // RB
  s[6] = Math.min(1, d.getUint16(6, true) / 1023);  // LT
  s[7] = Math.min(1, d.getUint16(8, true) / 1023);  // RT
  s[8] = b4 & 0x08 ? 1 : 0;  // View
  s[9] = b4 & 0x04 ? 1 : 0;  // Menu
  s[10] = b5 & 0x40 ? 1 : 0; // left stick click
  s[11] = b5 & 0x80 ? 1 : 0; // right stick click
  s[12] = b5 & 0x01 ? 1 : 0; // d-pad up
  s[13] = b5 & 0x02 ? 1 : 0; // d-pad down
  s[14] = b5 & 0x04 ? 1 : 0; // d-pad left
  s[15] = b5 & 0x08 ? 1 : 0; // d-pad right
  // The browser standard has "up" as negative, the pad has it positive.
  state.axes[0] = axis(d.getInt16(10, true));
  state.axes[1] = -axis(d.getInt16(12, true));
  state.axes[2] = axis(d.getInt16(14, true));
  state.axes[3] = -axis(d.getInt16(16, true));
}

// Xbox 360 report (type 0x00), in case the pad uses the older protocol.
function parseX360(d) {
  if (d.byteLength < 14) return;
  const b2 = d.getUint8(2), b3 = d.getUint8(3), s = state.buttons;
  s[0] = b3 & 0x10 ? 1 : 0;
  s[1] = b3 & 0x20 ? 1 : 0;
  s[2] = b3 & 0x40 ? 1 : 0;
  s[3] = b3 & 0x80 ? 1 : 0;
  s[4] = b3 & 0x01 ? 1 : 0;
  s[5] = b3 & 0x02 ? 1 : 0;
  s[6] = d.getUint8(4) / 255;
  s[7] = d.getUint8(5) / 255;
  s[8] = b2 & 0x20 ? 1 : 0;
  s[9] = b2 & 0x10 ? 1 : 0;
  s[10] = b2 & 0x40 ? 1 : 0;
  s[11] = b2 & 0x80 ? 1 : 0;
  s[12] = b2 & 0x01 ? 1 : 0;
  s[13] = b2 & 0x02 ? 1 : 0;
  s[14] = b2 & 0x04 ? 1 : 0;
  s[15] = b2 & 0x08 ? 1 : 0;
  s[16] = b3 & 0x04 ? 1 : 0;
  state.axes[0] = axis(d.getInt16(6, true));
  state.axes[1] = -axis(d.getInt16(8, true));
  state.axes[2] = axis(d.getInt16(10, true));
  state.axes[3] = -axis(d.getInt16(12, true));
}

function findEndpoints(dev) {
  for (const intf of dev.configuration.interfaces) {
    const alt = intf.alternates[0];
    const epIn = alt.endpoints.find((e) => e.type === "interrupt" && e.direction === "in");
    const epOut = alt.endpoints.find((e) => e.type === "interrupt" && e.direction === "out");
    if (epIn) return { intf, alt, epIn, epOut };
  }
  return null;
}

async function start(dev) {
  if (reading) return;
  reading = true;
  device = dev;
  try {
    await dev.open();
    if (dev.configuration === null) await dev.selectConfiguration(1);
    const found = findEndpoints(dev);
    if (!found) throw new Error("no interrupt IN endpoint on this device");
    const { intf, alt, epIn, epOut } = found;
    await dev.claimInterface(intf.interfaceNumber);

    const isX360 = alt.interfaceSubclass === 0x5d;
    $("protocol").textContent = isX360 ? "Xbox 360 (XInput)" : "Xbox One/Series (GIP)";
    log(`Opened ${dev.productName || "controller"} (${dev.vendorId.toString(16)}:${dev.productId.toString(16)})`);

    const send = async (bytes) => {
      if (!epOut) return;
      try { await dev.transferOut(epOut.endpointNumber, bytes); } catch (e) { log("send failed: " + e.message); }
    };

    if (!isX360) await send(GIP_POWER_ON);

    let gotInput = false;
    if (!isX360) {
      // Some third-party pads want extra start packets before they report.
      setTimeout(async () => {
        if (gotInput || !reading) return;
        log("No input yet, sending the extra start packets...");
        await send(GIP_POWER_ON);
        await send(GIP_LED_ON);
        await send(GIP_AUTH_DONE);
      }, 3000);
    }

    state.connected = true;
    broadcast();
    render();

    while (reading) {
      const result = await dev.transferIn(epIn.endpointNumber, epIn.packetSize);
      const d = result.data;
      if (!d || d.byteLength === 0) continue;
      const kind = d.getUint8(0);
      if (isX360) {
        if (kind !== 0x00) continue;
        parseX360(d);
      } else if (kind === 0x20) {
        parseGip(d);
      } else if (kind === 0x07 && d.byteLength >= 5) {
        state.buttons[16] = d.getUint8(4) & 0x01 ? 1 : 0; // Xbox button
        if (d.getUint8(1) & 0x10) {                       // pad wants an acknowledgement
          await send(new Uint8Array([0x01, 0x20, d.getUint8(2), 0x09, 0x00, 0x07, 0x20,
            d.getUint8(4), 0x00, 0x00, 0x00, 0x00, 0x00]));
        }
      } else if (kind === 0x02) {
        await send(GIP_POWER_ON); // the pad announcing itself
        continue;
      } else {
        continue;
      }
      if (!gotInput) { gotInput = true; log("Receiving input."); }
      broadcast();
      render();
    }
  } catch (e) {
    log("Error: " + e.message);
    if (/access|claim|open/i.test(e.message)) {
      log("Another program may be using the controller (stop the Python script, quit the GeForce NOW app).");
    }
  }
  await stop();
}

async function stop() {
  reading = false;
  state.connected = false;
  state.buttons.fill(0);
  state.axes = [0, 0, 0, 0];
  broadcast();
  render();
  $("protocol").textContent = "-";
  const dev = device;
  device = null;
  if (dev) { try { await dev.close(); } catch (e) { /* already gone */ } }
}

$("connect").addEventListener("click", async () => {
  try {
    const dev = await navigator.usb.requestDevice({ filters: [{ vendorId: VENDOR_ID }] });
    start(dev);
  } catch (e) {
    log(`No controller chosen (${e.name}: ${e.message})`);
  }
});

navigator.usb.addEventListener("connect", (e) => {
  if (e.device.vendorId === VENDOR_ID) { log("Controller plugged in."); start(e.device); }
});

navigator.usb.addEventListener("disconnect", (e) => {
  if (e.device === device) { log("Controller unplugged."); reading = false; }
});

// Reconnect automatically to a controller that was already allowed.
navigator.usb.getDevices().then((devices) => {
  const dev = devices.find((x) => x.vendorId === VENDOR_ID);
  if (dev) start(dev);
  else log("Click \"Connect controller\" and pick the Pro Compact.");
});

render();
