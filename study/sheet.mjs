// Puts the captured pictures side by side on contact sheets, best craft first.
//
//   node study/sheet.mjs --data <dir> [--limit N]     writes <dir>/sheets/ (replaces what it wrote before)
//   node study/sheet.mjs --specimens                  study/specimens/*.html -> docs/images/styles/*.jpg
//
// The sheets show other companies' sites: they stay in the data folder and are never committed.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { parseCsv } from './build-list.mjs';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MIN_STYLE = 25;
const PER_STYLE = 12;
const PER_ELEMENT = 24;
const FRAMES = ['01', '02', '03', '04', '05', '06'].map((name) => `motion/${name}.jpg`);

// How each element sheet is laid out: the picture it shows, columns, and the width of one cell in px.
const ELEMENTS = {
  nav: { shot: 'nav-1440.jpg', columns: 2, width: 1080 },
  hero: { shot: 'top-1440.jpg', columns: 5, width: 640 },
  buttons: { shot: 'hover-1440.jpg', columns: 5, width: 480 },
  sections: { shot: 'full-1440.jpg', columns: 8, width: 480 },
  footer: { shot: 'footer-1440.jpg', columns: 5, width: 640 },
};
const TYPE = { shot: 'top-1440.jpg', columns: 3, width: 720, height: 360, margin: 24 };

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function readIfPresent(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function parseJson(text, where) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${where}: not valid JSON (${error.message})`);
  }
}

/** Every captured site with its labels and facts, the highest craft first; the reference row is included. */
export async function readStudy(dataDir, limit = Infinity) {
  const list = await readIfPresent(path.join(dataDir, 'sites.csv'));
  if (list === null) throw new Error(`${path.join(dataDir, 'sites.csv')} is missing: run build-list.mjs first`);
  const judgedFile = path.join(dataDir, 'judged.jsonl');
  const judged = new Map();
  for (const [index, line] of ((await readIfPresent(judgedFile)) ?? '').split('\n').entries()) {
    if (!line.trim()) continue;
    const row = parseJson(line, `${judgedFile}:${index + 1}`);
    judged.set(row.domain, { ...judged.get(row.domain), ...row });
  }
  const sites = [];
  for (const row of parseCsv(list).slice(0, limit)) {
    const factsFile = path.join(dataDir, 'facts', `${row.domain}.json`);
    const facts = await readIfPresent(factsFile);
    if (facts === null) continue;
    const labels = judged.get(row.domain) ?? {};
    sites.push({
      domain: row.domain,
      url: row.url,
      name: row.name || row.domain,
      reference: row.group === 'reference',
      segment: row.segment || labels.segment || '',
      audience: labels.audience ?? '',
      style: labels.style ?? '',
      styles: [labels.style, labels.second_style].filter((style) => style && !['none', 'other'].includes(style)),
      craft: labels.craft ?? -1,
      facts: parseJson(facts, factsFile),
      shots: path.join(dataDir, 'shots', row.domain),
    });
  }
  // Equal craft is ordered by a hash of the address, so no source or first letter is favoured.
  const tie = new Map(sites.map(({ domain }) => [domain, createHash('sha1').update(domain).digest('hex')]));
  return sites.sort((a, b) => b.craft - a.craft || tie.get(a.domain).localeCompare(tie.get(b.domain)));
}

const has = (site, ...shots) => shots.every((shot) => existsSync(path.join(site.shots, shot)));
const source = (site, shot) => escapeHtml(pathToFileURL(path.join(site.shots, shot)).href);
const caption = (title, detail = '') => `<figcaption>${escapeHtml(title)}${detail && `<small>${escapeHtml(detail)}</small>`}</figcaption>`;
const picture = (shot) => (site) => `<figure><img src="${source(site, shot)}">${caption(site.domain)}</figure>`;

function moves({ facts }) {
  const { motion, hero } = facts;
  return motion?.load?.count > 0 || ['video', 'canvas'].includes(motion?.background) || hero?.videos > 0;
}

/** The part of the first screen around the h1, or null when it is not on that picture. */
function headingArea({ facts }) {
  const box = facts.type?.h1?.box;
  if (!box) return null;
  const left = Math.max(0, box.x - TYPE.margin);
  const top = Math.max(0, box.y - TYPE.margin);
  const width = Math.min(1440, box.x + box.width + TYPE.margin) - left;
  const height = Math.min(900, box.y + box.height + TYPE.margin) - top;
  return width > 2 * TYPE.margin && height > 2 * TYPE.margin ? { left, top, width, height } : null;
}

function typeCell(site) {
  const area = headingArea(site);
  const scale = Math.min(1, TYPE.width / area.width, TYPE.height / area.height);
  const { h1, body } = site.facts.type;
  const detail = `${h1.family ?? 'unknown'} ${h1.weight ?? ''} at ${h1.size ?? '?'} px, body ${body?.family ?? 'unknown'}`;
  return `<figure><div style="overflow:hidden;width:${area.width * scale}px;height:${area.height * scale}px">
    <img style="width:${1440 * scale}px;max-width:none;margin:${-area.top * scale}px 0 0 ${-area.left * scale}px" src="${source(site, TYPE.shot)}">
  </div>${caption(site.domain, detail)}</figure>`;
}

const sheetHtml = (cells, { columns, width }) => `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; padding: 24px; background: #fff; color: #111; font: 600 18px/24px system-ui, sans-serif; width: max-content }
  main { display: grid; grid-template-columns: repeat(${columns}, ${width}px); gap: 24px; align-items: start }
  figure { margin: 0 }
  img { display: block; max-width: 100%; box-shadow: 0 0 0 1px #ccc }
  figcaption { padding-top: 8px } small { display: block; font-weight: 400 }
</style><main>${cells.join('')}</main>`;

async function shootSheet(page, file, cells, layout) {
  // A page can only show local pictures when it is itself a local file.
  const draft = `${file}.html`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(draft, sheetHtml(cells, layout));
  try {
    await page.setViewportSize({ width: layout.columns * (layout.width + 24) + 24, height: 900 });
    await page.goto(pathToFileURL(draft).href);
    const broken = await page.$$eval('img', (images) => images.filter((i) => !i.naturalWidth).map((i) => i.src));
    if (broken.length) console.error(`unreadable pictures on ${path.basename(file)}: ${broken.join(', ')}`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 82, fullPage: true });
  } finally {
    await rm(draft, { force: true });
  }
  console.log(`${file} (${cells.length})`);
}

async function writeSheets(page, dataDir, limit) {
  const sites = (await readStudy(dataDir, limit)).filter((site) => !site.reference);
  const judged = sites.filter((site) => site.craft >= 0);
  if (!judged.length) throw new Error('no captured site has a craft score yet: judge the sites first');
  const out = path.join(dataDir, 'sheets');
  await rm(out, { recursive: true, force: true });

  // A site counts for its first and its second style; sites where it leads come first on the sheet.
  for (const style of new Set(judged.flatMap((site) => site.styles))) {
    const members = judged.filter((site) => site.styles.includes(style)).sort((a, b) => b.craft - a.craft || (b.style === style) - (a.style === style));
    if (members.length < MIN_STYLE) {
      console.log(`no sheet for ${style}: ${members.length} sites, under ${MIN_STYLE}`);
      continue;
    }
    const best = members.filter((site) => has(site, 'top-1440.jpg')).slice(0, PER_STYLE);
    await shootSheet(page, path.join(out, `${style}.jpg`), best.map(picture('top-1440.jpg')), { columns: 3, width: 720 });
  }

  const elements = path.join(out, 'elements');
  for (const [name, layout] of Object.entries(ELEMENTS)) {
    const best = judged.filter((site) => has(site, layout.shot)).slice(0, PER_ELEMENT);
    await shootSheet(page, path.join(elements, `${name}.jpg`), best.map(picture(layout.shot)), layout);
  }
  const headings = judged.filter((site) => has(site, TYPE.shot) && headingArea(site)).slice(0, PER_ELEMENT);
  await shootSheet(page, path.join(elements, 'type.jpg'), headings.map(typeCell), TYPE);

  for (const site of judged.filter((s) => moves(s) && has(s, ...FRAMES)).slice(0, PER_ELEMENT)) {
    const cells = FRAMES.map((frame, i) => `<figure><img src="${source(site, frame)}">${caption(i ? `frame ${i + 1}` : site.domain)}</figure>`);
    await shootSheet(page, path.join(out, 'motion', `${site.domain}.jpg`), cells, { columns: 6, width: 480 });
  }
}

async function shootSpecimens(page) {
  const folder = path.join(REPO, 'study', 'specimens');
  const files = existsSync(folder) ? (await readdir(folder)).filter((name) => name.endsWith('.html')).sort() : [];
  if (!files.length) throw new Error(`${folder} has no .html files`);
  const out = path.join(REPO, 'docs', 'images', 'styles');
  await mkdir(out, { recursive: true });
  // The first screen, with reduced motion so every part is in its final place.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const name of files) {
    await page.goto(pathToFileURL(path.join(folder, name)).href);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500);
    const file = path.join(out, `${path.basename(name, '.html')}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 86 });
    console.log(file);
  }
}

/** Reads --data and --limit; anything else a script accepts is passed in `more`. */
export function readArguments(usage, more = {}) {
  const { values } = parseArgs({ options: { data: { type: 'string' }, limit: { type: 'string' }, ...more } });
  if (values.limit !== undefined && !/^[1-9]\d*$/.test(values.limit)) throw new Error('--limit must be a whole number, 1 or more');
  if (!values.data && !values.specimens) throw new Error(usage);
  return { ...values, limit: values.limit ? Number(values.limit) : undefined };
}

async function main() {
  const options = readArguments('usage: sheet.mjs --data <dir> [--limit N], or sheet.mjs --specimens', { specimens: { type: 'boolean' } });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    if (options.specimens) await shootSpecimens(page);
    if (options.data) await writeSheets(page, path.resolve(options.data), options.limit);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(`sheet.mjs: ${error.message}`);
    process.exitCode = 1;
  });
}
