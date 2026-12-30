// Small pages with known answers, served locally and captured the way a real site is.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { captureAll } from "./capture.mjs";
import { cleanFamily, fontClass, fontSource, loadedFonts } from "./lib/fonts.mjs";
import { describe as describeColour } from "./lib/palette.mjs";
import { checkSites, parseCsv } from "./lib/store.mjs";

const LOREM = "Relay keeps every customer message in one shared place, so nobody answers twice and nothing waits.";
const links = (n) => Array.from({ length: n }, (_, i) => `<a href="/page-${i}">Item ${i + 1}</a>`).join("");
const page = (css, body, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Test page</title><meta name="description" content="A page">${head}
<style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 Arial,sans-serif;color:#222;background:#fff}h1{font-size:64px;line-height:1;margin:0;letter-spacing:-1.28px;font-weight:600}h2{font-size:40px;margin:0 0 24px}
nav{display:flex;align-items:center;gap:24px}nav a{color:inherit;text-decoration:none}section{padding:96px 120px}${css}</style></head><body>${body}</body></html>`;
const filler = `<section style="height:1500px"><h2>Filler</h2><p>${LOREM}</p></section>`;

const PAGES = {
  "sticky.test": page(
    `header{position:sticky;top:0;height:64px;background:#fff;border-bottom:1px solid #ddd;padding:0 32px;display:flex;align-items:center;z-index:5}
     header nav{margin-left:40px}header .cta{margin-left:auto}.btn{display:inline-flex;align-items:center;height:44px;padding:0 20px;border-radius:8px;background:#5e6ad2;color:#fff;text-decoration:none;font-weight:500;font-size:15px;transition:background-color .2s ease}
     .btn:hover{background:#3b46a8}.ghost{background:none;border:1px solid #999;color:#222}.bar{height:40px;background:#111;color:#fff;text-align:center;line-height:40px}`,
    `<div class="bar">We raised a round, read the whole story here</div>
     <header><a href="/"><svg width="80" height="20"><rect width="80" height="20"/></svg></a><nav>${links(4)}<button aria-haspopup="true" style="border:0;background:none;font:inherit">Products</button></nav><a class="btn cta" style="height:36px" href="/s">Sign up</a></header>
     <section style="text-align:center;height:700px"><h1>One shared inbox</h1><p>${LOREM}</p><a class="btn" href="/go">Get started</a> <a class="btn ghost" href="/demo">Book a demo</a></section>${filler}${filler}`,
  ),
  "floating.test": page(
    `header{position:fixed;top:16px;left:50%;transform:translateX(-50%);width:900px;height:56px;border-radius:28px;background:rgba(255,255,255,.6);backdrop-filter:blur(12px);display:flex;align-items:center;justify-content:space-between;padding:0 24px;z-index:9;box-shadow:0 4px 20px rgba(0,0,0,.2);transition:top .2s}
     body{background:#0b0b10;color:#eee}header{color:#111}`,
    `<header><a href="/"><svg width="60" height="20"><rect width="60" height="20"/></svg></a><nav>${links(4)}</nav><a href="/in">Log in</a></header>
     <section style="padding-top:200px;height:800px"><h1>Dark and floating</h1><p>${LOREM}</p></section>${filler}${filler}
     <script>addEventListener("scroll",()=>{document.querySelector("header").style.top=scrollY>300?"-90px":"16px"})</script>`,
  ),
  "changing.test": page(
    `header{position:fixed;inset:0 0 auto;height:80px;display:flex;align-items:center;padding:0 40px;gap:40px;z-index:5}header.on{background:#fff}`,
    `<header><a href="/"><svg width="60" height="20"><rect width="60" height="20"/></svg></a><nav>${links(3)}</nav></header><section style="height:900px;padding-top:200px"><h1>Fills on scroll</h1><p>${LOREM}</p></section>${filler}${filler}
     <script>addEventListener("scroll",()=>document.querySelector("header").classList.toggle("on",scrollY>50))</script>`,
  ),
  "static.test": page(
    `header{height:72px;display:flex;align-items:center;padding:0 40px;gap:40px}`,
    `<header><a href="/"><svg width="60" height="20"><rect width="60" height="20"/></svg></a><nav>${links(3)}</nav></header><section style="height:900px"><h1>Scrolls away</h1><p>${LOREM}</p></section>${filler}${filler}`,
  ),
  "moving.test": page(
    `.up{opacity:0;transform:translateY(40px);transition:opacity .6s ease-out,transform .6s ease-out}.up.in{opacity:1;transform:none}
     .tape{overflow:hidden;width:100%}.track{display:flex;width:max-content;animation:slide 20s linear infinite}.track span{width:200px;height:60px;background:#eee;margin-right:20px;flex:none}@keyframes slide{to{transform:translateX(-50%)}}
     .pulse{width:40px;height:40px;animation:pulse 2s ease-in-out infinite}@keyframes pulse{50%{opacity:.4}}
     .tall{height:2400px}.pin{position:sticky;top:0;height:900px;background:#f4f4f4}
     @media (prefers-reduced-motion:reduce){.track,.pulse{animation:none}}`,
    `<section style="height:900px"><h1>Things that move</h1><p>${LOREM}</p><div class="pulse"></div></section>
     <section>${[1, 2, 3].map((n) => `<div class="up" style="height:200px"><h3>Reveal ${n}</h3><p>${LOREM}</p></div>`).join("")}</section>
     <div class="tape"><div class="track">${"<span>tile</span>".repeat(20)}</div></div>
     <div class="tall"><div class="pin"><h2>Pinned</h2></div></div>
     <section><b class="count" style="font-size:48px">0%</b></section>${filler}
     <script>const io=new IntersectionObserver(es=>es.forEach(e=>e.isIntersecting&&e.target.classList.add("in")));document.querySelectorAll(".up").forEach(el=>io.observe(el));
     const c=document.querySelector(".count");new IntersectionObserver((es,o)=>{if(!es[0].isIntersecting)return;o.disconnect();let n=0;const t=setInterval(()=>{c.textContent=(n+=5)+"%";if(n>=95)clearInterval(t)},30)}).observe(c)</script>`,
  ),
  "still.test": page("", `<section style="height:900px"><h1>Nothing moves</h1><p>${LOREM}</p></section>${filler}`),
  "sections.test": page(
    `.logos{display:flex;justify-content:space-between}.bento{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.bento>div{background:#f1f1f4;border-radius:20px;padding:32px;min-height:260px}.wide{grid-column:span 2}
     .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}.card{border:1px solid #ddd;border-radius:12px;padding:24px;min-height:180px}
     .stats{display:flex;gap:80px}.stats b{font-size:56px;display:block}details{padding:16px 0;border-top:1px solid #ddd}footer{padding:64px 120px;background:#111;color:#ccc}footer a{display:block;color:inherit}footer .cols{display:grid;grid-template-columns:repeat(4,1fr)}`,
    `<section style="height:800px"><h1>Every section once</h1><p>${LOREM}</p></section>
     <section><p>Trusted by teams everywhere</p><div class="logos">${'<svg width="120" height="32"><rect width="120" height="32"/></svg>'.repeat(6)}</div></section>
     <section><h2>All in one place</h2><div class="bento"><div class="wide"><h3>Inbox</h3><p>${LOREM}</p></div><div><h3>Rules</h3><p>${LOREM}</p></div><div><h3>Notes</h3><p>${LOREM}</p></div><div class="wide"><h3>Reports</h3><p>${LOREM}</p></div></div></section>
     <section><h2>Built for small teams</h2><div class="grid">${["Assign", "Mention", "Snooze"].map((t) => `<div class="card"><h3>${t}</h3><p>${LOREM}</p></div>`).join("")}</div></section>
     <section><h2>The numbers</h2><div class="stats"><div><b>99.9%</b>uptime</div><div><b>12k+</b>teams</div><div><b>4.8x</b>faster</div></div></section>
     <section><h2>What our customers say</h2><blockquote>“${LOREM}”</blockquote></section>
     <section><h2>Frequently asked questions</h2>${["Is it free?", "Can I leave?", "Is it safe?"].map((q) => `<details><summary>${q} Yes or no?</summary></details>`).join("")}</section>
     <section style="text-align:center"><h2>Start today</h2><a href="/go" style="display:inline-block;background:#111;color:#fff;padding:12px 24px;border-radius:99px">Create account</a></section>
     <footer><div class="cols">${"<div><a href='/a'>One</a><a href='/b'>Two</a><a href='/c'>Three</a></div>".repeat(4)}</div><div style="font-size:300px;line-height:1">Relay</div></footer>`,
  ),
  "tricky.test": page(
    `.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.late{opacity:0;transition:opacity .5s}.late.in{opacity:1}
     .row{position:relative;height:60px;overflow:hidden}.row i{position:absolute;top:0;width:160px;height:60px;background:#ddd}
     footer{padding:64px 120px;display:grid;grid-template-columns:repeat(3,1fr)}footer a{display:block}footer h4{margin:32px 0 8px}`,
    `<section style="height:900px"><h1 class="unseen">For screen readers only</h1><div style="font-size:72px;line-height:1">What everybody reads</div><p>${LOREM}</p></section>
     <section><h2 class="late" style="font-size:52px">Shown on arrival</h2><p>${LOREM}</p></section>
     <div class="row" id="tape">${"<i></i>".repeat(14)}</div><div style="height:1500px"></div><div class="row" id="drift">${"<i></i>".repeat(14)}</div><div style="height:1200px"></div>
     <footer>${`<div>${["Product", "Company"].map((t) => `<h4>${t}</h4><a href="/a">One</a><a href="/b">Two</a><a href="/c">Three</a>`).join("")}</div>`.repeat(3)}</footer>
     <script>new IntersectionObserver((es)=>es[0].isIntersecting&&es[0].target.classList.add("in")).observe(document.querySelector(".late"));
     const place=(id,speed)=>document.querySelectorAll(id+" i").forEach((el,i)=>{el.style.transform="translateX("+(i*180-200+speed(i)*performance.now()/1000%180)+"px)"});
     (function tick(){place("#tape",()=>-30);place("#drift",i=>(i%2?1:-1)*(12+i*9));requestAnimationFrame(tick)})()</script>`,
  ),
  "barless.test": page(
    `.top{position:fixed;top:20px;height:40px;line-height:40px;padding:0 16px;color:inherit;text-decoration:none}`,
    `${["Docs", "Pricing", "Blog"].map((t, i) => `<a class="top" style="left:${40 + i * 120}px" href="/${i}">${t}</a>`).join("")}<a class="top" style="right:40px;background:#0a7c4a;color:#fff;border-radius:6px" href="/go">Sign up</a>
     <section style="height:900px;padding-top:200px"><h1>Links without a bar</h1><p>${LOREM}</p></section>${filler}`,
  ),
  "moves.test": page("", `<h1>On the way</h1><p>${LOREM}</p><script>setTimeout(()=>location.replace("/arrived.test"),1000)</script>`),
  "moves-late.test": page("", `<h1>On the way</h1><p>${LOREM}</p>${filler}<script>setTimeout(()=>location.replace("/arrived.test"),4600)</script>`),
  "colours.test": page(
    `body{background:#faf6ef;color:#1c1917}section{padding:80px 120px}.btn{background:#e4572e;color:#fff;padding:12px 24px;display:inline-block;text-decoration:none}.quiet{color:#a8a29e}.band{background:#1f4d3a;height:900px;color:#fff;font-size:20px}.glow{height:400px;background:linear-gradient(90deg,#ff7a00,#7a00ff)}`,
    `<section style="height:900px"><h1>Warm paper</h1><p>${LOREM.repeat(4)}</p><p class="quiet">${LOREM}</p><a class="btn" href="/go">Get started</a></section><div class="band"><p style="opacity:.9">${LOREM.repeat(6)}</p></div><div class="glow"></div>${filler}${filler}`,
  ),
};

let server;
let port;
let data;
const hits = new Map();
const facts = {};
const picture = (domain, name) => join(data, "shots", domain, name);
const sitesFor = (domains) => domains.map((domain) => ({ domain, url: `http://localhost:${port}/${domain}` }));
const quiet = { log: () => { } };
const browsers = () => execFileSync("ps", ["-axo", "ppid=,command="], { encoding: "utf8" }).split("\n").filter((line) => Number(line.trim().split(" ")[0]) === process.pid && /chrom/i.test(line));

before(async () => {
  server = createServer((request, response) => {
    const name = request.url.split("/")[1];
    if (request.headers.accept?.includes("text/html")) hits.set(name, (hits.get(name) ?? 0) + 1);
    if (name === "hang.test") return;
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (name === "broken.test") response.statusCode = 404;
    if (name === "solves.test") response.end(`<script>setTimeout(()=>location.replace("/arrived.test?solution=1&js_challenge=1"),300)</script>`);
    else if (name === "arrived.test") response.end(page("", `<section style="height:900px"><h1>Where it ended</h1><p>${LOREM}</p></section>${filler}`));
    else if (name === "challenge.test") response.end("<title>Just a moment...</title><p>Checking your browser</p>");
    else if (name === "busy.test") response.end(page("", `<h1>Never rests</h1><p>${LOREM}</p><script>setTimeout(()=>{for(;;);},300)</script>`));
    else if (PAGES[name]) response.end(PAGES[name]);
    else {
      response.statusCode = 404;
      response.end("<p>Not here</p>");
    }
  });
  await new Promise((resolve) => server.listen(0, "localhost", resolve));
  port = server.address().port;
  data = await mkdtemp(join(tmpdir(), "study-capture-"));
  const domains = Object.keys(PAGES);
  const lines = [];
  const { failed } = await captureAll(sitesFor(domains), data, { jobs: 3, log: (line) => lines.push(line) });
  assert.equal(failed, 0, lines.join("\n"));
  for (const domain of domains) facts[domain] = JSON.parse(await readFile(join(data, "facts", `${domain}.json`), "utf8"));
}, { timeout: 180_000 });

after(async () => {
  server?.closeAllConnections();
  server?.close();
  if (data) await rm(data, { recursive: true, force: true });
});

const pick = (object, expected) => Object.fromEntries(Object.keys(expected).map((key) => [key, object?.[key]]));
const has = (object, expected) => assert.deepEqual(pick(object, expected), expected);

describe("navigation bar", () => {
  test("sticky, solid, with an announcement above, links left and one button", () => {
    has(facts["sticky.test"].nav, { height: 64, position: "sticky", floating: false, background: "solid", border: true, shadow: false, links: 5, link_align: "left", menus: 1, buttons: 1, announcement: true, on_scroll: "unchanged" });
  });
  test("floating, blurred, and hiding when the page scrolls", () => {
    has(facts["floating.test"].nav, { height: 56, position: "fixed", floating: true, radius: 28, background: "blurred", shadow: true, link_align: "centre", buttons: 0, announcement: false, on_scroll: "hides" });
  });
  test("transparent until the page scrolls", () => {
    has(facts["changing.test"].nav, { height: 80, position: "fixed", floating: false, background: "transparent", links: 3, on_scroll: "gains-background" });
  });
  test("static: it leaves with the page", () => {
    has(facts["static.test"].nav, { height: 72, position: "static", on_scroll: null });
  });
  test("a page without a bar has none", () => assert.equal(facts["still.test"].nav, null));
});

describe("buttons and type", () => {
  test("the main button of the hero, its neighbour, and what the mouse changes", () => {
    const { button, button2 } = facts["sticky.test"];
    has(button, { text: "Get started", where: "hero", kind: "filled", background: "#5e6ad2", color: "#ffffff", border: false, radius: 8, pill: false, height: 44, padding_x: 20, font_size: 15, font_weight: 500, shadow: false, icon: false, transition_ms: 200 });
    assert.deepEqual(button.hover_changes, ["background-color"]);
    has(button2, { text: "Book a demo", kind: "outline", border: true });
  });
  test("a row of links that shares no bar still gives its button", () => {
    assert.equal(facts["barless.test"].nav, null);
    has(facts["barless.test"].button, { text: "Sign up", where: "navbar", kind: "filled", background: "#0a7c4a", height: 40 });
  });
  test("a page without a button has none", () => assert.equal(facts["still.test"].button, null));
  test("headline and body, with the family that really renders", () => {
    has(facts["sticky.test"].type.h1, { text: "One shared inbox", family: "Arial", size: 64, weight: 600, line_height: 1, letter_spacing: -1.28, align: "center" });
    has(facts["sticky.test"].type.body, { family: "Arial", size: 16, line_height: 1.5 });
    has(facts["sticky.test"].fonts, { ratio_1440: 4, ratio_390: 4, families: 0, bytes: 0, variable: null });
    has(facts["sticky.test"].fonts.roles.button, { family: "Arial", class: "sans", weight: 500 });
  });
  test("the headline people see counts, not the one for screen readers, and headings that wait for the scroll are read", () => {
    has(facts["tricky.test"].type.h1, { text: "What everybody reads", size: 72 });
    has(facts["tricky.test"].type.h2, { size: 52 });
  });
  test("theme follows what is drawn", () => {
    assert.equal(facts["floating.test"].page.theme, "dark");
    assert.equal(facts["sticky.test"].page.theme, "light");
  });
});

describe("motion", () => {
  test("reveals, a marquee, a pinned part and a counter are found", () => {
    const { motion } = facts["moving.test"];
    has(motion.reveals, { count: 3, distance: 40, ms: 600 });
    has(motion, { marquees: 1, sticky_sections: 1, counters: true, transition_ms: 600, transition_easing: "ease-out" });
    assert.equal(motion.load.infinite, 2);
    assert.ok(motion.scroll.properties.includes("transform"));
  });
  test("a tape whose items move one by one counts, items that drift apart do not", () => {
    assert.equal(facts["tricky.test"].motion.marquees, 1);
  });
  test("reduced motion: the rule is seen and fewer animations run", () => has(facts["moving.test"].motion, { reduced_rule: true, reduced_fewer: true, reduced_count: 0 }));
  test("a still page reports no motion, and reduced motion stays unknown", () => {
    const { motion } = facts["still.test"];
    has(motion, { marquees: 0, sticky_sections: 0, counters: false, reduced_rule: false, reduced_fewer: null, background: "none", libraries: [] });
    assert.equal(motion.load.count + motion.reveals.count, 0);
  });
});

describe("the whole page", () => {
  test("sections in their order", () => {
    assert.deepEqual(facts["sections.test"].sections, ["logo-strip", "bento-grid", "feature-grid", "stats", "testimonials", "faq", "closing-cta"]);
  });
  test("groups of links stacked in one footer column are one column", () => has(facts["tricky.test"].footer, { columns: 3, links: 18 }));
  test("footer, cards and layout", () => {
    has(facts["sections.test"].footer, { columns: 4, links: 12, wordmark: true });
    has(facts["sections.test"].card, { radius: 12, border: true, shadow: false, padding: 24, columns: 3 });
    has(facts["sections.test"].layout, { content_width: 1200, section_padding: 96, grid_columns: 3 });
  });
  test("palette: ground, ink, accent, further colours, temperature and gradient", () => {
    const { palette } = facts["colours.test"];
    assert.equal(palette.ground.hex, "#faf6ef");
    assert.equal(palette.temperature, "warm");
    assert.equal(palette.text.hex, "#1c1917");
    assert.equal(palette.quiet_text.hex, "#a8a29e");
    assert.equal(palette.accent.hex, "#e4572e");
    assert.deepEqual(palette.surfaces.map((s) => s.hex), ["#1f4d3a"]);
    assert.deepEqual(palette.accents.map((s) => s.hex), ["#1f4d3a"]);
    // 900 px of a page 5200 px high.
    assert.ok(Math.abs(palette.surfaces[0].share - 17.3) < 0.6, `share ${palette.surfaces[0].share}`);
    assert.equal(palette.hues, 2);
    assert.deepEqual(palette.gradients, [{ colors: ["#ff7a00", "#7a00ff"], where: "section" }]);
  });
  test("every picture is there", () => {
    for (const name of ["top-1440.jpg", "top-390.jpg", "full-1440.jpg", "nav-1440.jpg", "nav-scrolled-1440.jpg", "footer-1440.jpg", "hover-1440.jpg", "motion/01.jpg", "motion/06.jpg"]) assert.ok(existsSync(picture("sticky.test", name)), name);
  });
});

describe("pages that move themselves on", () => {
  for (const domain of ["moves.test", "moves-late.test"]) {
    test(`${domain}: the page it ends on is measured`, () => {
      const site = facts[domain];
      assert.match(site.page.url, /\/arrived\.test$/);
      has(site.type.h1, { text: "Where it ended" });
      assert.equal(site.page.status, 200);
      assert.deepEqual(site.notes, ["the page moved itself on after loading: the page it went to was measured"]);
      for (const name of ["top-1440.jpg", "top-390.jpg", "full-1440.jpg", "motion/01.jpg", "motion/06.jpg"]) assert.ok(existsSync(picture(domain, name)), name);
    });
  }
  test("a challenge that solves itself is not waited out", { timeout: 60_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "study-solve-"));
    try {
      hits.clear();
      assert.deepEqual(await captureAll(sitesFor(["solves.test"]), dir, quiet), { captured: 0, failed: 1, skipped: 0 });
      assert.match(await readFile(join(dir, "capture-failures.csv"), "utf8"), /solves\.test,challenge page/);
      assert.equal(hits.get("solves.test"), 1, "not tried again");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("running over many sites", () => {
  test("failures get a reason, hanging pages do not hold up the rest, and no browser stays", { timeout: 90_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "study-hang-"));
    const order = [];
    try {
      const result = await captureAll(sitesFor(["hang.test", "busy.test", "challenge.test", "broken.test", "still.test", "static.test"]), dir, { jobs: 3, siteLimit: 22_000, log: (line) => order.push(line) });
      assert.deepEqual(result, { captured: 2, failed: 4, skipped: 0 });
      const failures = Object.fromEntries(parseCsv(await readFile(join(dir, "capture-failures.csv"), "utf8")).map((row) => [row.domain, row.reason]));
      assert.match(failures["hang.test"], /^timeout/);
      assert.match(failures["busy.test"], /^timeout/);
      assert.equal(failures["challenge.test"], "challenge page");
      assert.equal(failures["broken.test"], "status 404");
      const at = (domain) => order.findIndex((line) => line.includes(domain));
      assert.ok(at("still.test") < at("hang.test") && at("static.test") < at("busy.test"), order.join("\n"));
      assert.equal(hits.get("challenge.test"), 1, "a challenge is not tried again");
      assert.deepEqual(await readdir(join(dir, "shots")).then((names) => names.sort()), ["static.test", "still.test"]);
      assert.deepEqual(browsers(), []);

      hits.clear();
      assert.deepEqual(await captureAll(sitesFor(["broken.test", "still.test"]), dir, quiet), { captured: 0, failed: 0, skipped: 2 });
      assert.equal(hits.size, 0, "finished and failed sites are not opened again");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a run stopped halfway goes on with what is left", { timeout: 120_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "study-stop-"));
    const script = fileURLToPath(new URL("capture.mjs", import.meta.url));
    const domains = ["still.test", "static.test", "changing.test"];
    await writeFile(join(dir, "sites.csv"), `domain,url,name\n${sitesFor(domains).map((s) => `${s.domain},${s.url},x`).join("\n")}\n`);
    const start = () => spawn(process.execPath, [script, "--data", dir, "--jobs", "1"], { stdio: ["ignore", "pipe", "inherit"] });
    try {
      const first = start();
      let killed = false;
      let marker = "";
      let children = [];
      first.stdout.on("data", (chunk) => {
        marker += chunk;
        // Stopped the hard way while the second site is under way.
        if (!killed && marker.includes("1/3")) {
          killed = true;
          setTimeout(() => {
            children = execFileSync("ps", ["-axo", "ppid=,pid="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/).map(Number)).filter(([parent]) => parent === first.pid).map(([, pid]) => pid);
            first.kill("SIGKILL");
          }, 1500);
        }
      });
      await new Promise((resolve) => first.on("exit", resolve));
      assert.deepEqual(await readdir(join(dir, "facts")), ["still.test.json"]);
      const alive = () => execFileSync("ps", ["-axo", "pid="], { encoding: "utf8" }).split("\n").map(Number).filter((pid) => children.includes(pid));
      assert.ok(children.length > 0);
      for (let i = 0; i < 50 && alive().length; i++) await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(alive(), [], "the browser ends with the run");
      const second = start();
      let out = "";
      second.stdout.on("data", (chunk) => (out += chunk));
      assert.equal(await new Promise((resolve) => second.on("exit", resolve)), 0);
      assert.match(out, /captured 2, failed 0, skipped 1/);
      assert.equal((await readdir(join(dir, "facts"))).length, 3);
      assert.ok(!existsSync(join(dir, "partial")));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("names and lists", () => {
  test("font names are cleaned and classed", () => {
    assert.equal(cleanFamily("__Inter_d65c78"), "Inter");
    assert.equal(cleanFamily("Inter Variable"), "Inter");
    assert.equal(cleanFamily("geist-mono"), "Geist Mono");
    assert.equal(cleanFamily("SourceCodePro"), "Source Code Pro");
    assert.equal(cleanFamily("JetBrainsMono"), "JetBrains Mono");
    assert.equal(cleanFamily(".SF NS"), "System UI");
    assert.equal(cleanFamily("Instrument Serif"), "Instrument Serif");
    assert.deepEqual(["Geist Mono", "Tiempos Headline", "Inter", "Caveat", "Comic Sans MS", "Source Serif 4", "Xyzzy"].map(fontClass), ["mono", "serif", "sans", "handwritten", "sans", "serif", null]);
  });
  test("where a font file comes from", () => {
    const from = (url) => fontSource(url, "www.stripe.com");
    assert.deepEqual(["https://fonts.gstatic.com/a.woff2", "https://use.typekit.net/a", "https://framerusercontent.com/a.woff2", "https://b.stripecdn.com/a.woff2", "https://assets.stripe.com/a.woff2", "https://cdn.prod.website-files.com/a.woff2"].map(from), ["google", "adobe", "framer", "own", "own", "other"]);
  });
  test("a variable face counts the weights in use", () => {
    const faces = [{ family: "Inter", weight: "100 900" }, { family: "Inter Fallback", weight: "400" }, { family: "Lora", weight: "700" }];
    has(loadedFonts(faces, [400, 500]), { families: 2, weights: 3, names: ["Inter", "Lora"] });
  });
  test("OKLCH of known colours", () => {
    has(describeColour("#ff0000"), { l: 0.628, c: 0.258, h: 29 });
    has(describeColour("#ffffff"), { l: 1, h: null });
  });
  test("the list is checked before it becomes folders and addresses", () => {
    assert.deepEqual(parseCsv('a,b\n"x, ""y""",2\r\n'), [{ a: 'x, "y"', b: "2" }]);
    assert.deepEqual(checkSites([{ domain: "a.com", url: "" }]), [{ domain: "a.com", url: "https://a.com/" }]);
    assert.throws(() => checkSites([{ domain: "../etc", url: "https://a.com" }]), /row 2: "\.\.\/etc" is not a domain/);
    assert.throws(() => checkSites([{ domain: "a.com", url: "file:///etc/passwd" }]), /not a web address/);
    assert.throws(() => checkSites([{ domain: "a.com" }, { domain: "a.com" }]), /listed twice/);
  });
});
