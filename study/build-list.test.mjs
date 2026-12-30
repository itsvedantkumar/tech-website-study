import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  galleryFault, isAllowed, parseCsv, registrableDomain, resolveSite, segmentFor, selectRows, toCsv,
} from './build-list.mjs';

const site = (domain, source = 'yc', extra = {}) =>
({ domain, url: `https://${domain}/`, name: domain, source, tags: [], ...extra });
const many = (prefix, count, source) =>
  Array.from({ length: count }, (_, i) => site(`${prefix}${i}.com`, source));

test('registrableDomain joins subdomains but keeps country suffixes and hosted sites apart', () => {
  assert.equal(registrableDomain('https://www.Stripe.com/en-gb?x=1'), 'stripe.com');
  assert.equal(registrableDomain('go.givecampus.com'), 'givecampus.com');
  assert.equal(registrableDomain('https://laika.com.co/'), 'laika.com.co');
  assert.equal(registrableDomain('https://shop.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('https://relay.framer.website/'), 'relay.framer.website');
  assert.equal(registrableDomain('https://daily.co'), 'daily.co');
  assert.equal(registrableDomain('https://x.com'), 'x.com');
});

test('registrableDomain rejects what is not a web address', () => {
  for (const bad of ['', null, 'not a url', 'mailto:a@b.com', 'http://localhost:3000', 'http://10.0.0.1']) {
    assert.equal(registrableDomain(bad), null, String(bad));
  }
});

test('segmentFor prefers the specific tag, ignores case and stays blank when nothing maps', () => {
  assert.equal(segmentFor(['AI', 'CRM']), 'sales-marketing');
  assert.equal(segmentFor(['ai', 'B2B']), 'ai');
  assert.equal(segmentFor(['Banking and Exchange']), 'fintech');
  assert.equal(segmentFor(['B2B', 'SaaS']), '');
});

test('isAllowed follows the longest matching robots rule for our agent', () => {
  const robots = [
    'User-agent: GPTBot', 'Disallow: /', '',
    'User-agent: *', 'Disallow: /websites/?', 'Disallow: /*/likes$', 'Disallow: /private/', 'Allow: /private/ok',
  ].join('\n');
  assert.equal(isAllowed(robots, '/websites/technology/?page=2'), true);
  assert.equal(isAllowed(robots, '/websites/?page=2'), false);
  assert.equal(isAllowed(robots, '/sites/likes'), false);
  assert.equal(isAllowed(robots, '/private/x'), false);
  assert.equal(isAllowed(robots, '/private/ok'), true);
  assert.equal(isAllowed('User-agent: *\nDisallow:', '/x'), true);
});

test('resolveSite follows a renamed company home and drops dead, swallowed and parked ones', () => {
  const notion = site('notion.so', 'saas-500', { name: 'Notion' });
  assert.deepEqual(
    pick(resolveSite(notion, { status: 200, finalUrl: 'https://www.notion.com/' })),
    { domain: 'notion.com', url: 'https://www.notion.com/', name: 'Notion' });
  assert.deepEqual(
    pick(resolveSite(site('heap.io', 'yc', { name: 'Heap' }), { status: 200, finalUrl: 'https://contentsquare.com/' })),
    { domain: 'contentsquare.com', url: 'https://contentsquare.com/', name: 'contentsquare.com' });
  assert.match(resolveSite(site('segment.com'), { status: 200, finalUrl: 'https://www.twilio.com/en-us/segment' }).reason, /twilio\.com/);
  assert.match(resolveSite(site('old-name.com'), { status: 200, finalUrl: 'https://dtaalliance.org/' }).reason, /dtaalliance/);
  assert.match(resolveSite(site('hellosign.com'), { status: 200, finalUrl: 'https://sign.dropbox.com/' }).reason, /dropbox\.com/);
  assert.match(resolveSite(site('gone.com'), { error: 'ENOTFOUND' }).reason, /dead name/);
  assert.match(resolveSite(site('gone.com'), { error: 'CERT_HAS_EXPIRED' }).reason, /expired/);
  assert.match(resolveSite(site('gone.com'), { status: 200, finalUrl: 'https://www.hugedomains.com/domain_profile.cfm' }).reason, /for sale/);
  assert.match(resolveSite(site('gone.com'), { status: 200, finalUrl: 'https://gone.com/', title: 'gone.com is for sale' }).reason, /for sale/);
  assert.match(resolveSite(site('gone.com'), { status: 200, finalUrl: 'https://gone.com/', title: 'Site Not Found | Framer' }).reason, /not found/);
});

test('resolveSite keeps a site that refuses or times out for a script, at its listed address', () => {
  for (const answer of [{ error: 'UND_ERR_CONNECT_TIMEOUT' }, { status: 402 }, { status: 429 }, { status: 463 }]) {
    assert.equal(resolveSite(site('airbnb.com'), answer).site?.url, 'https://airbnb.com/');
  }
  const kept = resolveSite(site('udemy.com'), { status: 403, finalUrl: 'https://udemy.com/' });
  assert.equal(kept.site.url, 'https://udemy.com/');
});

test('resolveSite does not take the country site we happen to be sent to for the company home', () => {
  const kept = resolveSite(site('kaspersky.com'), { status: 200, finalUrl: 'https://www.kaspersky.co.in/' });
  assert.deepEqual(pick(kept), { domain: 'kaspersky.com', url: 'https://kaspersky.com/', name: 'kaspersky.com' });
});

test('galleryFault keeps product home pages and drops subpages, campaign hosts, demos and agencies', () => {
  assert.equal(galleryFault({ name: 'Teamtailor', address: 'https://www.teamtailor.com/en-us/?ref=x' }), null);
  assert.match(galleryFault({ name: 'Workers', address: 'https://workers.cloudflare.com/' }), /home page/);
  assert.match(galleryFault({ name: 'Atlas', address: 'https://chatgpt.com/atlas/' }), /home page/);
  assert.match(galleryFault({ name: 'Ballance', address: 'https://ballance.framer.website/' }), /demo/);
  assert.match(galleryFault({ name: 'The Cape Agency', address: 'https://thecape.agency/' }), /not a product/);
});

test('selectRows gives exact totals, one row per domain, and marks sites found in both', () => {
  const success = [
    { source: 'yc', quota: 25, items: many('yc', 200, 'yc') },
    { source: 'saas-500', quota: 25, items: [site('yc3.com', 'saas-500'), ...many('saas', 40, 'saas-500')] },
  ];
  // yc7 sits past the design quota, yet it is admired as well and must be marked so.
  const design = [
    { source: 'saaslandingpage', quota: 50, items: [site('yc1.com', 'saaslandingpage'), ...many('d', 80, 'saaslandingpage'), site('yc7.com', 'saaslandingpage')] },
  ];
  const rows = selectRows({ success, design, fill: ['yc', 'saaslandingpage'] }, { rows: 100, perGroup: 50 });
  assert.equal(rows.length, 100);
  assert.equal(new Set(rows.map((r) => r.domain)).size, 100);
  assert.deepEqual(rows.filter((r) => r.group === 'both').map((r) => r.domain).sort(), ['yc1.com', 'yc7.com']);
  assert.equal(rows.filter((r) => r.group !== 'success').length, 50);
  assert.equal(rows.filter((r) => r.group !== 'design').length, 52);
  assert.equal(rows.find((r) => r.domain === 'yc1.com').source, 'yc+saaslandingpage');
});

test('selectRows says how many are missing instead of returning a short list', () => {
  const success = [{ source: 'yc', quota: 50, items: many('yc', 200, 'yc') }];
  const design = [{ source: 'awwwards', quota: 50, items: many('d', 30, 'awwwards') }];
  assert.throws(() => selectRows({ success, design, fill: ['yc'] }, { rows: 100, perGroup: 50 }), /design.*30.*50/);
});

test('CSV survives commas, quotes and line breaks both ways', () => {
  const rows = [{ name: 'A, "B"\nC', url: 'https://a.com/' }];
  assert.deepEqual(parseCsv(toCsv(rows, ['name', 'url'])), rows);
});

function pick({ site: s }) {
  return { domain: s.domain, url: s.url, name: s.name };
}
