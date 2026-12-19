/** Wires up the toolbar button and the side panel. Everything else happens in the pages. */

import { getSettings } from "./lib/store.js";

const MENU_ID = "open-side-panel";
const warn = (err) => console.warn("[Tabbit Lite]", err);
const openPanel = (tab) => { if (tab) chrome.sidePanel.open({ windowId: tab.windowId }).catch(warn); };

/** Point the toolbar button at the popup or the side panel. The panel only opens on a click when there is no popup. */
async function applyToolbarAction() {
  const panel = (await getSettings()).toolbarAction === "sidepanel";
  await chrome.action.setPopup({ popup: panel ? "" : "app/popup.html" });
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: panel });
}

// Opera GX has no side panel for extensions, so there the button always opens the popup.
if (chrome.sidePanel?.open) {
  chrome.runtime.onStartup.addListener(applyToolbarAction);
  chrome.runtime.onInstalled.addListener(async () => {
    await applyToolbarAction();
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({ id: MENU_ID, title: "Open side panel", contexts: ["action"] });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) applyToolbarAction();
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === MENU_ID) openPanel(tab); });
  // Chrome opens the panel by itself on a click; Brave doesn't always.
  chrome.action.onClicked.addListener(openPanel);
}
