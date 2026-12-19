/**
 * Saving, undo and backup: the places where a saved tab could get lost.
 * Run with: node --test test/store.test.mjs
 * Storage gets a small delay, as in the real browser: with an instant fake two
 * changes never overlap and a lost one wouldn't show.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

let stored = {};
let full = false;
const wait = () => new Promise((r) => setTimeout(r, 2));
globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => { await wait(); return key in stored ? { [key]: structuredClone(stored[key]) } : {}; },
      set: async (obj) => { await wait(); if (full) throw new Error("QUOTA_BYTES quota exceeded"); Object.assign(stored, structuredClone(obj)); },
    },
  },
};

const S = await import("../lib/store.js");

const tab = (id, url = `https://example.com/${id}`) => ({ id, url, title: `Tab ${id}`, favIconUrl: "", addedAt: 1 });
const group = (id, ...tabs) => ({ id, name: `Group ${id}`, color: "blue", createdAt: 1, tabs: tabs.map((t) => tab(t)) });
/** The list as "a:1,2 b:3", which is all most checks need. */
const shape = async () => (await S.getGroups()).map((g) => `${g.id}:${g.tabs.map((t) => t.id)}`).join(" ");
const backup = (groups, settings) => ({ kind: "tabbit-backup", version: 1, exportedAt: 1, settings, groups });

beforeEach(() => { full = false; stored = { groups: [group("a", "1", "2", "3"), group("b", "4"), group("c")] }; });

test("a new group goes first", async () => {
  const made = await S.createGroup({ name: "New", color: "red", tabs: [tab("9")] });
  assert.equal(await shape(), `${made.id}:9 a:1,2,3 b:4 c:`);
});

test("a save that fails says so and changes nothing", async () => {
  full = true;
  await assert.rejects(S.createGroup({ name: "New", color: "red", tabs: [tab("9")] }));
  full = false;
  assert.equal(await shape(), "a:1,2,3 b:4 c:");
  await S.updateGroup("a", { name: "Still works" });
  assert.equal((await S.getGroups())[0].name, "Still works");
});

test("overlapping changes both stay", async () => {
  await Promise.all([S.updateGroup("a", { name: "Renamed" }), S.updateGroup("a", { color: "pink" }), S.addTabs("a", [tab("9")]), S.removeTab("a", "1")]);
  const [a] = await S.getGroups();
  assert.deepEqual([a.name, a.color, a.tabs.map((t) => t.id)], ["Renamed", "pink", ["2", "3", "9"]]);
});

test("removing a tab can be undone, in its place", async () => {
  const gone = await S.removeTab("a", "2");
  assert.equal(await shape(), "a:1,3 b:4 c:");
  await S.addTabs("a", [gone.tab], gone.index);
  assert.equal(await shape(), "a:1,2,3 b:4 c:");
  await S.addTabs("a", [gone.tab], gone.index); // Undo clicked twice
  assert.equal(await shape(), "a:1,2,3 b:4 c:");
});

test("deleting a group can be undone, and keeps what changed since", async () => {
  const gone = await S.deleteGroup("b");
  await S.addTabs("a", [tab("9")]);
  await S.insertGroup(gone.group, gone.index);
  assert.equal(await shape(), "a:1,2,3,9 b:4 c:");
  await S.insertGroup(gone.group, gone.index);
  assert.equal(await shape(), "a:1,2,3,9 b:4 c:");
});

test("what is already gone is left alone", async () => {
  assert.equal(await S.removeTab("a", "nope"), null);
  assert.equal(await S.deleteGroup("nope"), null);
  assert.equal(await S.updateGroup("nope", { name: "x" }), null);
  assert.equal(await S.addTabs("nope", [tab("9")]), null);
  assert.equal(await shape(), "a:1,2,3 b:4 c:");
});

test("moving groups", async () => {
  await S.moveGroup("c", "a"); assert.equal(await shape(), "c: a:1,2,3 b:4");
  await S.moveGroup("c", null); assert.equal(await shape(), "a:1,2,3 b:4 c:");
  await S.moveGroup("b", "b"); assert.equal(await shape(), "a:1,2,3 b:4 c:");
  await S.moveGroup("a", "deleted-meanwhile"); assert.equal(await shape(), "b:4 c: a:1,2,3");
});

test("moving tabs never drops or doubles one", async () => {
  await S.moveTab("3", "a", "a", "1"); assert.equal(await shape(), "a:3,1,2 b:4 c:");
  await S.moveTab("3", "a", "a", "3"); assert.equal(await shape(), "a:3,1,2 b:4 c:");
  await S.moveTab("3", "a", "a", null); assert.equal(await shape(), "a:1,2,3 b:4 c:");
  await S.moveTab("2", "a", "b", "4"); assert.equal(await shape(), "a:1,3 b:2,4 c:");
  await S.moveTab("2", "b", "c", null); assert.equal(await shape(), "a:1,3 b:4 c:2");
  await S.moveTab("1", "a", "nope", null); assert.equal(await shape(), "a:1,3 b:4 c:2");
});

test("search looks at group names, titles and addresses", async () => {
  const groups = await S.getGroups();
  const found = (q) => S.filterGroups(groups, q).map((g) => `${g.id}:${g.tabs.map((t) => t.id)}`).join(" ");
  assert.equal(found(" GROUP A "), "a:1,2,3");
  assert.equal(found("tab 4"), "b:4");
  assert.equal(found("example.com/2"), "a:2");
  assert.equal(found("zzz"), "");
  assert.equal(found(""), "a:1,2,3 b:4 c:");
});

test("a Tabbit backup comes in without its deadlines, notes and tags, and loses no tab", async () => {
  stored = {};
  const { imported } = await S.importData(backup([
    { ...group("t1", "x", "y"), deadline: 5, tags: ["work"], reminderCount: 3, tabs: [{ ...tab("x"), done: true, note: "n", previewKey: "p" }, tab("y")] },
    { ...group("t2", "z"), archived: true },
  ], { theme: "light", toolbarAction: "sidepanel", boardGroupIds: ["t1"] }));
  assert.equal(imported, 2);
  assert.equal(await shape(), "t1:x,y t2:z");
  const [g] = await S.getGroups();
  assert.deepEqual(Object.keys(g).sort(), ["color", "createdAt", "id", "name", "tabs"]);
  assert.deepEqual(Object.keys(g.tabs[0]).sort(), ["addedAt", "favIconUrl", "id", "title", "url"]);
  assert.deepEqual(await S.getSettings(), { theme: "light", toolbarAction: "sidepanel" });
});

test("importing twice doubles nothing and keeps what was added since", async () => {
  const data = backup([group("a", "1", "2", "3")]);
  await S.removeTab("a", "2");
  await S.addTabs("a", [tab("9")]);
  await S.updateGroup("a", { name: "Mine" });
  await S.importData(data);
  await S.importData(data);
  assert.equal(await shape(), "a:1,3,9,2 b:4 c:");
  assert.equal((await S.getGroups())[0].name, "Mine");
  await S.moveTab("1", "a", "b", null);
  await S.importData(data);
  assert.equal(await shape(), "a:3,9,2 b:4,1 c:", "a tab moved elsewhere isn't added again");
});

test("a broken backup is refused or cleaned", async () => {
  for (const bad of [null, 5, {}, { kind: "other", groups: [] }, { kind: "tabbit-backup" }]) await assert.rejects(S.importData(bad), /backup/);
  assert.equal(await shape(), "a:1,2,3 b:4 c:");
  stored = {};
  await S.importData(backup([null, "x", { id: "g", color: "<b>", tabs: [null, tab("ok"), tab("js", "javascript:alert(1)"), { url: "https://example.com/bare" }] }], { theme: "pink", toolbarAction: 3 }));
  const [g, ...rest] = await S.getGroups();
  assert.equal(rest.length, 0);
  assert.deepEqual([g.name, g.color], ["Untitled group", "blue"]);
  assert.deepEqual(g.tabs.map((t) => [t.title, t.url]), [["Tab ok", "https://example.com/ok"], ["https://example.com/bare", "https://example.com/bare"]]);
  assert.ok(g.tabs[1].id);
  assert.deepEqual(await S.getSettings(), { theme: "dark", toolbarAction: "popup" });
});

test("an export comes back the same, under names that can't replace a Tabbit group", async () => {
  const data = JSON.parse(JSON.stringify(await S.exportData()));
  assert.equal(data.kind, "tabbit-backup");
  assert.deepEqual(data.groups.map((g) => g.id), ["lite-a", "lite-b", "lite-c"]);
  assert.equal(data.groups[0].tabs[0].id, "lite-1");
  await S.importData(data);
  assert.equal(await shape(), "a:1,2,3 b:4 c:");
  stored = {};
  await S.importData(data);
  assert.equal(await shape(), "a:1,2,3 b:4 c:");
});
