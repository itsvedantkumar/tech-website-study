// Writes <dir>/gallery.html: every captured site as a thumbnail, grouped by style, with filters.
//
//   node study/gallery.mjs --data <dir> [--limit N]
//
// One plain file that opens from disk. It shows other companies' sites, so it stays in the data folder.
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { escapeHtml, readArguments, readStudy } from './sheet.mjs';

const FILTERS = { segment: 'Segment', audience: 'Target group', style: 'Style' };
const WORDS = { ai: 'AI', hr: 'HR', web3: 'web3', '2d': '2D', '3d': '3D' };
const NONE = 'not-sorted';

function label(slug) {
  if (slug === NONE) return 'Not sorted yet';
  const text = slug.split('-').map((word) => WORDS[word] ?? word).join(' ');
  return text[0].toUpperCase() + text.slice(1);
}

function webAddress(site) {
  for (const address of [site.url, `https://${site.domain}/`]) {
    if (URL.canParse(address) && /^https?:$/.test(new URL(address).protocol)) return address;
  }
  throw new Error(`${site.domain}: no usable web address`);
}

function swatch(name, colour) {
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(colour?.hex ?? '')) return '';
  return `<span class="swatch" role="img" title="${name} ${colour.hex}" aria-label="${name} ${colour.hex}" style="background:${colour.hex}"></span>`;
}

function card(site) {
  const shot = path.join(site.shots, 'top-1440.jpg');
  const image = existsSync(shot)
    ? `<img loading="lazy" decoding="async" width="1440" height="900" alt="" src="shots/${encodeURIComponent(site.domain)}/top-1440.jpg">`
    : '<span class="missing">No picture</span>';
  const { ground, accent } = site.facts.palette ?? {};
  const details = [site.segment, site.audience].filter(Boolean).map(label).join(', ');
  const data = Object.keys(FILTERS).map((key) => `data-${key}="${escapeHtml(site[key] || NONE)}"`).join(' ');
  return `<li ${data}><a href="${escapeHtml(webAddress(site))}" target="_blank" rel="noreferrer">
<span class="picture">${image}</span>
<span class="line"><strong>${escapeHtml(site.domain)}</strong><span class="swatches">${swatch('Ground', ground)}${swatch('Accent', accent)}</span></span>
<span class="details">${escapeHtml(details)}${site.reference ? ' (reference, not counted)' : ''}</span></a></li>`;
}

/** [value, sites] pairs, the largest first; "other" and unsorted sites come last. */
function groups(sites, key) {
  const last = (value) => (value === NONE ? 2 : value === 'other' ? 1 : 0);
  return [...Map.groupBy(sites, (site) => site[key] || NONE)]
    .sort(([a, x], [b, y]) => last(a) - last(b) || y.length - x.length || a.localeCompare(b));
}

function select(sites, [key, name]) {
  const options = groups(sites, key).map(([value, members]) => `<option value="${escapeHtml(value)}">${escapeHtml(label(value))} (${members.length})</option>`);
  return `<label>${name}<select name="${key}"><option value="">All</option>${options.join('')}</select></label>`;
}

const page = (sites) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Study of tech websites</title>
<style>
:root { --page: #fff; --text: #1a1c1f; --quiet: #5c6370; --line: #d5d9df; --empty: #f1f3f5; --focus: #1f5fd6; color-scheme: light }
* { box-sizing: border-box }
body { margin: 0; background: var(--page); color: var(--text); font: 16px/24px system-ui, sans-serif }
header, main { max-width: 1440px; margin: 0 auto; padding: 0 32px }
header { padding-top: 32px }
h1 { margin: 0; font-size: 32px; line-height: 40px }
h2 { margin: 0 0 16px; font-size: 20px; line-height: 28px }
h2 span { color: var(--quiet); font-weight: 400 }
form { display: flex; flex-wrap: wrap; gap: 16px; align-items: end; padding: 24px 0 }
label { display: grid; gap: 4px; font-size: 14px; line-height: 20px; color: var(--quiet) }
select, button { height: 44px; padding: 0 12px; border: 1px solid #8a919c; border-radius: 6px; background: var(--page); color: var(--text); font: inherit; font-size: 16px }
select { width: 260px }
button { cursor: pointer }
button:hover, select:hover { border-color: var(--text) }
button:active { background: var(--empty) }
button:disabled { color: var(--quiet); border-color: var(--line); cursor: default }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px }
section { padding: 24px 0; border-top: 1px solid var(--line) }
ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 32px 24px; margin: 0; padding: 0; list-style: none }
li { min-width: 0 }
a { display: block; color: inherit; text-decoration: none }
a:hover strong { text-decoration: underline }
.picture { display: grid; place-items: center; aspect-ratio: 16 / 10; overflow: hidden; border: 1px solid var(--line); border-radius: 6px; background: var(--empty); color: var(--quiet) }
img { display: block; width: 100%; height: auto }
.line { display: flex; gap: 8px; justify-content: space-between; align-items: center; margin-top: 8px }
strong { min-width: 0; font-weight: 600; overflow-wrap: anywhere }
.swatches { display: flex; flex: none; gap: 4px }
.swatch { width: 16px; height: 16px; border: 1px solid #8a919c; border-radius: 4px }
.details { display: block; color: var(--quiet); font-size: 14px; line-height: 20px }
[hidden] { display: none !important }
@media (max-width: 640px) {
  header, main { padding-left: 16px; padding-right: 16px }
  header { padding-top: 24px }
  form { display: grid; padding: 16px 0 }
  select, button { width: 100% }
  ul { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 16px }
}
</style></head><body>
<header><h1>Study of tech websites</h1>
<form>${Object.entries(FILTERS).map((filter) => select(sites, filter)).join('')}<button type="reset">Clear filters</button></form></header>
<main><p id="count" role="status"></p>
<p id="nothing" hidden>No site matches these filters. Set one back to All to see more.</p>
${groups(sites, 'style').map(([style, members]) => `<section><h2>${escapeHtml(label(style))} <span></span></h2><ul>${members.map(card).join('\n')}</ul></section>`).join('\n')}
</main>
<script>
const form = document.querySelector('form');
const sections = [...document.querySelectorAll('section')].map((element) => ({ element, count: element.querySelector('h2 span'), cards: [...element.querySelectorAll('li')] }));
const total = document.querySelectorAll('li').length;

function show() {
  const wanted = [...new FormData(form)].filter(([, value]) => value);
  let shown = 0;
  for (const { element, count, cards } of sections) {
    let here = 0;
    for (const card of cards) {
      card.hidden = !wanted.every(([key, value]) => card.dataset[key] === value);
      if (!card.hidden) here += 1;
    }
    element.hidden = here === 0;
    count.textContent = here;
    shown += here;
  }
  document.querySelector('#count').textContent = shown === total ? total + ' sites' : shown + ' of ' + total + ' sites';
  document.querySelector('#nothing').hidden = shown > 0;
  form.querySelector('button').disabled = wanted.length === 0;
  history.replaceState(null, '', '#' + new URLSearchParams(wanted));
}

// The filters live in the address, so a reload or a saved link keeps them.
for (const [key, value] of new URLSearchParams(location.hash.slice(1))) {
  const field = form.elements[key];
  if (field && [...field.options].some((option) => option.value === value)) field.value = value;
}
form.addEventListener('change', show);
form.addEventListener('reset', () => setTimeout(show));
show();
</script></body></html>
`;

async function main() {
  const { data, limit } = readArguments('usage: gallery.mjs --data <dir> [--limit N]');
  const sites = await readStudy(path.resolve(data), limit);
  if (!sites.length) throw new Error(`${path.join(data, 'facts')} has no captured sites yet: run capture.mjs first`);
  const file = path.join(data, 'gallery.html');
  await writeFile(file, page(sites));
  console.log(`${file} (${sites.length} sites)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(`gallery.mjs: ${error.message}`);
    process.exitCode = 1;
  });
}
