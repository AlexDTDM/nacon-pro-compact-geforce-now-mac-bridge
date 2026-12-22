// Runs in the game page (isolated from its scripts). Passes controller state
// from the bridge window to inject.js.
(() => {
  const TAG = "__naconPadBridge";

  // A private event, not window.postMessage: the game page's own "message"
  // listeners would otherwise run for every controller report.
  function forward(state) {
    window.dispatchEvent(new CustomEvent(TAG, { detail: JSON.stringify(state) }));
  }

  function connect() {
    let port;
    try {
      port = chrome.runtime.connect({ name: "nacon-pad" });
    } catch (e) {
      return; // the extension was reloaded: this page needs a refresh
    }
    port.onMessage.addListener(forward);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError; // bridge window not open yet
      forward({ connected: false, buttons: [], axes: [] });
      setTimeout(connect, 2000);
    });
  }

  connect();
})();
