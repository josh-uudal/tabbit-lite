/**
 * Everything that is saved. No other file touches the stored groups.
 *
 * @typedef {{id: string, url: string, title: string, favIconUrl: string, addedAt: number}} Tab
 * @typedef {{id: string, name: string, color: string, createdAt: number, tabs: Tab[]}} Group
 */

import { COLOR_HEX, DEFAULT_SETTINGS } from "./constants.js";
import { isSaveableUrl } from "./format.js";

let chain = Promise.resolve();
/**
 * Run one read-change-write at a time. Without this the popup and the side
 * panel can both read the old list, and the second write undoes the first.
 * Web Locks covers every page of the extension; the chain is for the tests.
 */
function locked(fn) {
  if (globalThis.navigator?.locks) return navigator.locks.request("tabbit-lite", fn);
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

/** @returns {Promise<Group[]>} Every group, in the order shown. */
export async function getGroups() {
  return (await chrome.storage.local.get("groups")).groups ?? [];
}

/**
 * Change the list. `fn` edits it in place and returns the result, or null when
 * there was nothing to do, which skips the write.
 */
function change(fn) {
  return locked(async () => {
    const groups = await getGroups();
    const result = fn(groups);
    if (result !== null) await chrome.storage.local.set({ groups });
    return result;
  });
}

const placeOf = (list, id) => list.findIndex((x) => x.id === id);

/** Build a saved tab from an open browser tab. */
export function makeTab({ url, title, favIconUrl }) {
  return { id: crypto.randomUUID(), url, title: title || url, favIconUrl: favIconUrl || "", addedAt: Date.now() };
}

/** Save a new group, at the top. */
export function createGroup({ name, color, tabs }) {
  const group = { id: crypto.randomUUID(), name, color, createdAt: Date.now(), tabs };
  return change((groups) => { groups.unshift(group); return group; });
}

/** Rename or recolour a group. */
export function updateGroup(id, patch) {
  return change((groups) => {
    const g = groups.find((x) => x.id === id);
    return g ? Object.assign(g, patch) : null;
  });
}

/** Put tabs into a group, at the end or at `index`. Ones already there are skipped. */
export function addTabs(groupId, tabs, index = Infinity) {
  return change((groups) => {
    const g = groups.find((x) => x.id === groupId);
    const fresh = g ? tabs.filter((t) => placeOf(g.tabs, t.id) === -1) : [];
    if (!fresh.length) return null;
    g.tabs.splice(index, 0, ...fresh);
    return g;
  });
}

/** Take a tab out. Returns what `addTabs` needs to put it back. */
export function removeTab(groupId, tabId) {
  return change((groups) => {
    const g = groups.find((x) => x.id === groupId);
    const index = g ? placeOf(g.tabs, tabId) : -1;
    return index === -1 ? null : { tab: g.tabs.splice(index, 1)[0], index };
  });
}

/** Delete a group. Returns what `insertGroup` needs to put it back. */
export function deleteGroup(id) {
  return change((groups) => {
    const index = placeOf(groups, id);
    return index === -1 ? null : { group: groups.splice(index, 1)[0], index };
  });
}

/** Put a deleted group back where it was. */
export function insertGroup(group, index) {
  return change((groups) => {
    if (placeOf(groups, group.id) !== -1) return null;
    groups.splice(index, 0, group);
    return group;
  });
}

/** Put `item` before the one with id `beforeId`, or at the end. */
function place(list, item, beforeId) {
  const at = beforeId === null ? -1 : placeOf(list, beforeId);
  list.splice(at === -1 ? list.length : at, 0, item);
}

/** Move a group before another, or to the end when `beforeId` is null. */
export function moveGroup(id, beforeId) {
  return change((groups) => {
    const index = placeOf(groups, id);
    if (index === -1 || id === beforeId) return null;
    const [group] = groups.splice(index, 1);
    place(groups, group, beforeId);
    return group;
  });
}

/** Move a tab before another one, or to the end of a group when `beforeTabId` is null. */
export function moveTab(tabId, fromId, toId, beforeTabId) {
  return change((groups) => {
    const from = groups.find((g) => g.id === fromId);
    const to = groups.find((g) => g.id === toId);
    const index = from && to ? placeOf(from.tabs, tabId) : -1;
    if (index === -1 || tabId === beforeTabId) return null;
    const [tab] = from.tabs.splice(index, 1);
    place(to.tabs, tab, beforeTabId);
    return tab;
  });
}

/** Groups matching a search. One found by name keeps all its tabs, others only the tabs that match. */
export function filterGroups(groups, query) {
  const q = query.trim().toLowerCase();
  if (!q) return groups;
  const hit = (text) => text.toLowerCase().includes(q);
  return groups
    .map((g) => (hit(g.name) ? g : { ...g, tabs: g.tabs.filter((t) => hit(t.title) || hit(t.url)) }))
    .filter((g) => g.tabs.length || hit(g.name));
}

/** The saved settings, with defaults for anything missing. */
export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await chrome.storage.local.get("settings")).settings };
}

export function updateSettings(patch) {
  return locked(async () => chrome.storage.local.set({ settings: { ...(await getSettings()), ...patch } }));
}

const BACKUP_KIND = "tabbit-backup";
/**
 * Put on every exported id and taken off on import. Tabbit replaces a group
 * that has the same id, so a group that came from Tabbit would otherwise go
 * back and wipe the original's deadline and notes.
 */
const EXPORT_PREFIX = "lite-";
const toExport = (id) => EXPORT_PREFIX + id;
const toImport = (id) => (typeof id === "string" && id.replace(EXPORT_PREFIX, "")) || crypto.randomUUID();

/** A backup file's contents, in Tabbit's format. The extra fields are ones Tabbit expects. */
export async function exportData() {
  const [groups, settings] = await Promise.all([getGroups(), getSettings()]);
  return {
    kind: BACKUP_KIND, version: 1, exportedAt: Date.now(), settings,
    groups: groups.map((g) => ({
      ...g, id: toExport(g.id), deadline: null, reminderMode: "consistency", reminderCount: 0,
      tabs: g.tabs.map((t) => ({ ...t, id: toExport(t.id), previewKey: null })),
    })),
  };
}

const text = (value, fallback) => (typeof value === "string" && value.trim() ? value : fallback);
const time = (value) => (Number.isFinite(value) ? value : Date.now());

/** One group from a backup, keeping only what Tabbit Lite uses. */
function cleanGroup(g) {
  const tabs = Array.isArray(g.tabs) ? g.tabs : [];
  return {
    id: toImport(g.id),
    name: text(g.name, "Untitled group"),
    color: Object.hasOwn(COLOR_HEX, g.color) ? g.color : "blue",
    createdAt: time(g.createdAt),
    tabs: tabs.filter((t) => typeof t?.url === "string" && isSaveableUrl(t.url)).map((t) => ({
      id: toImport(t.id), url: t.url, title: text(t.title, t.url), favIconUrl: text(t.favIconUrl, ""), addedAt: time(t.addedAt),
    })),
  };
}

/**
 * Add a Tabbit or Tabbit Lite backup to what is here. Nothing is removed or
 * renamed: a group that is already here only gains tabs that are nowhere in
 * the list yet.
 * @returns {Promise<{imported: number}>} How many groups the file held.
 */
export async function importData(payload) {
  if (payload?.kind !== BACKUP_KIND || !Array.isArray(payload.groups)) throw new Error("That isn't a Tabbit backup file.");
  const incoming = payload.groups.filter((g) => g && typeof g === "object").map(cleanGroup);
  await change((groups) => {
    const here = new Set(groups.flatMap((g) => g.tabs.map((t) => t.id)));
    for (const g of incoming) {
      const fresh = g.tabs.filter((t) => !here.has(t.id) && here.add(t.id));
      const old = groups.find((x) => x.id === g.id);
      if (old) old.tabs.push(...fresh);
      else groups.push({ ...g, tabs: fresh });
    }
    return groups;
  });
  const { theme, toolbarAction } = payload.settings ?? {};
  await updateSettings({
    ...(["dark", "light"].includes(theme) && { theme }),
    ...(["popup", "sidepanel"].includes(toolbarAction) && { toolbarAction }),
  });
  return { imported: incoming.length };
}
