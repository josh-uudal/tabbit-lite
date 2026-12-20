/**
 * Runs the real extension in a headless browser with a throwaway profile, and
 * clicks through it. Needs a Chromium that still takes --load-extension:
 *
 *   BROWSER="C:/path/to/browser.exe" node test/smoke.mjs [folder for screenshots]
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const ROOT = resolve(import.meta.dirname, "..");
const BROWSER = process.env.BROWSER ?? "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const shots = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn) {
  let last;
  for (let i = 0; i < 100; i++) { try { last = await fn(); if (last) return last; } catch (err) { last = err; } await sleep(50); }
  throw new Error(`Timed out: ${what} (last: ${last})`);
}

// ---- A site to save tabs from -----------------------------------------------
const TITLES = { "/rail": "Rail pass, 7-day", "/hostels": "Hostels in Kyoto", "/metro": "Tokyo metro map", "/pinned": "Pinned mail" };
const site = createServer((req, res) => {
  if (req.url === "/favicon.ico") { res.setHeader("content-type", "image/svg+xml"); res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#ff0000" d="M0 0h16v16H0z"/></svg>'); return; }
  res.setHeader("content-type", "text/html"); res.end(`<title>${TITLES[req.url] ?? "Page"}</title><link rel="icon" href="/favicon.ico">demo`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const at = (path) => `http://127.0.0.1:${site.address().port}${path}`;

// ---- The browser --------------------------------------------------------------
const profile = mkdtempSync(join(tmpdir(), "tabbit-lite-"));
const proc = spawn(BROWSER, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--load-extension=${ROOT}`,
  "--disable-features=DisableLoadExtensionCommandLineSwitch", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "about:blank"]);
const wsUrl = await new Promise((ok, no) => {
  let out = "";
  proc.stderr.on("data", (d) => { out += d; const m = out.match(/DevTools listening on (ws:\S+)/); if (m) ok(m[1]); });
  proc.on("exit", () => no(new Error(`The browser closed early:\n${out}`)));
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0;
const waiting = new Map(), problems = [], requests = [], listeners = [];
ws.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id) { const { ok, no } = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? no(new Error(msg.error.message)) : ok(msg.result); return; }
  if (msg.method === "Runtime.exceptionThrown") problems.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") problems.push(`${msg.params.entry.text} ${msg.params.entry.url ?? ""}`);
  if (msg.method === "Network.requestWillBeSent") requests.push(msg.params.request.url);
  listeners.forEach((fn) => fn(msg));
};
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const id = ++seq; waiting.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

/** Open one of the extension's pages in a tab, with helpers to drive it. */
async function openPage(url, width, height) {
  const { targetId } = await send("Target.createTarget", { url });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const cmd = (method, params) => send(method, params, sessionId);
  for (const domain of ["Runtime", "Log", "Network", "Page", "DOM"]) await cmd(`${domain}.enable`);
  await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await cmd("Page.bringToFront");
  const page = {
    cmd,
    run: async (code) => {
      const { result, exceptionDetails } = await cmd("Runtime.evaluate", { expression: `(async () => (${code}))()`, awaitPromise: true, returnByValue: true, userGesture: true });
      if (exceptionDetails) throw new Error(`${exceptionDetails.exception?.description}\n in: ${code}`);
      return result.value;
    },
    spot: (css) => page.run(`(() => { const r = document.querySelector(${JSON.stringify(css)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.top, height: r.height }; })()`),
    mouse: (type, { x, y }, extra = {}) => cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra }),
    click: async (css, extra) => {
      const p = await until(css, () => page.spot(css));
      await page.mouse("mouseMoved", p, { button: "none" });
      await page.mouse("mousePressed", p, extra);
      await page.mouse("mouseReleased", p, extra);
      await sleep(60);
    },
    key: async (key, modifiers = 0) => {
      const code = { Enter: 13, Escape: 27, Tab: 9, ArrowUp: 38, ArrowDown: 40 }[key];
      const text = key === "Enter" ? "\r" : undefined;
      await cmd("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key, windowsVirtualKeyCode: code, text, modifiers });
      await cmd("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code, modifiers });
      await sleep(60);
    },
    type: async (text) => { await cmd("Input.insertText", { text }); await sleep(60); },
    /** A real drag, from the middle of one row to a point `part` of the way down another. */
    drag: async (from, to, part) => {
      await cmd("Input.setInterceptDrags", { enabled: true });
      const a = await page.spot(from);
      const started = new Promise((ok) => { listeners.push((m) => m.method === "Input.dragIntercepted" && ok(m.params.data)); });
      await page.mouse("mouseMoved", a, { button: "none" });
      await page.mouse("mousePressed", a);
      await page.mouse("mouseMoved", { x: a.x + 8, y: a.y + 8 });
      const data = await Promise.race([started, sleep(2000).then(() => null)]);
      if (!data) { await page.mouse("mouseReleased", a); return false; }
      const b = await page.spot(to), end = { x: b.x, y: b.top + b.height * part };
      for (const type of ["dragEnter", "dragOver", "dragOver"]) await cmd("Input.dispatchDragEvent", { type, ...end, data });
      await page.shot?.();
      await cmd("Input.dispatchDragEvent", { type: "drop", ...end, data });
      await page.mouse("mouseReleased", end);
      await sleep(150);
      return true;
    },
    shoot: async (name) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      const { data } = await cmd("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
    },
    /** The list as "Name: tab, tab | Name: ...". */
    list: () => page.run(`[...document.querySelectorAll(".block")].map((b) => b.querySelector(".name").textContent + ": " + [...b.querySelectorAll(".title")].map((t) => t.textContent).join(", ")).map((x) => x.trim()).join(" | ")`),
    toast: () => page.run(`document.getElementById("toast").innerText`),
    close: () => send("Target.closeTarget", { targetId }),
  };
  return page;
}

let count = 0;
const check = async (name, fn) => { await fn(); count++; console.log(`ok   ${name}`); };
const saved = (page) => page.run(`(await chrome.storage.local.get("groups")).groups ?? []`);
const openTitles = (page) => page.run(`(await chrome.tabs.query({})).map((t) => t.title).filter((t) => ${JSON.stringify(Object.values(TITLES))}.includes(t)).sort()`);
const group = (n) => `.block:nth-of-type(${n})`;

try {
  const worker = await until("the extension's service worker", async () =>
    (await send("Target.getTargets")).targetInfos.find((t) => t.url.endsWith("/service-worker.js")));
  const base = worker.url.replace("service-worker.js", "");
  const pop = await openPage(`${base}app/popup.html`, 380, 560);
  await until("the first draw", () => pop.run(`!!document.querySelector(".empty")`));
  await pop.shoot("popup-empty");
  for (const path of Object.keys(TITLES)) await pop.run(`await chrome.tabs.create({ url: ${JSON.stringify(at(path))}, active: false, pinned: ${path === "/pinned"} })`);
  await until("the demo tabs", async () => (await openTitles(pop)).length === 4);

  await check("the form ticks every tab but pinned ones", async () => {
    await pop.click("#new");
    await until("the form", () => pop.run(`document.querySelectorAll(".pick").length === 4`));
    assert.equal(await pop.run(`document.getElementById("f-save").textContent`), "Save and close 3 tabs");
    await pop.shoot("popup-form");
  });
  await check("a failed save closes no tabs and says so", async () => {
    await pop.run(`(globalThis.realSet = chrome.storage.local.set, chrome.storage.local.set = () => Promise.reject(new Error("full")), 1)`);
    await pop.click("#f-save");
    await until("the message", async () => /no tabs were closed/.test(await pop.toast()));
    assert.equal((await openTitles(pop)).length, 4);
    await pop.run(`(chrome.storage.local.set = globalThis.realSet, 1)`);
  });
  await check("saving puts the tabs away, leaving the rest", async () => {
    await pop.click("#f-name");
    await pop.type("Japan trip");
    await pop.key("Enter");
    await until("the tabs to close", async () => (await openTitles(pop)).join() === "Pinned mail");
    assert.equal(await pop.list(), "Japan trip: Rail pass, 7-day, Hostels in Kyoto, Tokyo metro map");
  });
  await check("the site's own icon shows, from the browser's copy", () => until("a red icon", () => pop.run(`(async () => {
    const img = new Image(); img.src = document.querySelector("img.fav").src; await img.decode();
    const c = document.createElement("canvas").getContext("2d"); c.drawImage(img, 0, 0);
    return c.getImageData(8, 8, 1, 1).data.join() === "255,0,0,255";
  })()`)));
  await check("a click opens the tab and keeps it saved", async () => {
    await pop.click(".tab:nth-of-type(2) .open");
    await until("the tab", async () => (await openTitles(pop)).includes("Rail pass, 7-day"));
    assert.equal((await saved(pop))[0].tabs.length, 3);
    await pop.cmd("Page.bringToFront");
  });
  await check("Open all opens every tab", async () => {
    await pop.click(`${group(1)} [data-do=menu]`);
    await pop.shoot("popup-menu");
    await pop.click("#menu [data-do=openall]");
    await until("the tabs", async () => (await openTitles(pop)).length === 5);
    await pop.cmd("Page.bringToFront");
  });
  await check("removing a tab can be undone", async () => {
    await pop.click(".tab[data-t]:nth-of-type(3) [data-do=remove]");
    await until("the removal", async () => await pop.list() === "Japan trip: Rail pass, 7-day, Tokyo metro map");
    await until("the message", async () => /Removed “Hostels in Kyoto”/.test(await pop.toast()));
    await pop.click("#toast button");
    await until("the undo", async () => await pop.list() === "Japan trip: Rail pass, 7-day, Hostels in Kyoto, Tokyo metro map");
  });
  await pop.run(`await (await import("../lib/store.js")).createGroup({ name: "Recipes", color: "green", tabs: [{ id: "r1", url: ${JSON.stringify(at("/ramen"))}, title: "Weeknight ramen", favIconUrl: "", addedAt: 1 }] })`);
  await pop.run(`await (await import("../lib/store.js")).createGroup({ name: "Read later", color: "pink", tabs: [] })`);
  await until("a change made elsewhere to show", async () => (await pop.list()).startsWith("Read later: | Recipes: | Japan trip: Rail"));
  count++; console.log("ok   a change made on another page shows up");

  await check("dragging a tab within its group", async () => {
    await pop.drag(`${group(3)} .tab:nth-of-type(4)`, `${group(3)} .tab:nth-of-type(2)`, 0.2);
    await until("the move", async () => (await pop.list()).endsWith("Japan trip: Tokyo metro map, Rail pass, 7-day, Hostels in Kyoto"));
  });
  await check("dragging a tab onto a folded group", async () => {
    await pop.drag(`${group(3)} .tab:nth-of-type(2)`, `${group(2)} .group`, 0.5);
    await until("the move", async () => (await saved(pop))[1].tabs.map((t) => t.title).join() === "Weeknight ramen,Tokyo metro map");
    await until("the message", async () => /Moved to “Recipes”/.test(await pop.toast()));
  });
  await check("dragging a group", async () => {
    pop.shot = () => pop.shoot("popup-drag");
    await pop.drag(`${group(1)} .group`, `${group(3)}`, 0.9);
    pop.shot = null;
    await until("the move", async () => (await saved(pop)).map((g) => g.name).join() === "Recipes,Japan trip,Read later");
  });
  await check("renaming, and a click elsewhere keeps the name and still counts", async () => {
    await pop.click(`${group(2)} [data-do=menu]`);
    await pop.click("#menu [data-do=rename]");
    await pop.type("Japan <b>2027</b>");
    await pop.click(`${group(1)} .fold`);
    await until("the rename", async () => await pop.list() === "Recipes: Weeknight ramen, Tokyo metro map | Japan <b>2027</b>: Rail pass, 7-day, Hostels in Kyoto | Read later:");
  });
  await check("keyboard only: menu, rename, escape, delete, undo, move", async () => {
    await pop.run(`document.querySelector('${group(2)} [data-do=menu]').focus()`);
    await pop.key("Enter");
    await pop.key("ArrowDown"); await pop.key("ArrowDown"); await pop.key("Enter");
    await pop.type("Nope"); await pop.key("Escape");
    assert.match(await pop.list(), /Japan <b>2027/);
    assert.equal(await pop.run(`document.activeElement.className`), "fold");
    await pop.key("ArrowUp", 1); // Alt
    await until("the move up", async () => (await pop.list()).startsWith("Japan"));
    assert.equal(await pop.run(`document.activeElement.textContent.startsWith("Japan")`), true);
    await pop.run(`document.querySelector('${group(1)} [data-do=menu]').focus()`);
    await pop.key("Enter"); await pop.key("ArrowUp"); await pop.key("Enter");
    await until("the delete", async () => !(await pop.list()).includes("Japan"));
    await until("Undo to take the keyboard", () => pop.run(`document.activeElement.textContent === "Undo"`));
    await pop.key("Enter");
    await until("the undo", async () => (await pop.list()).startsWith("Japan"));
  });
  await check("search filters, and Escape clears it", async () => {
    await pop.click("#search");
    await pop.type("ramen");
    assert.equal(await pop.list(), "Recipes: Weeknight ramen");
    assert.equal(await pop.drag(".tab", ".group", 0.1), false, "no dragging while searching");
    await pop.click("#search");
    await pop.key("Escape");
    assert.equal((await pop.list()).split("|").length, 3);
  });

  const opt = await openPage(`${base}options/options.html`, 900, 700);
  await until("the settings page", () => opt.run(`!!document.querySelector('[data-value=dark][aria-checked=true]')`));
  await opt.shoot("settings-dark");
  await check("importing a Tabbit backup on the settings page", async () => {
    const file = join(profile, "backup.json");
    writeFileSync(file, JSON.stringify({ kind: "tabbit-backup", version: 1, settings: {}, groups: [{ id: "t", name: "From Tabbit", color: "yellow", createdAt: 1, deadline: 5, tabs: [{ id: "t1", url: "https://example.com/a", title: "A done tab", done: true }] }] }));
    const { root } = await opt.cmd("DOM.getDocument");
    const { nodeId } = await opt.cmd("DOM.querySelector", { nodeId: root.nodeId, selector: "#import-file" });
    await opt.cmd("DOM.setFileInputFiles", { files: [file], nodeId });
    await until("the import", async () => (await saved(opt)).at(-1).name === "From Tabbit");
    await until("the message", () => opt.run(`/Imported 1 group/.test(document.getElementById("status").textContent)`));
    writeFileSync(file, "not json");
    await opt.cmd("DOM.setFileInputFiles", { files: [file], nodeId });
    await until("the refusal", () => opt.run(`/isn't a Tabbit backup/.test(document.getElementById("status").textContent)`));
  });
  await check("the theme changes every open page", async () => {
    await opt.click("[data-value=light]");
    await until("light", () => pop.run(`document.documentElement.dataset.theme === "light"`));
    await opt.shoot("settings-light");
  });
  await check("the toolbar button can open the side panel", async () => {
    await opt.click("[data-value=sidepanel]");
    await until("no popup", () => opt.run(`(await chrome.action.getPopup({})) === ""`));
    await opt.click("[data-value=popup]");
    await until("the popup again", () => opt.run(`(await chrome.action.getPopup({})).endsWith("app/popup.html")`));
  });

  // ---- How it looks: made-up groups, every surface, both themes, contrast ----
  await pop.run(`await chrome.storage.local.set({ groups: ${JSON.stringify(demoGroups())} })`);
  const { readFileSync } = await import("node:fs");
  const contrast = readFileSync(join(ROOT, "test/contrast.js"), "utf8").replace(/^export /gm, "");
  const audit = async (page, where) => {
    await sleep(120);
    const low = await page.run(`(() => { ${contrast}; return lowContrast(); })()`);
    assert.deepEqual(low, [], `low contrast: ${where}`);
  };
  const panel = await openPage(`${base}app/panel.html`, 320, 720);
  await until("the panel", () => panel.run(`document.querySelectorAll(".block").length === 6`));
  await check("popup and panel use Tabbit's tree row heights and indents", async () => {
    for (const page of [pop, panel]) {
      if (!(await page.run(`!!document.querySelector('[data-g=d1] .tab')`))) await page.click("[data-g=d1] .fold");
      const layout = await page.run(`(() => {
        const rect = (selector) => document.querySelector("[data-g=d1] " + selector).getBoundingClientRect();
        return [rect(".group").height, rect(".tab").height, rect(".name").x, rect(".fav").x, rect(".title").x];
      })()`);
      assert.deepEqual(layout, [34, 30, 48, 42, 65]);
    }
  });
  await check("text and icons are readable in both themes", async () => {
    for (const theme of ["light", "dark"]) {
      await opt.click(`[data-value=${theme}]`);
      await until(theme, () => panel.run(`document.documentElement.dataset.theme === "${theme}"`));
      await audit(opt, `settings, ${theme}`);
      for (const [name, page] of [["popup", pop], ["panel", panel]]) {
        await page.cmd("Page.bringToFront");
        if (!(await page.run(`!!document.querySelector('[data-g=d1] .tab')`))) await page.click("[data-g=d1] .fold");
        await page.mouse("mouseMoved", await page.spot("[data-g=d1] .tab:nth-of-type(3)"), { button: "none" });
        await audit(page, `${name}, ${theme}`);
        await page.shoot(`${name}-${theme}`);
        await page.click("[data-g=d2] [data-do=menu]");
        await audit(page, `${name} menu, ${theme}`);
        if (name === "panel") await page.shoot(`panel-menu-${theme}`);
        await page.key("Escape");
        await page.click("#new");
        await until("the form", () => page.run(`!!document.querySelector(".pick")`));
        await audit(page, `${name} form, ${theme}`);
        await page.shoot(`${name}-form-${theme}`);
        await page.key("Escape");
      }
    }
  });
  await check("nothing sticks out sideways", async () => {
    for (const page of [pop, panel, opt]) {
      await page.cmd("Emulation.setDeviceMetricsOverride", { width: page === opt ? 375 : 320, height: 700, deviceScaleFactor: 2, mobile: false });
      assert.equal(await page.run(`document.documentElement.scrollWidth > ${page === pop ? 380 : "innerWidth"}`), false);
    }
    await opt.cmd("Page.bringToFront");
    await opt.shoot("settings-375");
  });
  await check("no errors, and nothing asked of the network", async () => {
    assert.deepEqual(problems, []);
    assert.deepEqual(requests.filter((u) => !u.startsWith("chrome-extension://") && !u.startsWith("data:")), []);
  });
  console.log(`\n${count} passed`);
} catch (err) {
  console.error(`\nFAIL after ${count} passed\n${err.stack}\nPage errors: ${JSON.stringify(problems, null, 1)}`);
  process.exitCode = 1;
} finally {
  await send("Browser.close").catch(() => {});
  await Promise.race([new Promise((r) => proc.on("exit", r)), sleep(4000)]);
  proc.kill();
  site.close();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.warn(`Left behind: ${profile}`); }
  process.exit();
}

/** Made-up groups for the screenshots. */
function demoGroups() {
  const t = (title, url) => ({ id: url, title, url: `https://${url}`, favIconUrl: "", addedAt: 1 });
  const g = (id, name, color, ...tabs) => ({ id, name, color, createdAt: 1, tabs });
  return [
    g("d1", "Thesis sources", "purple", t("Sampling methods in survey research", "example.edu/sampling"), t("Journal of Field Studies, volume 12, issue 4: interviews at scale", "journals.example.org/12"), t("Questionnaire draft v4", "docs.example.com/q4"), t("Citation style guide", "example.edu/cite")),
    g("d2", "Japan trip", "yellow", t("Rail pass, 7-day", "example.jp/rail"), t("Hostels in Kyoto", "stay.example.com/kyoto")),
    g("d3", "Learning TypeScript", "blue", t("Handbook: the basics", "example.dev/basics")),
    g("d4", "Recipes to try", "green", t("Weeknight ramen", "cook.example.com/ramen")),
    g("d5", "Laptop shopping for the whole family this December", "red", t("Battery life tests", "reviews.example.com/battery")),
    g("d6", "Read later", "pink"),
  ];
}
