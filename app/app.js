/** The list of groups: the popup and the side panel both run this page. */

import * as store from "../lib/store.js";
import { GROUP_COLORS, COLOR_HEX } from "../lib/constants.js";
import { hostOf, escapeHtml as esc, isSaveableUrl, tabCount } from "../lib/format.js";

const svg = (d, size = 16, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  chevron: '<path d="M9 18l6-6-6-6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  look: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
};

document.body.insertAdjacentHTML("afterbegin", `
  <main class="page" id="main">
    <div class="head">
      <label class="search">${svg(ICON.look, 12)}<input type="search" id="search" placeholder="Search tabs" aria-label="Search tabs" autocomplete="off" /></label>
      <button type="button" class="ib" data-do="settings" title="Settings" aria-label="Settings">${svg(ICON.settings, 15)}</button>
      <button type="button" class="new" id="new" data-do="new" title="New group" aria-label="New group">${svg(ICON.plus, 14)}New group</button>
    </div>
    <div class="list" id="list"></div>
  </main>
  <form class="page form" id="form" hidden>
    <div class="form-head"><button type="button" class="ib" data-do="back" title="Back" aria-label="Back">${svg(ICON.back)}</button><h1>New group</h1></div>
    <div class="form-body">
      <label class="lab" for="f-name">Name</label>
      <input class="in" id="f-name" placeholder="e.g. Research" autocomplete="off" />
      <div class="lab">Colour</div>
      <div id="f-colors"></div>
      <div class="lab"><span>Tabs open in this window</span><button type="button" data-do="all" id="f-all"></button></div>
      <div id="f-tabs"></div>
    </div>
    <div class="form-foot"><button class="save" id="f-save"></button></div>
  </form>
  <div class="menu" id="menu" hidden></div>
  <div class="toast" id="toast" role="status" hidden></div>`);

const $ = (id) => document.getElementById(id);
const list = $("list"), menu = $("menu"), toast = $("toast"), form = $("form");

/** @type {store.Group[]} */
let groups = [];
let query = "";
/** Id of the group whose menu is open, or whose name is being edited. */
let menuFor = null, renaming = null;
/** The new group form while it shows. @type {{color: string, tabs: chrome.tabs.Tab[], picked: Set<number>}|null} */
let draft = null;
/** Groups left open. Kept between visits, and shared by the popup and the side panel. */
const openIds = new Set(JSON.parse(localStorage.getItem("open") ?? "[]"));

const groupOf = (id) => groups.find((g) => g.id === id);

function setOpen(id, open) {
  open ? openIds.add(id) : openIds.delete(id);
  localStorage.setItem("open", JSON.stringify([...openIds].filter(groupOf)));
}

// ---- Drawing -------------------------------------------------------------------

/** The browser's own copy of a site's icon, so nothing is asked of the site. */
const favicon = (url) => `<img class="fav" alt="" draggable="false" src="${esc(chrome.runtime.getURL(`/_favicon/?size=32&pageUrl=${encodeURIComponent(url)}`))}" data-letter="${esc((hostOf(url)[0] ?? "?").toUpperCase())}" />`;

const colorDots = (picked) => `<div class="dots" role="group" aria-label="Colour">${GROUP_COLORS.map((c) => `<button type="button" class="dot" data-do="color" data-color="${c.key}" style="--g:${c.hex}" title="${c.label}" aria-label="${c.label}" aria-pressed="${c.key === picked}"></button>`).join("")}</div>`;

const tabHtml = (t, name) => `
  <div class="tab" data-t="${esc(t.id)}" draggable="true">
    <button type="button" class="open" data-do="open" data-key="t${esc(t.id)}" title="${esc(t.title)}\n${esc(t.url)}">${favicon(t.url)}<span class="title">${esc(t.title)}</span><span class="host">${esc(hostOf(t.url))}</span></button>
    <button type="button" class="ib" data-do="remove" data-key="x${esc(t.id)}" title="Remove" aria-label="Remove ${esc(t.title)} from ${name}">${svg(ICON.x, 14)}</button>
  </div>`;

function groupHtml(g) {
  const open = !!query.trim() || openIds.has(g.id), name = esc(g.name), id = esc(g.id);
  const label = renaming === g.id
    ? `<input class="rename" id="rename" value="${name}" aria-label="Group name" autocomplete="off" />`
    : `<button type="button" class="fold" data-do="fold" data-key="f${id}" aria-expanded="${open}" aria-label="${name}, ${tabCount(g.tabs.length)}" title="${name}">${svg(ICON.chevron, 10, "chev")}<span class="sw"></span><span class="name">${name}</span><span class="count">${g.tabs.length}</span></button>`;
  return `
  <section class="block" data-g="${id}" style="--g:${COLOR_HEX[g.color]}">
    <div class="group" ${renaming === g.id ? "" : 'draggable="true"'}>${label}
      <button type="button" class="ib add" data-do="add" data-key="a${id}" title="Add this tab" aria-label="Add this tab to ${name}">${svg(ICON.plus)}</button>
      <button type="button" class="ib" data-do="menu" data-key="m${id}" title="More" aria-label="More for ${name}" aria-expanded="${menuFor === g.id}">${svg(ICON.more)}</button>
    </div>
    ${open ? g.tabs.map((t) => tabHtml(t, name)).join("") || '<p class="none">No tabs yet</p>' : ""}
  </section>`;
}

function drawList() {
  const key = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const top = list.scrollTop;
  list.innerHTML = store.filterGroups(groups, query).map(groupHtml).join("") || (query.trim()
    ? '<p class="empty">Nothing matches.</p>'
    : '<p class="empty"><strong>No groups yet</strong>Choose New group to put the tabs in this window away for later.</p>');
  list.scrollTop = top;
  // Its row may be gone (a delete): then Undo takes over, here or once say() shows it.
  if (key) (focusKey(key) ?? toast.querySelector("button"))?.focus({ preventScroll: true });
}

const focusKey = (key) => list.querySelector(`[data-key="${CSS.escape(key)}"]`);

/** Read what is saved and redraw, unless that would pull the row out from under a rename, a drag or a click. */
async function refresh() {
  groups = await store.getGroups();
  if (renaming && groupOf(renaming)) return;
  renaming = null;
  if (pressed) redrawDue = true;
  else if (!drag) drawList();
}

// A click only counts if its button is still there when the mouse comes up.
let pressed = false, redrawDue = false;
document.addEventListener("pointerdown", () => { pressed = true; }, true);
for (const end of ["pointerup", "pointercancel"]) {
  document.addEventListener(end, () => setTimeout(() => {
    pressed = false;
    if (redrawDue) { redrawDue = false; refresh(); }
  }), true);
}

// A site with no icon the browser can find gets its first letter instead.
document.addEventListener("error", (e) => {
  if (!e.target.matches?.("img.fav")) return;
  const letter = Object.assign(document.createElement("span"), { className: "fav", textContent: e.target.dataset.letter });
  e.target.replaceWith(letter);
}, true);

// ---- Messages ------------------------------------------------------------------

let toastTimer;
function hideToast() {
  // Still being read or about to be used.
  if (toast.matches(":hover, :has(:focus-visible)")) { toastTimer = setTimeout(hideToast, 2000); return; }
  toast.hidden = true;
  toast.replaceChildren();
}

/** Say what happened, with Undo when it can be taken back. */
function say(text, undo = null) {
  clearTimeout(toastTimer);
  toast.innerHTML = `<span>${esc(text)}</span>${undo ? '<button type="button">Undo</button>' : ""}`;
  toast.hidden = false;
  toast.querySelector("button")?.addEventListener("click", () => {
    clearTimeout(toastTimer);
    toast.hidden = true;
    attempt(undo);
  });
  // The button that was pressed may have gone with its row.
  if (undo && document.activeElement === document.body) toast.querySelector("button").focus();
  toastTimer = setTimeout(hideToast, 6000);
}

/** Run a change, and say so if it couldn't be saved. */
async function attempt(fn) {
  try { return await fn(); }
  catch (err) { console.warn("[Tabbit Lite]", err); say("That change couldn't be saved."); return null; }
}

// ---- Opening, adding, removing -------------------------------------------------

async function openTabs(tabs, { background = false } = {}) {
  const made = [];
  let failed = null;
  for (const t of tabs) {
    // In the background first: the popup closes as soon as another tab shows, and would drop the rest.
    try { made.push(await chrome.tabs.create({ url: t.url, active: false })); }
    catch (err) { console.warn("[Tabbit Lite]", err); failed ??= t; }
  }
  if (failed) {
    say(failed.url.startsWith("file:")
      ? "Local files need “Allow access to file URLs” turned on for Tabbit Lite on your browser's extensions page."
      : `Couldn't open “${failed.title}”.`);
  } else if (made.length && !background) await chrome.tabs.update(made[0].id, { active: true });
}

async function addCurrentTab(group) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !isSaveableUrl(tab.url)) { say("This page can't be saved."); return; }
  const saved = store.makeTab(tab);
  if (await attempt(() => store.addTabs(group.id, [saved]))) say(`Added to “${group.name}”`, () => store.removeTab(group.id, saved.id));
}

async function removeTab(group, tabId) {
  const gone = await attempt(() => store.removeTab(group.id, tabId));
  if (gone) say(`Removed “${gone.tab.title}”`, () => store.addTabs(group.id, [gone.tab], gone.index));
}

async function deleteGroup(group) {
  const gone = await attempt(() => store.deleteGroup(group.id));
  if (gone) say(`Deleted “${gone.group.name}”`, () => store.insertGroup(gone.group, gone.index));
}

/** Move a group one place up (-1) or down (1). */
function stepGroup(id, by) {
  const at = groups.findIndex((g) => g.id === id);
  if (!groups[at + by]) return;
  attempt(() => store.moveGroup(id, groups[by < 0 ? at - 1 : at + 2]?.id ?? null));
}

/** Move a tab one place up or down in its group. */
function stepTab(group, tabId, by) {
  const at = group.tabs.findIndex((t) => t.id === tabId);
  if (!group.tabs[at + by]) return;
  attempt(() => store.moveTab(tabId, group.id, group.id, group.tabs[by < 0 ? at - 1 : at + 2]?.id ?? null));
}

// ---- Group menu ----------------------------------------------------------------

function openMenu(group, button) {
  menuFor = group.id;
  button.setAttribute("aria-expanded", "true");
  const at = groups.indexOf(group), n = group.tabs.length;
  const item = (act, text, extra = "") => `<button type="button" class="item" data-do="${act}" ${extra}>${text}</button>`;
  menu.innerHTML = `${item("add", "Add this tab")}${item("openall", n ? `Open all ${n === 1 ? "" : n}` : "Open all", n ? "" : "disabled")}${item("rename", "Rename")}<hr />${colorDots(group.color)}<hr />${item("up", "Move up", at ? "" : "disabled")}${item("down", "Move down", at < groups.length - 1 ? "" : "disabled")}<hr />${item("delete", "Delete group", 'data-danger')}`;
  menu.hidden = false;
  const below = button.getBoundingClientRect().bottom + 2;
  menu.style.top = `${Math.max(8, Math.min(below, innerHeight - menu.offsetHeight - 8))}px`;
  menu.querySelector("button").focus();
}

/** Close the menu, giving the keyboard back to the button it came from. */
function closeMenu() {
  if (!menuFor) return;
  const button = focusKey(`m${menuFor}`);
  const hadFocus = menu.contains(document.activeElement);
  menuFor = null;
  menu.hidden = true;
  button?.setAttribute("aria-expanded", "false");
  if (hadFocus) button?.focus({ preventScroll: true });
}

// ---- Renaming ------------------------------------------------------------------

function startRename(id) {
  renaming = id;
  drawList();
  $("rename").focus();
  $("rename").select();
}

async function endRename(save) {
  if (!renaming) return;
  const id = renaming, name = $("rename").value.trim();
  const byKey = document.activeElement === $("rename");
  renaming = null;
  if (save && name && name !== groupOf(id)?.name) await attempt(() => store.updateGroup(id, { name }));
  await refresh();
  if (byKey) focusKey(`f${id}`)?.focus({ preventScroll: true });
}

// ---- New group -----------------------------------------------------------------

async function saveableTabs() {
  return (await chrome.tabs.query({ currentWindow: true })).filter((t) => isSaveableUrl(t.url));
}

async function openForm() {
  const tabs = await saveableTabs();
  draft = { color: "blue", tabs, picked: new Set(tabs.filter((t) => !t.pinned).map((t) => t.id)) };
  $("main").hidden = true;
  form.hidden = false;
  $("f-name").value = "";
  drawForm();
  $("f-name").focus();
}

function closeForm() {
  draft = null;
  form.hidden = true;
  $("main").hidden = false;
  drawList();
  $("new").focus();
}

function drawForm() {
  $("f-colors").innerHTML = colorDots(draft.color);
  $("f-tabs").innerHTML = draft.tabs.map((t) => `<label class="pick" title="${esc(t.title)}"><input type="checkbox" class="check" data-pick="${t.id}" ${draft.picked.has(t.id) ? "checked" : ""} />${favicon(t.url)}<span class="title">${esc(t.title)}</span></label>`).join("") || '<p class="none" style="padding-left:0">No pages here that can be saved.</p>';
  drawCount();
}

/** The button says what it will do, closing included. */
function drawCount() {
  const n = draft.picked.size;
  $("f-save").disabled = !n;
  $("f-save").textContent = n ? `Save and close ${tabCount(n)}` : "Pick at least one tab";
  $("f-all").hidden = !draft.tabs.length;
  $("f-all").textContent = n === draft.tabs.length ? "Select none" : "Select all";
}

/** Tabs opened, closed or browsed on while the form shows: keep its list true. */
async function refreshForm() {
  if (!draft) return;
  const tabs = await saveableTabs();
  if (!draft) return;
  const shown = (list) => JSON.stringify(list.map((t) => [t.id, t.url, t.title]));
  if (shown(tabs) === shown(draft.tabs)) return;
  draft.tabs = tabs;
  draft.picked = new Set(tabs.map((t) => t.id).filter((id) => draft.picked.has(id)));
  const focused = document.activeElement.dataset?.pick;
  drawForm();
  if (focused) form.querySelector(`[data-pick="${focused}"]`)?.focus();
}

async function saveForm() {
  if (!draft?.picked.size) return;
  $("f-save").disabled = true; // a second press would save it twice
  // As they are now, not as first listed: a tab may have moved on since.
  const picked = (await saveableTabs()).filter((t) => draft.picked.has(t.id));
  const name = $("f-name").value.trim() || "Untitled group";
  let group;
  try { group = await store.createGroup({ name, color: draft.color, tabs: picked.map(store.makeTab) }); }
  catch (err) {
    console.warn("[Tabbit Lite]", err);
    say("The group couldn't be saved, so no tabs were closed.");
    drawCount();
    return;
  }
  groups = await store.getGroups();
  setOpen(group.id, true);
  closeForm();
  say(`Saved “${name}”`);
  // Closing every tab would close the window too.
  const all = await chrome.tabs.query({ currentWindow: true });
  if (picked.length === all.length) await chrome.tabs.create({});
  for (const t of picked) chrome.tabs.remove(t.id).catch(() => {}); // already closed by hand
}

// ---- Dragging ------------------------------------------------------------------

/** What is being dragged, and where it would land. @type {{tabId?: string, groupId: string, drop?: Function}|null} */
let drag = null;
const DROP = ["drop-before", "drop-after", "drop-in"];

function clearMark() {
  list.querySelectorAll(DROP.map((c) => `.${c}`).join()).forEach((el) => el.classList.remove(...DROP));
  list.querySelector(".mark")?.remove();
}

/** Show a line before or after a row, or fill the row to mean "into this". */
function showMark(el, cls) {
  if (el.classList.contains(cls)) return;
  clearMark();
  el.classList.add(cls);
  if (cls !== "drop-in") el.insertAdjacentHTML("beforeend", '<i class="mark"></i>');
}

/** The id of the row after this one, for a drop below it; null means the end. */
const nextId = (items, id) => items[items.findIndex((x) => x.id === id) + 1]?.id ?? null;

function dragOver(e) {
  const block = e.target.closest?.(".block");
  if (!drag || !block) return;
  e.preventDefault();
  const to = groupOf(block.dataset.g);
  if (!to) return;
  const inTopHalf = (el) => { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; };
  const { tabId, groupId } = drag;
  if (!tabId) {
    const before = inTopHalf(block);
    showMark(block, before ? "drop-before" : "drop-after");
    const beforeId = before ? to.id : nextId(groups, to.id);
    drag.drop = () => store.moveGroup(groupId, beforeId);
    return;
  }
  const row = e.target.closest(".tab");
  if (row) {
    const before = inTopHalf(row);
    showMark(row, before ? "drop-before" : "drop-after");
    const beforeId = before ? row.dataset.t : nextId(to.tabs, row.dataset.t);
    drag.drop = () => store.moveTab(tabId, groupId, to.id, beforeId);
    return;
  }
  // On the name: an open group takes it first, just below. A folded one takes it last.
  const first = openIds.has(to.id) ? to.tabs[0]?.id ?? null : null;
  showMark(block.querySelector(".group"), "drop-in");
  drag.drop = async () => {
    const moved = await store.moveTab(tabId, groupId, to.id, first);
    if (moved && groupId !== to.id) say(`Moved to “${to.name}”`);
  };
}

list.addEventListener("dragstart", (e) => {
  const row = e.target.closest(".tab, .group"), group = groupOf(row?.closest(".block").dataset.g);
  // A search hides rows, so "between these two" would be a guess.
  if (!group || query.trim()) { e.preventDefault(); return; }
  closeMenu();
  const tab = group.tabs.find((t) => t.id === row.dataset.t);
  drag = { groupId: group.id, tabId: tab?.id };
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", tab?.url ?? group.name);
  const faded = tab ? row : row.closest(".block");
  setTimeout(() => faded.classList.add("is-dragging")); // a tick later, or the picture under the pointer fades too
});
list.addEventListener("dragover", dragOver);
list.addEventListener("dragleave", (e) => { if (drag && !list.contains(e.relatedTarget)) { clearMark(); drag.drop = null; } });
list.addEventListener("drop", (e) => { if (drag) { e.preventDefault(); drag.dropped = true; } });
// Moved here and not on drop: redrawing removes the dragged row, and then the drag never ends.
list.addEventListener("dragend", async () => {
  const { drop, dropped } = drag ?? {};
  drag = null;
  clearMark();
  if (dropped && drop) await attempt(drop);
  refresh();
});

// ---- Clicks and keys -----------------------------------------------------------

function act(button, e) {
  const what = button.dataset.do;
  const block = button.closest(".block");
  const group = groupOf(block ? block.dataset.g : menuFor);
  const tabId = button.closest(".tab")?.dataset.t;
  const wasOpen = menuFor;
  closeMenu();
  if (what === "settings") return chrome.runtime.openOptionsPage();
  if (what === "new") return openForm();
  if (what === "back") return closeForm();
  if (what === "all") {
    draft.picked = new Set(draft.picked.size === draft.tabs.length ? [] : draft.tabs.map((t) => t.id));
    return drawForm();
  }
  if (what === "color" && draft) {
    draft.color = button.dataset.color;
    drawForm();
    return form.querySelector(`[data-color="${draft.color}"]`).focus();
  }
  if (!group) return;
  if (what === "fold" && !query.trim()) { setOpen(group.id, !openIds.has(group.id)); drawList(); }
  if (what === "menu" && wasOpen !== group.id) openMenu(group, button);
  if (what === "open") openTabs(group.tabs.filter((t) => t.id === tabId), { background: e.ctrlKey || e.metaKey || e.button === 1 });
  if (what === "openall") openTabs(group.tabs);
  if (what === "add") addCurrentTab(group);
  if (what === "remove") removeTab(group, tabId);
  if (what === "rename") startRename(group.id);
  if (what === "color") attempt(() => store.updateGroup(group.id, { color: button.dataset.color }));
  if (what === "up") stepGroup(group.id, -1);
  if (what === "down") stepGroup(group.id, 1);
  if (what === "delete") deleteGroup(group);
}

document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-do]");
  if (button) act(button, e);
  else if (!menu.contains(e.target)) closeMenu();
});
// Middle click opens a tab in the background, as on a link.
list.addEventListener("auxclick", (e) => {
  const button = e.button === 1 && e.target.closest('[data-do="open"]');
  if (button) act(button, e);
});
list.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
list.addEventListener("scroll", () => { if (!menu.contains(document.activeElement)) closeMenu(); });
list.addEventListener("focusout", (e) => { if (e.target.id === "rename") endRename(true); });

document.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.target.id === "rename") {
    if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); endRename(e.key === "Enter"); }
    return;
  }
  if (e.key === "Escape") {
    // Only when there is something to step back from; otherwise Escape closes the popup as usual.
    if (menuFor) { e.preventDefault(); closeMenu(); }
    else if (draft) { e.preventDefault(); closeForm(); }
    else if (query) { e.preventDefault(); $("search").value = query = ""; drawList(); }
    return;
  }
  const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!by) return;
  if (menuFor) {
    e.preventDefault();
    const items = [...menu.querySelectorAll("button:enabled")];
    items.at((items.indexOf(document.activeElement) + by) % items.length).focus();
  } else if (e.altKey && !query.trim()) {
    const row = e.target.closest(".tab, .group"), group = groupOf(row?.closest(".block")?.dataset.g);
    if (!group) return;
    e.preventDefault();
    row.dataset.t ? stepTab(group, row.dataset.t, by) : stepGroup(group.id, by);
  }
});

$("search").addEventListener("input", (e) => { query = e.target.value; closeMenu(); drawList(); });
form.addEventListener("submit", (e) => { e.preventDefault(); saveForm(); });
form.addEventListener("change", (e) => {
  const id = Number(e.target.dataset.pick);
  if (!id) return;
  e.target.checked ? draft.picked.add(id) : draft.picked.delete(id);
  drawCount();
});

chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.groups) refresh(); });
for (const event of ["onCreated", "onRemoved", "onUpdated", "onMoved"]) chrome.tabs[event].addListener(refreshForm);

refresh();
