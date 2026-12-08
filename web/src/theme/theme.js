/**
 * Applies a clinic's brand (colours, light/dark mode, favicon, currency) to the page.
 * Used by both the public website and the dashboard, so they always match.
 */
import { setCurrency } from '../lib/format.js';

export const DEFAULT_BRAND = { name: 'HMS', colors: { primary: '#082F6B', secondary: '#061E46', accent: '#A6D92C' }, mode: 'system', currency: 'PKR', modules: {} };
const HEX = /^#[0-9a-f]{6}$/i;

function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
export const inkFor = (bg) => (contrast(bg, '#0F172A') >= contrast(bg, '#FFFFFF') ? '#0F172A' : '#FFFFFF');

export function paletteWarnings({ primary, secondary, accent }) {
  const w = [];
  if (HEX.test(primary) && contrast(primary, '#FFFFFF') < 4.5) w.push('The primary colour is light, so links and headings on white may be hard to read. A darker shade works better.');
  if (HEX.test(secondary) && contrast(secondary, '#FFFFFF') < 3) w.push('The secondary colour is light; the sidebar will use dark text on it.');
  if (HEX.test(accent) && HEX.test(primary) && contrast(accent, primary) < 1.5) w.push('The accent is very close to the primary colour, so buttons won’t stand out.');
  return w;
}

/** CSS custom properties for a palette (also used for live previews on the Settings page). */
export function brandVars(colors = DEFAULT_BRAND.colors) {
  const c = { ...DEFAULT_BRAND.colors, ...Object.fromEntries(Object.entries(colors).filter(([, v]) => HEX.test(v || ''))) };
  const darkRail = inkFor(c.secondary) === '#FFFFFF';
  return {
    '--brand-primary': c.primary,
    '--brand-secondary': c.secondary,
    '--brand-accent': c.accent,
    '--primaryInk': inkFor(c.primary),
    '--accentInk': inkFor(c.accent),
    '--railInk': darkRail ? 'rgb(255 255 255/.78)' : 'rgb(15 23 42/.78)',
    '--railStrong': darkRail ? '#FFFFFF' : '#0F172A',
    '--railMuted': darkRail ? 'rgb(255 255 255/.55)' : 'rgb(15 23 42/.55)',
    '--railHover': darkRail ? 'rgb(255 255 255/.08)' : 'rgb(15 23 42/.07)',
  };
}

export function applyBrand(brand, { title } = {}) {
  const b = brand || DEFAULT_BRAND;
  const root = document.documentElement;
  for (const [k, v] of Object.entries(brandVars(b.colors))) root.style.setProperty(k, v);
  if (b.mode === 'light' || b.mode === 'dark') root.dataset.theme = b.mode;
  else delete root.dataset.theme;
  if (b.language) root.lang = b.language;
  setCurrency(b.currency || 'PKR');
  let icon = document.querySelector('link[rel="icon"]');
  if (b.faviconUrl) {
    if (!icon) icon = Object.assign(document.createElement('link'), { rel: 'icon' });
    icon.href = b.faviconUrl;
    document.head.append(icon);
  } else icon?.remove();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = b.colors?.secondary || DEFAULT_BRAND.colors.secondary;
  if (title) document.title = title;
}
