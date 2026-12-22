// Runs inside the game page itself. Makes the controller appear through the
// browser's standard gamepad API, which is what GeForce NOW reads.
(() => {
  const TAG = "__naconPadBridge";
  const ID = "Xbox 360 Controller (XInput STANDARD GAMEPAD)";
  const original = Navigator.prototype.getGamepads;

  let connected = false; // the bridge has a controller: getGamepads() shows it
  let announced = false; // "gamepadconnected" has been sent to the page
  let buttons = new Array(17).fill(0);
  let axes = [0, 0, 0, 0];
  let timestamp = performance.now();

  const rumble = {
    type: "dual-rumble",
    effects: ["dual-rumble"],
    playEffect: () => Promise.resolve("complete"),
    reset: () => Promise.resolve("complete"),
  };

  function snapshot() {
    return {
      id: ID,
      index: 0,
      connected,
      mapping: "standard",
      timestamp,
      axes: axes.slice(),
      buttons: buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })),
      vibrationActuator: rumble,
      hapticActuators: [],
    };
  }

  function announce(type) {
    const event = new Event(type);
    Object.defineProperty(event, "gamepad", { value: snapshot() });
    window.dispatchEvent(event);
  }

  Object.defineProperty(Navigator.prototype, "getGamepads", {
    configurable: true,
    writable: true,
    value: function getGamepads() {
      if (!connected) return original.call(this);
      return [snapshot(), null, null, null];
    },
  });

  window.addEventListener(TAG, (event) => {
    const state = JSON.parse(event.detail);
    if (state.connected) {
      buttons = state.buttons;
      axes = state.axes;
      timestamp = performance.now();
      // getGamepads() shows the pad at once, so a game that starts streaming
      // finds it without waiting for a button. The event waits for the first
      // button press: by then the page is listening for it.
      connected = true;
      if (!announced && buttons.some((v) => v > 0.5)) {
        announced = true;
        announce("gamepadconnected");
      }
    } else if (connected) {
      connected = false;
      if (announced) {
        announced = false;
        announce("gamepaddisconnected");
      }
    }
  });
})();
