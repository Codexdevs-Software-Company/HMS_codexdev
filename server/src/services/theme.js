/** Colour checks for clinic branding (WCAG contrast), shared logic with web/src/theme. */
export const HEX = /^#[0-9a-f]{6}$/i;

function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
/** Dark or white text, whichever reads better on the colour. */
export const inkFor = (bg) => (contrast(bg, '#0F172A') >= contrast(bg, '#FFFFFF') ? '#0F172A' : '#FFFFFF');

/** Advice shown next to the colour pickers. Saving is still allowed. */
export function paletteWarnings({ primary, secondary, accent }) {
  const w = [];
  if (primary && contrast(primary, '#FFFFFF') < 4.5) w.push('The primary colour is light, so links and headings on white may be hard to read. A darker shade works better.');
  if (secondary && contrast(secondary, '#FFFFFF') < 3) w.push('The secondary colour is light; the sidebar will use dark text on it.');
  if (accent && primary && contrast(accent, primary) < 1.5) w.push('The accent is very close to the primary colour, so buttons won’t stand out.');
  return w;
}
