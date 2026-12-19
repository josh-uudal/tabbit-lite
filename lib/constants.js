/**
 * Group colours. The keys are Tabbit's, so a backup keeps its colours in both
 * extensions; that is why Cyan is stored as "yellow".
 */
export const GROUP_COLORS = [
  { key: "blue", label: "Blue", hex: "#5B9BFF" },
  { key: "red", label: "Red", hex: "#E5484D" },
  { key: "yellow", label: "Cyan", hex: "#2FC1D3" },
  { key: "green", label: "Green", hex: "#59C96B" },
  { key: "pink", label: "Pink", hex: "#F06BA8" },
  { key: "purple", label: "Purple", hex: "#A78BFA" },
];

/** Colour key to hex. */
export const COLOR_HEX = Object.fromEntries(GROUP_COLORS.map((c) => [c.key, c.hex]));

export const DEFAULT_SETTINGS = {
  /** "dark" or "light"; lib/theme.js puts it on every page. */
  theme: "dark",
  /** What the toolbar button opens: "popup" or "sidepanel". */
  toolbarAction: "popup",
};
