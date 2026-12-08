import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkImage, sniffImage } from '../src/services/images.js';
import { inkFor, contrast, paletteWarnings } from '../src/services/theme.js';
import { waNumber, mapEmbedUrl } from '../src/services/site.js';
import { pageMeta } from '../src/services/seo.js';
import { zonedNow } from '../src/lib/time.js';
import { withDefaults } from '../src/models/settings-defaults.js';

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

test('image type comes from the bytes, not the name', () => {
  assert.equal(sniffImage(png), 'image/png');
  assert.equal(sniffImage(jpg), 'image/jpeg');
  assert.equal(sniffImage(svg), null);
});

test('uploads are checked by kind, type and size', () => {
  assert.equal(checkImage(png, 'logo').ok, true);
  assert.equal(checkImage(svg, 'logo').ok, false, 'SVG is refused');
  assert.match(checkImage(jpg, 'favicon').error, /PNG, ICO/);
  const big = new Uint8Array(1024 * 1024 + 1);
  big.set(png);
  assert.match(checkImage(big, 'logo').error, /under 1 MB/);
  assert.equal(checkImage(big, 'banner').ok, true);
  assert.equal(checkImage(png, 'nope').ok, false);
  assert.equal(checkImage(new Uint8Array(), 'logo').ok, false);
});

test('button text colour follows the brand colour', () => {
  assert.equal(inkFor('#A6D92C'), '#0F172A');
  assert.equal(inkFor('#082F6B'), '#FFFFFF');
  assert.ok(contrast('#000000', '#FFFFFF') > 20);
  assert.equal(paletteWarnings({ primary: '#082F6B', secondary: '#061E46', accent: '#A6D92C' }).length, 0);
  assert.ok(paletteWarnings({ primary: '#FDE68A', secondary: '#061E46', accent: '#A6D92C' }).some((w) => /primary colour is light/.test(w)));
});

test('WhatsApp and map links', () => {
  assert.equal(waNumber('0300 1234567'), '923001234567');
  assert.equal(waNumber('+92 300 1234567'), '923001234567');
  assert.equal(waNumber('0092-300-1234567'), '923001234567');
  assert.match(mapEmbedUrl({ address: '24 Main Blvd, Lahore' }), /^https:\/\/www\.google\.com\/maps\?q=24%20Main/);
  const embed = 'https://www.google.com/maps/embed?pb=abc';
  assert.equal(mapEmbedUrl({ mapUrl: embed }), embed);
  assert.equal(mapEmbedUrl({ mapUrl: 'javascript:alert(1)' }), '');
});

test('each clinic address gets its own title and description, escaped', () => {
  const tpl = '<html lang="en"><head><title>HMS</title><meta name="theme-color" content="#000"></head><body></body></html>';
  const site = { clinic: { name: 'A&B <Clinic>', status: 'active' }, settings: withDefaults({ website: { seoDescription: '"Best" care' }, regional: { language: 'ur' } }) };
  const html = pageMeta(tpl, site, '/');
  assert.match(html, /<title>A&amp;B &lt;Clinic&gt; · /);
  assert.match(html, /content="&quot;Best&quot; care"/);
  assert.match(html, /<html lang="ur">/);
  assert.doesNotMatch(html, /noindex/);
  assert.match(pageMeta(tpl, site, '/dashboard'), /noindex/);
  assert.equal(pageMeta(tpl, null), tpl);
});

test('clinic clock follows its time zone', () => {
  const at = new Date('2026-12-07T20:30:00Z');
  const pk = zonedNow('Asia/Karachi', at);
  assert.equal(pk.getDate(), 8);
  assert.equal(pk.getHours(), 1);
  const uae = zonedNow('Asia/Dubai', at);
  assert.equal(uae.getHours(), 0);
});
