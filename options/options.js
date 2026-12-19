/** The settings page: theme, what the toolbar button opens, and backup. */

import { getSettings, updateSettings, exportData, importData } from "../lib/store.js";

const $ = (id) => document.getElementById(id);
const say = (text) => { $("status").textContent = text; };

/** Two buttons of which one is on. Arrow keys move between them, as radio buttons do. */
function wireChoice(id) {
  const buttons = [...$(id).children];
  const pick = (button) => updateSettings({ [id]: button.dataset.value }).catch(() => say("That setting couldn't be saved."));
  buttons.forEach((button, i) => {
    button.addEventListener("click", () => pick(button));
    button.addEventListener("keydown", (e) => {
      if (!/^Arrow/.test(e.key)) return;
      e.preventDefault();
      const other = buttons[1 - i];
      other.focus();
      pick(other);
    });
  });
  return (value) => buttons.forEach((button) => {
    const on = button.dataset.value === value;
    button.setAttribute("aria-checked", on);
    button.tabIndex = on ? 0 : -1;
  });
}

const show = { theme: wireChoice("theme"), toolbarAction: wireChoice("toolbarAction") };
async function refresh() {
  const settings = await getSettings();
  for (const key in show) show[key](settings[key]);
}
refresh();
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.settings) refresh(); });
$("toolbar-section").hidden = !chrome.sidePanel?.open;

$("export").addEventListener("click", async () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(await exportData(), null, 2)], { type: "application/json" }));
  Object.assign(document.createElement("a"), { href: url, download: `tabbit-lite-backup-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say("Backup exported.");
});

$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  let data = null;
  try { data = JSON.parse(await file.text()); } catch { /* importData refuses null with a clear message */ }
  e.target.value = ""; // so the same file can be picked again
  try {
    const { imported } = await importData(data);
    say(`Imported ${imported} ${imported === 1 ? "group" : "groups"}.`);
  } catch (err) { say(err.message); }
});
