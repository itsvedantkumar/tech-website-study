#!/usr/bin/env node
// Builds the list of sites for the study: 500 of the most successful tech companies and 500 picked
// by design galleries, one row per registrable domain, plus one reference row outside the statistics.
//
//   node study/build-list.mjs --data <dir> [--limit N]
//
// Reads  <dir>/forbes.csv (name,list,url; optional) and the public sources below.
// Writes <dir>/sites.csv, <dir>/left-out.csv and <dir>/cache/ (one file per response, so a second
// run asks nobody again; delete a file to fetch it anew).
//
// Siteinspire, Land-book, Saaspo and Lapa answer scripts with a bot check and are left out; their
// places go to galleries that do not. (Siteinspire's open feed names no site addresses.)

import { createHash } from 'node:crypto';
import { resolve4 } from 'node:dns/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const USER_AGENT = 'tech-website-study/1.0 (design research)';
const COLUMNS = ['domain', 'url', 'name', 'source', 'group', 'segment', 'tags'];
const FULL = { rows: 1000, perGroup: 500 };
const REFERENCE = {
  domain: 'cluely.com', url: 'https://cluely.com/', name: 'Cluely', source: 'reference',
  group: 'reference', segment: 'ai', tags: ['AI'],
};

const YC = 'https://yc-oss.github.io/api/companies';
const SAAS_500 = 'https://raw.githubusercontent.com/CompanyEnrich/datasets/main/500-saas-companies.csv';
const SAAS_LANDING_PAGE = 'https://saaslandingpage.com/wp-json/wp/v2';
const AWWWARDS = 'https://www.awwwards.com';
const AWWWARDS_MAX_PAGES = 80;

// ---- Tables ----------------------------------------------------------------------------------

// The first line that holds one of a site's tags wins, so specific subjects come before broad ones
// ("AI" with "CRM" is sales software; "AI" with nothing more telling is AI).
const SEGMENTS = [
  ['crypto-web3', ['crypto', 'web3', 'crypto / web3', 'crypto web3', 'blockchain', 'defi', 'nft']],
  ['security', ['security', 'cybersecurity', 'information security', 'devsecops', 'identity', 'privacy', 'fraud prevention']],
  ['health', ['healthcare', 'health tech', 'digital health', 'healthcare it', 'healthcare services', 'consumer health and wellness', 'consumer health services', 'diagnostics', 'medical devices', 'telehealth', 'telemedicine', 'mental health', 'mental health tech', 'drug discovery and delivery', 'drug discovery', 'therapeutics', 'industrial bio', 'biotech', 'biotechnology', 'genomics', 'health & wellness', 'primary care']],
  ['hr-finance-ops', ['finance and accounting', 'human resources', 'recruiting and talent', 'hr', 'hr tech', 'recruiting', 'payroll', 'talent acquisition', 'employment services', 'legal', 'legaltech', 'legal services', 'operations', 'office management', 'procurement', 'finops', 'supply chain and logistics', 'supply chain', 'logistics', 'compliance']],
  ['fintech', ['fintech', 'finance', 'bank', 'insurance', 'payments', 'banking and exchange', 'credit and lending', 'consumer finance', 'asset management', 'financial services', 'neobank', 'lending', 'investing', 'trading', 'banking as a service']],
  ['education', ['education', 'educational services', 'edtech', 'elearning', 'ai-enhanced learning']],
  ['data-analytics', ['analytics', 'data', 'data analytics', 'online analytics', 'business intelligence', 'data services', 'data science', 'data engineering', 'big data', 'data visualization', 'market research']],
  ['infrastructure-cloud', ['infrastructure', 'cloud computing', 'cloud services', 'hosting', 'databases', 'telecommunications', 'data labeling']],
  ['developer-tools', ['devtools', 'developer tools', 'development tools', 'development', 'programming', 'engineering, product and design', 'api', 'apis', 'no-code', 'software development', 'web development', 'open source', 'aiops']],
  ['design-creative', ['design tool', 'design tools', 'design', 'graphic design tools', 'photography', 'video', 'audio production', 'creator economy']],
  ['sales-marketing', ['marketing', 'digital marketing', 'sales', 'sales enablement', 'crm', 'seo', 'customer support', 'customer service', 'advertising', 'online reviews', 'social media marketing']],
  ['commerce', ['e-commerce', 'ecommerce', 'marketplace', 'retail', 'retail tech', 'grocery', 'food and beverage', 'food & beverage', 'delivery', 'apparel and cosmetics']],
  ['hardware-devices', ['hardware', 'hard tech', 'robotics', 'manufacturing and robotics', 'aviation and space', 'aerospace', 'automotive', 'drones', 'consumer electronics', 'iot', 'satellites', 'energy', 'climate', 'defense', '3d printing']],
  ['ai', ['ai', 'artificial intelligence', 'generative ai', 'machine learning', 'deep learning', 'ai assistant', 'conversational ai', 'nlp', 'computer vision', 'speech recognition', 'ai 50']],
  ['productivity-collaboration', ['productivity', 'collaboration', 'automation', 'workflow automation', 'cloud collaboration', 'scheduling', 'remote work', 'documents', 'messaging', 'event management', 'communication']],
  ['consumer-app', ['consumer', 'mobile app', 'mobile apps', 'mobile & apps', 'social media', 'social', 'social network', 'social networking', 'community', 'dating', 'gaming', 'content', 'home and personal', 'transportation services', 'travel, leisure and tourism', 'travel', 'fitness', 'entertainment', 'media', 'digital media', 'podcasting', 'streaming services']],
  ['other', ['real estate', 'proptech', 'housing and real estate', 'construction', 'agriculture', 'government', 'govtech']],
];
const SEGMENT_BY_TAG = SEGMENTS.map(([segment, tags]) => [segment, new Set(tags)]);

// A source's own label that says the row is not a technology product.
const NOT_TECH = new Set([
  'law', 'music', 'geophysics', 'architecture', 'standards', 'unspecified', 'nonprofit company',
]);
const FORBES_LISTS = { cloud100: ['Cloud 100'], ai50: ['AI 50'], both: ['Cloud 100', 'AI 50'] };
// Awwwards files portfolios, agencies and campaigns under "Technology" too. A site is taken when it
// is tagged as a young company and no tag says it is something else.
const AWWWARDS_PRODUCT = 'startups';
const AWWWARDS_NOT_PRODUCT = new Set([
  'design agencies', 'portfolio', 'experimental', 'art & illustration', 'culture & education', 'fashion', 'music & sound',
  'events', 'games & entertainment', 'architecture', 'film & tv', 'food & drink', 'hotel / restaurant', 'institutions',
  'luxury', 'magazine / newspaper / blog', 'photography', 'promotional', 'real estate', 'social responsibility', 'sports',
  'travel & tourism', 'wedding',
]);
const SELLS_SERVICES = /\b(agency|portfolio|consultan(t|ts|cy)|vc fund|venture capital|development (team|company)|compliance services|hire vetted|(design|branding|digital) studio|(website|framer|webflow|figma|shopify|notion) (templates?|themes?))\b/i;
// The same for the four hand-picked galleries, by their own labels.
const GALLERY_NOT_PRODUCT = new Set([
  'agency', 'portfolio', 'personal', 'production studio', 'consulting', 'venture capital', 'architecture interior design',
  'blog', 'directory', 'type foundry', 'magazine', 'publisher', 'editorial', 'fashion', 'museum gallery', 'online gallery',
  'festival conference', 'template', 'assets', 'shops', 'branding', 'typography', 'art museums', 'professional services',
]);
const MINIMAL_PRODUCT_TAGS = ['startup', 'saas', 'ai', 'software', 'app', 'platform', 'tools', 'programming', 'crypto-web3', 'security'];
const A1_PRODUCT_CATEGORIES = ['software', 'ai', 'development', 'productivity', 'data', 'security', 'finance', 'hardware'];
const CURATED_PRODUCT_CATEGORIES = [
  'artificial-intelligence', 'web-apps', 'development-tools', 'productivity', 'tech', 'finance', 'design-tools', 'desktop-apps', 'mobile-apps', 'web3',
];
// Galleries' own addresses, their sponsors' banners, and addresses that serve something other than a home page.
const NEVER = new Set([
  'cluely.com', 'saaslandingpage.com', 'saasinterface.com', 'awwwards.com', 'siteinspire.com', 'land-book.com', 'saaspo.com', 'lapa.ninja',
  'example.com', 'googletagmanager.com', 'urldefense.com', 'matrix.to', 'orcd.co', 'dub.link', 'grsm.io',
]);
const PARKING = new Set(['hugedomains.com', 'sedo.com', 'dan.com', 'afternic.com', 'godaddy.com', 'atom.com', 'sav.com', 'parkingcrew.net']);
// Gallery entries read by hand and found to be services, funds, template shops, places, events or
// essays, which their titles do not show.
const NOT_A_PRODUCT = new Set([
  '108.supply', '18theses.com', '3moons.it', 'bestwebsitetemplate.com', 'builderstable.net', 'convoyinteractive.com', 'crafted.is',
  'cryox.be', 'definedvc.com', 'dtaalliance.org', 'field.io', 'flowlifeindia.com', 'frequencybreathwork.com', 'indisea.com', 'infinitefield.xyz',
  'infinitytechstack.uk', 'junabase.com', 'karoliskosas.com', 'makingsoftware.co', 'motionsites.ai', 'mynobs.co', 'oioi.co', 'oracal.world', 'ose-engineering.fr',
  'oxigen.sa', 'qvery.ai', 'sitetrip.be', 'spotstravel.co', 'studio-office.fun', 'supremesupreme.co.nz', 'tahitinumerique.pf',
  'thefounder.biz', 'themonolithproject.net', 'thesupply.com', 'ttm.supply', 'ustwo.com', 'workingfrom.com',
]);
// Hosts where every subdomain is a different owner's site.
const SHARED_HOSTS = [
  'framer.website', 'framer.app', 'framer.ai', 'framer.media', 'webflow.io', 'vercel.app', 'netlify.app', 'github.io',
  'pages.dev', 'workers.dev', 'notion.site', 'carrd.co', 'myshopify.com', 'wixsite.com', 'herokuapp.com', 'web.app',
  'lovable.app', 'replit.app', 'fly.dev', 'onrender.com', 'super.site', 'substack.com', 'wordpress.com',
];
const COUNTRY_SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gob', 'gen', 'web']);

// ---- Pure functions (covered by build-list.test.mjs) -------------------------------------------

function hostOf(address) {
  if (!address) return null;
  const text = String(address).trim();
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !/\.[a-z][a-z0-9-]+$/.test(url.hostname)) return null;
  return url.hostname;
}

export function registrableDomain(address) {
  const host = hostOf(address);
  if (!host) return null;
  const labels = host.split('.');
  const shared = SHARED_HOSTS.find((suffix) => host.endsWith(`.${suffix}`));
  if (shared) return labels.slice(-(shared.split('.').length + 1)).join('.');
  const country = labels.at(-1).length === 2 && COUNTRY_SECOND_LEVEL.has(labels.at(-2));
  return labels.slice(country ? -3 : -2).join('.');
}

export function segmentFor(tags) {
  const wanted = tags.map((tag) => tag.trim().toLowerCase());
  return SEGMENT_BY_TAG.find(([, known]) => wanted.some((tag) => known.has(tag)))?.[0] ?? '';
}

export function isAllowed(robotsTxt, pathAndQuery) {
  const rules = { ours: [], everyone: [] };
  let agents = [];
  let inRules = false;
  for (const line of robotsTxt.split(/\r?\n/)) {
    const match = line.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!match) continue;
    const [key, value] = [match[1].toLowerCase(), match[2]];
    if (key === 'user-agent') {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true;
      if (!value) continue;
      if (agents.includes('tech-website-study')) rules.ours.push([key, value]);
      if (agents.includes('*')) rules.everyone.push([key, value]);
    }
  }
  let verdict = { length: -1, allowed: true };
  for (const [key, pattern] of rules.ours.length ? rules.ours : rules.everyone) {
    const source = pattern.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$(?!$)/g, '\\$');
    if (!new RegExp(`^${source}`).test(pathAndQuery)) continue;
    const allowed = key === 'allow';
    if (pattern.length > verdict.length || (pattern.length === verdict.length && allowed)) {
      verdict = { length: pattern.length, allowed };
    }
  }
  return verdict.allowed;
}

const AT_HOME = /^\/([a-z]{2}([-_][a-z]{2,4})?|home|index\.html?)?\/?$/i;

// Galleries also show subpages, campaign hosts, template demos and agencies. Only a product's own
// home page can stand for the product.
export function galleryFault({ name, address }) {
  const { hostname, pathname } = new URL(address);
  if (SHARED_HOSTS.some((suffix) => hostname.endsWith(`.${suffix}`))) return 'template demo on a shared host';
  if (hostname.replace(/^www\./, '') !== registrableDomain(address) || !AT_HOME.test(pathname)) return 'subpage or campaign, not a home page';
  if (SELLS_SERVICES.test(name) || NOT_A_PRODUCT.has(registrableDomain(address))) return 'not a product (agency, portfolio or fund)';
  return null;
}

const squeeze = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

// Some source rows carry another company's name; the address is the more reliable half.
function nameFor(name, domain) {
  const label = squeeze(domain.split('.')[0]);
  const fits = squeeze(name).includes(label) || name.split(/[^\p{L}\p{N}]+/u).some((word) => word.length > 2 && label.includes(squeeze(word) || '\0'));
  return fits ? name : domain;
}

// `answer` is what the site's own home page replied: { status, finalUrl, title } or { error }.
// Returns { site } with the address it really lives at, or { reason } when it is left out.
export function resolveSite(site, answer) {
  if (['ENOTFOUND', 'ENODATA', 'ESERVFAIL'].includes(answer.error)) return { reason: `dead name (${answer.error})` };
  if (answer.error === 'CERT_HAS_EXPIRED') return { reason: 'expired certificate' };
  // Any other failure or refusal may be about us, not the site: the capture's browser decides, at the listed address.
  if (answer.error || answer.status === null || answer.status >= 400) return { site };

  const final = new URL(answer.finalUrl);
  const domain = registrableDomain(answer.finalUrl);
  if (!domain) return { reason: `leads to ${final.host}` };
  if ((domain !== site.domain && PARKING.has(domain)) || /\b(domain|is) (is )?for sale\b/i.test(answer.title ?? '')) {
    return { reason: 'domain for sale' };
  }
  if (/^site not found\b/i.test(answer.title ?? '')) return { reason: 'site not found' };
  if (NEVER.has(domain) || NOT_A_PRODUCT.has(domain)) return { reason: `leads to ${domain}` };
  if (/^(app|login|signin|auth|accounts?|dashboard)\./.test(final.hostname)) return { reason: 'opens a sign-in page' };
  const url = `https://${final.host}/`;
  if (domain === site.domain) return { site: { ...site, url } };

  // Sent to a country's own address (kaspersky.co.in): the listed one is the company's home.
  if (domain.split('.').length > 2 && site.domain === `${domain.split('.')[0]}.com`) return { site };
  if (final.host.replace(/^www\./, '') !== domain || !AT_HOME.test(final.pathname)) return { reason: `now part of ${domain}` };
  return { site: { ...site, domain, url, name: nameFor(site.name, domain) } };
}

// Quota of each source first, then the rest of the sources named in `fill`, one entry per domain.
function inOrder(stages, fill) {
  const taken = new Map();
  const rest = [];
  for (const { source, quota, items } of stages) {
    let left = quota;
    for (const item of items) {
      if (taken.has(item.domain)) continue;
      if (left > 0) {
        taken.set(item.domain, item);
        left -= 1;
      } else if (fill.includes(source)) {
        rest.push(item);
      }
    }
  }
  rest.sort((a, b) => fill.indexOf(a.source) - fill.indexOf(b.source));
  for (const item of rest) if (!taken.has(item.domain)) taken.set(item.domain, item);
  return [...taken.values()];
}

// A site that is both successful and in a gallery is one row that counts in each group. Every such
// overlap frees a row, which goes to the next successful company, until the total is exact.
export function selectRows({ success, design, fill }, { rows, perGroup }) {
  const successful = inOrder(success, fill);
  const admired = inOrder(design, fill);
  if (admired.length < perGroup) throw new Error(`design: only ${admired.length} sites for ${perGroup} places`);
  const admiredByDomain = new Map(admired.map((item) => [item.domain, item]));

  const chosen = [];
  let overlap = 0;
  for (const item of successful) {
    if (chosen.length >= perGroup && chosen.length + perGroup - overlap >= rows) break;
    chosen.push(item);
    if (admiredByDomain.has(item.domain)) overlap += 1;
  }
  if (chosen.length + perGroup - overlap < rows) {
    throw new Error(`success: only ${successful.length} sites, ${rows - (chosen.length + perGroup - overlap)} rows short`);
  }

  const result = chosen.map((item) => {
    const twin = admiredByDomain.get(item.domain);
    if (!twin) return { ...item, group: 'success' };
    return { ...item, group: 'both', source: `${item.source}+${twin.source}`, segment: item.segment || twin.segment, tags: [...new Set([...item.tags, ...twin.tags])] };
  });
  const inBoth = new Set(chosen.map((item) => item.domain));
  for (const item of admired) {
    if (result.length === rows) break;
    if (!inBoth.has(item.domain)) result.push({ ...item, group: 'design' });
  }
  return result;
}

export function toCsv(rows, columns) {
  const cell = (value) => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `${[columns, ...rows.map((row) => columns.map((column) => row[column]))].map((line) => line.map(cell).join(',')).join('\n')}\n`;
}

export function parseCsv(text) {
  const lines = [[]];
  let cell = '';
  let quoted = false;
  const endCell = () => { lines.at(-1).push(cell); cell = ''; };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') endCell();
    else if (char === '\n') { endCell(); lines.push([]); } else if (char !== '\r') cell += char;
  }
  if (cell || lines.at(-1).length) endCell(); else lines.pop();
  const [header, ...rows] = lines;
  return rows.map((row) => Object.fromEntries(header.map((column, i) => [column, row[i] ?? ''])));
}

// ---- Fetching: one request a second per host, robots.txt obeyed, cached, stops when refused ------

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

class Refused extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

class Fetcher {
  #cacheDir;
  #nextTurn = new Map();
  #robots = new Map();

  constructor(cacheDir) { this.#cacheDir = cacheDir; }

  async #cached(key, produce) {
    const file = path.join(this.#cacheDir, `${createHash('sha256').update(key).digest('hex').slice(0, 24)}.json`);
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const value = await produce();
    await writeFile(file, JSON.stringify(value));
    return value;
  }

  async #request(url, timeout) {
    const { host } = new URL(url);
    const turn = Math.max(Date.now(), this.#nextTurn.get(host) ?? 0);
    this.#nextTurn.set(host, turn + 1000);
    await sleep(Math.max(0, turn - Date.now()));
    const response = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(timeout) });
    return { status: response.status, finalUrl: response.url, retryAfter: Number(response.headers.get('retry-after')) || 0, body: await response.text() };
  }

  #mayFetch(url, timeout) {
    const { origin, pathname, search } = new URL(url);
    if (!this.#robots.has(origin)) {
      this.#robots.set(origin, this.#cached(`robots ${origin}`, async () => {
        const { status, body } = await this.#request(`${origin}/robots.txt`, timeout);
        return status === 200 && !/^\s*</.test(body) ? body : '';
      }));
    }
    return this.#robots.get(origin).then((text) => isAllowed(text, pathname + search));
  }

  // A page of a source. `extract` keeps only the facts needed, so no page is stored whole.
  async source(url, extract) {
    return this.#cached(`source ${url}`, async () => {
      if (!(await this.#mayFetch(url, 60_000))) throw new Refused(`robots.txt disallows ${url}`);
      for (let attempt = 1; ; attempt += 1) {
        let answer;
        try {
          answer = await this.#request(url, 60_000);
        } catch (error) {
          if (attempt === 3) throw new Error(`${url} did not answer (${error.cause?.code ?? error.name})`, { cause: error });
          await sleep(5000 * attempt);
          continue;
        }
        const { status, retryAfter, body } = answer;
        if (status === 200) return extract(body);
        if (/Security Checkpoint|Just a moment|challenge-platform/i.test(body)) throw new Refused(`${url} answers scripts with a bot check`);
        if ((status !== 429 && status < 500) || attempt === 3) throw new Refused(`${url} answered ${status}`, status);
        await sleep(Math.max(retryAfter, 30 * attempt) * 1000);
      }
    });
  }

  // Does a listed company's home page answer, and where does it live now? A failure is not cached,
  // so a bad moment on our side does not strike a site off for good.
  async home(url) {
    for (let attempt = 1; ; attempt += 1) {
      if (attempt > 1) await sleep(15_000 * (attempt - 1));
      try {
        return await this.#cached(`home ${url}`, async () => {
          // Asked first and outside fetch: Node looks names up on four threads, and a few dead
          // domains there hold up every other site until it times out.
          await resolve4(new URL(url).hostname);
          if (!(await this.#mayFetch(url, 20_000))) return { status: null, finalUrl: url };
          const { status, finalUrl, body } = await this.#request(url, 20_000);
          return { status, finalUrl, title: decode(body.match(/<title[^>]*>([^<]*)/i)?.[1] ?? '').trim() };
        });
      } catch (error) {
        this.#robots.delete(new URL(url).origin);
        // An aborted request carries a number as its code; its name is the telling part.
        const code = [error.cause?.code, error.code].find((value) => typeof value === 'string') ?? error.name;
        if (attempt === 2 || !/TIMEOUT|TimeoutError|ECONNRESET|EAI_AGAIN|ESERVFAIL/.test(code)) return { error: code };
      }
    }
  }
}

async function inParallel(items, width, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const decode = (html) => html.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex, dec, named) =>
(hex || dec ? String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)) : ENTITIES[named] ?? whole));

// ---- Sources ---------------------------------------------------------------------------------

async function ycCompanies(fetcher, size) {
  const facts = (body) => JSON.parse(body).map((c) => ({
    name: c.name, address: c.website, active: c.status === 'Active', team: c.team_size ?? 0, tags: [...new Set([c.subindustry.split(' -> ').at(-1), ...c.tags])], category: c.nonprofit ? 'nonprofit company' : c.subindustry.split(' -> ').at(-1),
  }));
  const top = await fetcher.source(`${YC}/top.json`, facts);
  const all = await fetcher.source(`${YC}/all.json`, facts);
  const largest = all.filter((c) => c.active).sort((a, b) => b.team - a.team);
  return [...top, ...largest].slice(0, size);
}

async function saasCompanies(fetcher, size) {
  const rows = await fetcher.source(SAAS_500, (body) => parseCsv(body).map((r) => ({
    name: r.Name, address: r.URL, tags: [r.Category, ...r.Keywords.split(',')].map((t) => t.trim()).filter(Boolean), category: r.Category,
  })));
  // Its keywords are guesses ("X Corp" gets "security"); only the category gives a segment.
  return rows.slice(0, size).map((r) => ({ ...r, segment: segmentFor([r.category]), name: nameFor(r.name, registrableDomain(r.address) ?? '') }));
}

async function forbesCompanies(dataDir, size) {
  let text;
  try {
    text = await readFile(path.join(dataDir, 'forbes.csv'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.error('forbes.csv is absent: its places go to YC companies');
    return [];
  }
  return parseCsv(text).slice(0, size).map((r) => ({ name: r.name, address: r.url, tags: FORBES_LISTS[r.list] ?? [] }));
}

async function* saasLandingPages(fetcher, size) {
  const names = new Map(await fetcher.source(`${SAAS_LANDING_PAGE}/tags?per_page=100&_fields=id,name`, (body) =>
    JSON.parse(body).map((t) => [t.id, decode(t.name)])));
  // This site always answers page 1 with 14 posts, whatever `per_page` says, so 14 is the only size
  // that skips none.
  const perPage = 14;
  for (let page = 1, left = size; left > 0; page += 1) {
    let posts;
    try {
      posts = await fetcher.source(`${SAAS_LANDING_PAGE}/posts?per_page=${perPage}&page=${page}&_fields=id,link,title,tags`, (body) =>
        JSON.parse(body).map((p) => ({ link: p.link, name: decode(p.title.rendered), tags: p.tags })));
    } catch (error) {
      if (error.status === 400) return; // WordPress's answer to a page past the last one
      throw error;
    }
    for (const post of posts.slice(0, left)) {
      const address = await fetcher.source(post.link, (body) => decode(body.match(/<a id="ext-link-\d+"[^>]*href="([^"]+)"/)?.[1] ?? ''));
      yield { name: post.name, address, tags: post.tags.map((id) => names.get(id)).filter(Boolean), fromGallery: true };
    }
    left -= posts.length;
    if (!posts.length) return;
  }
}

async function* awwwardsProducts(fetcher, size) {
  let left = size;
  for (let page = 1; page <= AWWWARDS_MAX_PAGES; page += 1) {
    const listed = await fetcher.source(`${AWWWARDS}/websites/technology/?page=${page}`, (body) =>
      [...body.matchAll(/data-collectable-model-value="([^"]+)"/g)].map((m) => {
        const { slug, title, tags } = JSON.parse(decode(m[1]));
        return { slug, name: title, tags };
      }));
    if (!listed.length) return;
    for (const { slug, name, tags } of listed) {
      const lower = tags.map((tag) => tag.toLowerCase());
      if (!lower.includes(AWWWARDS_PRODUCT) || lower.some((tag) => AWWWARDS_NOT_PRODUCT.has(tag))) continue;
      const address = await fetcher.source(`${AWWWARDS}/sites/${slug}`, (body) =>
        decode(body.match(/<a class="toolbar-bts__item" href="(https?:[^"]+)"/)?.[1] ?? ''));
      // Its tags describe how the site was made, not what the product does, so they give no segment.
      yield { name, address, tags, segment: '', fromGallery: true, checkTitle: true };
      left -= 1;
      if (left === 0) return;
    }
  }
}

const productLabels = (labels) => !labels.some((label) => GALLERY_NOT_PRODUCT.has(label.toLowerCase()));

async function* minimalGallery(fetcher, size) {
  const api = 'https://minimal.gallery/wp-json/wp/v2';
  const tags = await fetcher.source(`${api}/tags?per_page=100&_fields=id,slug`, (body) => JSON.parse(body));
  const names = new Map(tags.map((tag) => [tag.id, tag.slug.replaceAll('-', ' ')]));
  const wanted = tags.filter((tag) => MINIMAL_PRODUCT_TAGS.includes(tag.slug)).map((tag) => tag.id).join(',');
  let left = size;
  for (let page = 1; ; page += 1) {
    const posts = await fetcher.source(`${api}/posts?tags=${wanted}&per_page=100&page=${page}&_fields=link,title,tags`, (body) =>
      JSON.parse(body).map((p) => ({ link: p.link, name: decode(p.title.rendered), tags: p.tags })));
    for (const post of posts) {
      const labels = post.tags.map((id) => names.get(id)).filter(Boolean);
      if (!productLabels(labels)) continue;
      const address = await fetcher.source(post.link, (body) =>
        decode(body.match(/class="single-post-gallery-button" href="(https?:[^"]+)"/)?.[1] ?? ''));
      yield { name: post.name, address, tags: labels, fromGallery: true, checkTitle: true };
      left -= 1;
      if (left === 0) return;
    }
    if (posts.length < 100) return;
  }
}

// Page 1 of every category, then page 2 of every category: the newest of each before the older.
async function* a1Gallery(fetcher, size) {
  const seen = new Set();
  let left = size;
  for (let page = 1; page <= 5; page += 1) {
    for (const category of A1_PRODUCT_CATEGORIES) {
      const slugs = await fetcher.source(`https://www.a1.gallery/category/${category}${page > 1 ? `?page=${page}` : ''}`, (body) =>
        [...new Set([...body.matchAll(/<a [^>]*href="\/website\/([^"/]+)"/g)].map((m) => m[1]))]);
      // An even share per category, so that the first one does not fill the pool.
      for (const slug of slugs.filter((s) => !seen.has(s)).slice(0, Math.ceil(size / A1_PRODUCT_CATEGORIES.length))) {
        seen.add(slug);
        const entry = await fetcher.source(`https://www.a1.gallery/website/${slug}`, (body) => {
          const site = body.match(/"mainEntity":\{"@type":"WebSite","name":("(?:[^"\\]|\\.)*"),"url":("(?:[^"\\]|\\.)*")/);
          const labels = body.slice(body.indexOf('<h1')).split('Similar websites')[0];
          return {
            name: site ? JSON.parse(site[1]) : slug,
            address: site ? JSON.parse(site[2]) : '',
            tags: [...new Set([...labels.matchAll(/href="\/(?:type|category)\/([^"/]+)"/g)].map((m) => m[1].replaceAll('-', ' ')))],
          };
        });
        if (!productLabels(entry.tags)) continue;
        yield { ...entry, fromGallery: true, checkTitle: true };
        left -= 1;
        if (left === 0) return;
      }
    }
  }
}

async function* curatedDesign(fetcher, size) {
  const seen = new Set();
  let left = size;
  for (const category of CURATED_PRODUCT_CATEGORIES) {
    const ids = await fetcher.source(`https://curated.design/inspiration/${category}/`, (body) =>
      [...new Set([...body.matchAll(/\/sites\/s\/(\d+)\//g)].map((m) => m[1]))]);
    for (const id of ids.filter((i) => !seen.has(i)).slice(0, Math.ceil((size * 2) / CURATED_PRODUCT_CATEGORIES.length))) {
      seen.add(id);
      const entry = await fetcher.source(`https://curated.design/sites/s/${id}/`, (body) => {
        const site = body.match(/"about":\{"@type":"WebSite","name":("(?:[^"\\]|\\.)*"),"url":("(?:[^"\\]|\\.)*")/);
        return {
          name: site ? JSON.parse(site[1]) : id,
          address: site ? JSON.parse(site[2]) : '',
          tags: [...new Set([...body.matchAll(/<a href="\/inspiration\/([^"/]+)\/" class="text-sm/g)].map((m) => m[1].replaceAll('-', ' ')))],
        };
      });
      if (!productLabels(entry.tags)) continue;
      yield { ...entry, fromGallery: true, checkTitle: true };
      left -= 1;
      if (left === 0) return;
    }
  }
}

async function httpster(fetcher, size) {
  const found = [];
  for (let page = 1; page <= 3 && found.length < size; page += 1) {
    const listed = await fetcher.source(`https://httpster.net/type/application-or-software/${page > 1 ? `page/${page}/` : ''}`, (body) =>
      [...body.matchAll(/class="Preview__title"[^>]*>([^<]*)<\/a><a class="Preview__ext" href="([^"]+)"/g)].map((m) => ({ name: decode(m[1]), address: decode(m[2]) })));
    found.push(...listed);
    if (!listed.length) break;
  }
  return found.slice(0, size).map((entry) => ({ ...entry, tags: ['application or software'], fromGallery: true, checkTitle: true }));
}

// ---- Main ------------------------------------------------------------------------------------

// Turns a source's rows into sites whose home page answers; what is dropped goes to `leftOut`.
async function usable(fetcher, source, found, leftOut) {
  const checked = await inParallel(found, 12, async ({ name, address, tags, category, segment, fromGallery, checkTitle }) => {
    const domain = registrableDomain(address);
    const drop = (reason) => { leftOut.push({ source, name, address, reason }); return null; };
    if (!domain) return drop('no address');
    if (NEVER.has(domain)) return drop('not a product home page');
    if (category && NOT_TECH.has(category.toLowerCase())) return drop(`not a tech product (${category})`);
    const fault = fromGallery && galleryFault({ name, address });
    if (fault) return drop(fault);
    const site = { domain, url: `https://${hostOf(address)}/`, name, source, tags, segment: segment ?? ((category && segmentFor([category])) || segmentFor(tags)) };
    const answer = await fetcher.home(site.url);
    if (checkTitle && SELLS_SERVICES.test(answer.title ?? '')) return drop('not a product (agency, portfolio or fund)');
    const result = resolveSite(site, answer);
    return result.site ?? drop(result.reason);
  });
  return checked.filter(Boolean);
}

async function main() {
  const { values } = parseArgs({ options: { data: { type: 'string' }, limit: { type: 'string' } } });
  if (!values.data) throw new Error('usage: build-list.mjs --data <dir> [--limit N]');
  const rows = values.limit === undefined ? FULL.rows : Number(values.limit);
  if (!Number.isInteger(rows) || rows < 2 || rows > FULL.rows) throw new Error(`--limit must be a whole number from 2 to ${FULL.rows}`);
  const scale = (count) => Math.ceil((count * rows) / FULL.rows);
  // Node gives each address 250 ms to connect, too little on a busy line: live sites look dead.
  setDefaultAutoSelectFamilyAttemptTimeout(5000);
  const fetcher = new Fetcher(path.join(values.data, 'cache'));
  await mkdir(path.join(values.data, 'cache'), { recursive: true });

  // Each pool is larger than its quota: some addresses are dead, doubled or not products.
  const stages = [
    { kind: 'success', source: 'yc', quota: 250, load: () => ycCompanies(fetcher, scale(900)) },
    { kind: 'success', source: 'saas-500', quota: 150, load: () => saasCompanies(fetcher, scale(500)) },
    { kind: 'success', source: 'forbes', quota: 100, load: () => forbesCompanies(values.data, scale(200)) },
    { kind: 'design', source: 'saaslandingpage', quota: 200, load: () => saasLandingPages(fetcher, scale(300)) },
    { kind: 'design', source: 'awwwards', quota: 90, load: () => awwwardsProducts(fetcher, scale(180)) },
    { kind: 'design', source: 'minimal.gallery', quota: 70, load: () => minimalGallery(fetcher, scale(160)) },
    { kind: 'design', source: 'a1.gallery', quota: 70, load: () => a1Gallery(fetcher, scale(180)) },
    { kind: 'design', source: 'curated.design', quota: 50, load: () => curatedDesign(fetcher, scale(130)) },
    { kind: 'design', source: 'httpster', quota: 15, load: () => httpster(fetcher, scale(25)) },
  ];
  const leftOut = [];
  // What a source gave before it refused is kept.
  await Promise.all(stages.map(async (stage) => {
    stage.found = [];
    try {
      for await (const row of await stage.load()) stage.found.push(row);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      console.error(`${stage.source}: stopped, ${error.message}`);
    }
  }));
  // One source after the other: too many connections at once time out and look like dead sites.
  const loaded = [];
  for (const { kind, source, quota, found } of stages) {
    const items = await usable(fetcher, source, found, leftOut);
    console.error(`${source}: ${found.length} listed, ${items.length} usable`);
    loaded.push({ kind, source, quota: scale(quota), items });
  }

  const selected = selectRows({
    success: loaded.filter((stage) => stage.kind === 'success'),
    design: loaded.filter((stage) => stage.kind === 'design'),
    fill: ['forbes', 'yc', 'minimal.gallery', 'a1.gallery', 'curated.design', 'httpster'],
  }, { rows, perGroup: scale(FULL.perGroup) });
  const asCsv = [...selected, REFERENCE].map((row) => ({ ...row, tags: row.tags.join(';') }));
  await writeFile(path.join(values.data, 'sites.csv'), toCsv(asCsv, COLUMNS));
  await writeFile(path.join(values.data, 'left-out.csv'), toCsv(leftOut, ['source', 'name', 'address', 'reason']));

  for (const column of ['source', 'group', 'segment']) {
    const counts = Map.groupBy(selected, (row) => row[column] || '(blank)');
    console.log(`${column}: ${[...counts].sort((a, b) => b[1].length - a[1].length).map(([key, list]) => `${key} ${list.length}`).join(', ')}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
