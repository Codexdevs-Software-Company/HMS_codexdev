/** Puts a clinic's title, description, favicon and theme colour into index.html for its own address. */
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function pageMeta(template, site, path = '/') {
  if (!site) return template;
  const { clinic, settings: s } = site;
  const isAdmin = /^\/(dashboard|login|super-admin)/.test(path);
  const title = isAdmin ? `${clinic.name} · Staff dashboard` : s.website.seoTitle || `${clinic.name}${s.profile.tagline ? ` · ${s.profile.tagline}` : ''}`;
  const desc = s.website.seoDescription || s.profile.description?.slice(0, 160) || s.profile.tagline || '';
  const tags = [
    `<meta name="description" content="${esc(desc)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    s.website.bannerImage ? `<meta property="og:image" content="/api/assets/${esc(String(s.website.bannerImage))}">` : '',
    s.branding.favicon ? `<link rel="icon" href="/api/assets/${esc(String(s.branding.favicon))}">` : '',
    `<meta name="theme-color" content="${esc(s.branding.secondary)}">`,
    isAdmin || clinic.status !== 'active' || s.modules.website === false ? '<meta name="robots" content="noindex">' : '',
  ].filter(Boolean);
  return template
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="(theme-color|robots|description)"[^>]*>\s*/g, '')
    .replace('</head>', `    ${tags.join('\n    ')}\n  </head>`)
    .replace('<html lang="en">', `<html lang="${esc(s.regional.language)}">`);
}
