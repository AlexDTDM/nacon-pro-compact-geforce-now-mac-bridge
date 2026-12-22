// Clicking the extension icon opens the bridge window (or focuses it).
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("bridge.html");
  const open = await chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [url] });
  if (open.length > 0 && open[0].windowId !== undefined) {
    chrome.windows.update(open[0].windowId, { focused: true });
    return;
  }
  // A normal window, not a "popup" one, so Chrome's device chooser has an
  // address bar to attach to, as in any tab.
  chrome.windows.create({ url, type: "normal", width: 480, height: 700 });
});
