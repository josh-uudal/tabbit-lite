/**
 * Just enough of chrome.* for the real popup to run on the website, filled with
 * made-up groups. Kept in memory, so a reload starts over, and nothing here
 * opens or closes real tabs.
 */
(() => {
  const day = 86400000;
  const tab = (id, title, url) => ({ id, title, url, favIconUrl: "", addedAt: Date.now() - day });
  const data = {
    settings: { theme: "dark", toolbarAction: "popup" },
    groups: [
      { id: "demo-trip", name: "Weekend trip ideas", color: "blue", createdAt: Date.now() - 2 * day, tabs: [
        tab("d1", "Ten quiet beaches up north", "https://travel.example.com/quiet-beaches"),
        tab("d2", "Bus times and fares", "https://transit.example.org/routes"),
        tab("d3", "Guesthouse with a sea view", "https://stays.example.net/sea-view"),
      ] },
      { id: "demo-recipes", name: "Recipes to try", color: "green", createdAt: Date.now() - 4 * day, tabs: [
        tab("d4", "One-pan garlic noodles", "https://cook.example.com/garlic-noodles"),
        tab("d5", "Mango sticky rice", "https://kitchen.example.org/mango-rice"),
      ] },
      { id: "demo-laptop", name: "Laptop shopping", color: "purple", createdAt: Date.now() - 6 * day, tabs: [
        tab("d6", "Battery life compared", "https://reviews.example.com/battery"),
        tab("d7", "Student discount", "https://shop.example.net/students"),
        tab("d8", "Which screen size?", "https://forum.example.org/screens"),
        tab("d9", "Price history", "https://prices.example.com/laptops"),
      ] },
      { id: "demo-read", name: "Read later", color: "pink", createdAt: Date.now() - 9 * day, tabs: [
        tab("d10", "How rivers change course", "https://science.example.org/rivers"),
        tab("d11", "A short history of maps", "https://history.example.com/maps"),
      ] },
      { id: "demo-gifts", name: "Birthday gift ideas", color: "red", createdAt: Date.now() - 11 * day, tabs: [
        tab("d12", "Handmade notebooks", "https://crafts.example.net/notebooks"),
        tab("d13", "Board games for two", "https://games.example.com/two-players"),
      ] },
      { id: "demo-course", name: "Course sign-up", color: "yellow", createdAt: Date.now() - 14 * day, tabs: [
        tab("d14", "Class schedule", "https://school.example.edu/schedule"),
      ] },
    ],
  };
  // The tabs "open in this window", for the new group form.
  const openTabs = [
    { id: 101, title: "Concert tickets", url: "https://tickets.example.com/june" },
    { id: 102, title: "Venue map", url: "https://venue.example.org/map" },
    { id: 103, title: "Train to the city", url: "https://transit.example.org/city" },
    { id: 104, title: "Late-night food nearby", url: "https://food.example.net/late" },
  ].map((t) => ({ ...t, active: t.id === 101, pinned: false, favIconUrl: "" }));

  const listeners = new Set();
  const event = (set = new Set()) => ({ addListener: (fn) => set.add(fn), removeListener: (fn) => set.delete(fn) });
  const pick = (keys) => {
    if (keys == null) return structuredClone(data);
    const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
  };
  let nextId = 200;

  // Show the first two groups unfolded on a first visit.
  if (localStorage.getItem("open") === null) localStorage.setItem("open", JSON.stringify(["demo-trip", "demo-recipes"]));

  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => pick(keys),
        set: async (items) => {
          const changes = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: data[k], newValue: structuredClone(v) };
            data[k] = structuredClone(v);
          }
          queueMicrotask(() => listeners.forEach((fn) => fn(changes, "local")));
        },
      },
      onChanged: event(listeners),
    },
    tabs: {
      query: async () => structuredClone(openTabs),
      create: async (props) => ({ id: nextId++, ...props }),
      update: async (id, props) => ({ id, ...props }),
      remove: async (id) => { const i = openTabs.findIndex((t) => t.id === id); if (i >= 0) openTabs.splice(i, 1); },
      onCreated: event(), onRemoved: event(), onUpdated: event(), onMoved: event(),
    },
    // "data:," fails to load, so every site shows its first letter and nothing is fetched.
    runtime: { getURL: () => "data:,", openOptionsPage: () => {} },
  };
})();
