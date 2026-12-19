/**
 * Puts the chosen theme on <html>. A plain script in the head, so it runs
 * before the first paint: the last theme is kept in localStorage because
 * chrome.storage answers too late, and a light popup would flash dark.
 */
(() => {
  const apply = (theme) => {
    const name = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = name;
    localStorage.setItem("theme", name);
  };
  apply(localStorage.getItem("theme"));
  chrome.storage.local.get("settings").then(({ settings }) => apply(settings?.theme));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) apply(changes.settings.newValue?.theme);
  });
})();
