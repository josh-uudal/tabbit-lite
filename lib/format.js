/** Small text helpers shared by the pages. */

/**
 * A short label for where a tab is from: the site, or the file name for a
 * local file, which has no site.
 */
export function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "file:") return u.host.replace(/^www\./, "");
    return decodeURIComponent(u.pathname.split("/").filter(Boolean).at(-1) ?? "") || "Local file";
  } catch {
    return url;
  }
}

/** Make text safe inside HTML, quoted attributes included. */
export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Whether a page can be saved and opened again later. Browser pages such as
 * chrome:// can't, and a backup must not bring in javascript: links.
 */
export function isSaveableUrl(url) {
  return /^(https?|file):/i.test(url ?? "");
}

/** "1 tab", "3 tabs". */
export const tabCount = (n) => `${n} ${n === 1 ? "tab" : "tabs"}`;
