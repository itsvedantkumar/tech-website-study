// One site: its pictures and facts, from three visits to the home page (1440 px, 390 px, 1440 px with reduced motion).
// Looks only: it scrolls and rests the mouse on one button, and never clicks, types or answers a banner.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fontClass, fontSource, isVariableFont, loadedFonts, readableFamily } from "./fonts.mjs";
import { installMotion, installWatcher } from "./in-page-motion.mjs";
import { installPage } from "./in-page.mjs";
import { palette } from "./palette.mjs";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const FULL_HEIGHT = 6000;
const FRAMES = [0, 600, 1200, 1800, 2400, 3000];

/** The site answered, but not with its page. `retry` says whether a second try could help. */
export class SiteFailure extends Error {
  constructor(reason, retry = false) {
    super(reason);
    this.retry = retry;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits at most ms; undefined when time is up. An error still throws. */
const atMost = (promise, ms) => {
  let timer;
  promise.catch(() => { });
  return Promise.race([promise, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer));
};
const onlyTimeout = (error) => {
  if (error.name !== "TimeoutError") throw error;
};

const CHALLENGE_TITLE = /^(just a moment|attention required|access denied|access to this page has been denied|are you a robot|robot check|verify(ing)? (you are|you're) human|vercel security checkpoint|security check|pardon our interruption|one moment, please|ddos-guard|human verification|client challenge|un momento|checking your browser)/i;

const CHALLENGE_ADDRESS = /[?&](js_challenge|__cf_chl_\w+)=/;

const newContext = (browser, options) => browser.newContext({ acceptDownloads: false, serviceWorkers: "block", ignoreHTTPSErrors: false, locale: "en-US", ...options });

const isMainDocument = (page, request) => request.isNavigationRequest() && request.frame() === page.mainFrame();

async function go(page, url) {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 });
  } catch (error) {
    if (error.name === "TimeoutError") throw new SiteFailure("timeout: the page did not start within 25 s", true);
    if (/ERR_NAME_NOT_RESOLVED/.test(error.message)) throw new SiteFailure("no such address");
    const code = error.message.match(/net::(ERR_\w+)/)?.[1];
    if (code) throw new SiteFailure(`network: ${code}`, true);
    throw error;
  }
}

const MOVED = /execution context was destroyed|interrupted by another navigation|cannot find context/i;

/**
 * Opens the page and looks at it. A page that sends itself elsewhere after loading (its language or region version)
 * is waited for and looked at from the start, once. A challenge is never waited out.
 */
async function visit(page, url, look) {
  let answer = null;
  page.on("response", (response) => {
    if (isMainDocument(page, response.request()) && (response.status() < 300 || response.status() >= 400)) answer = response;
  });
  const origin = () => page.evaluate(() => performance.timeOrigin);
  for (let moved = false; ; moved = true) {
    let born;
    try {
      if (moved) await page.waitForLoadState("domcontentloaded", { timeout: 15_000 });
      else await go(page, url);
      const title = await page.title();
      born = await origin();
      const headers = answer?.headers() ?? {};
      if (headers["cf-mitigated"] === "challenge" || headers["x-vercel-mitigated"] === "challenge" || CHALLENGE_TITLE.test(title.trim()) || CHALLENGE_ADDRESS.test(page.url())) throw new SiteFailure("challenge page");
      const status = answer?.status() ?? null;
      if (status >= 400) throw new SiteFailure(`status ${status}`, status >= 500);
      const stay = async () => {
        if ((await origin()) !== born) throw new Error("interrupted by another navigation");
      };
      return await look({ status, born, moved, stay });
    } catch (error) {
      if (moved || (error instanceof SiteFailure && !error.retry)) throw error;
      const movedOn = MOVED.test(error.message) || (born && (await atMost(origin(), 2000).then((now) => now !== undefined && now !== born, (failure) => MOVED.test(failure.message))));
      if (!movedOn) throw error;
    }
  }
}

const paintedAt = (page) =>
  page.evaluate(() => {
    const paint = performance.getEntriesByName("first-contentful-paint")[0];
    return paint ? performance.timeOrigin + paint.startTime : null;
  });

/** Loaded, fonts in, and still: the state the first pictures and facts are taken in. */
async function settle(page) {
  await page.waitForLoadState("load", { timeout: 10_000 }).catch(onlyTimeout);
  await atMost(page.evaluate(() => document.fonts.ready.then(() => { })), 3000);
  await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(onlyTimeout);
}

async function untilPainted(page) {
  for (let i = 0; i < 40; i++) {
    const at = await paintedAt(page);
    if (at) return at;
    await sleep(150);
  }
  return Date.now();
}

/** The browser's own stream of drawn frames: it neither slows nor disturbs the page the way repeated screenshots do. */
function recordFrames(cdp) {
  const frames = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ at: metadata.timestamp * 1000, data });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => { });
  });
  return {
    frames,
    // Every frame, because a still page draws only one.
    start: () => cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: 720, maxHeight: 450, everyNthFrame: 1 }),
    stop: () => cdp.send("Page.stopScreencast"),
  };
}

async function saveFrames(frames, start, dir) {
  if (!frames.length) return false;
  await Promise.all(
    FRAMES.map((offset, i) => {
      const shown = frames.findLast((f) => f.at <= start + offset + 30) ?? frames[0];
      return writeFile(join(dir, "motion", `0${i + 1}.jpg`), Buffer.from(shown.data, "base64"));
    }),
  );
  return true;
}

/** Keeps what the page's own requests say: stylesheets, scripts and fonts. */
function listen(page) {
  const seen = { urls: [], fonts: new Map(), reducedRule: false, pending: new Set() };
  const track = (work) => {
    // A body can be gone when the page has moved on; the fact then rests on the other files.
    const job = work.catch(() => { }).finally(() => seen.pending.delete(job));
    seen.pending.add(job);
  };
  page.on("request", (request) => {
    // A new document starts a new count.
    if (isMainDocument(page, request)) {
      seen.urls.length = 0;
      seen.fonts.clear();
      seen.reducedRule = false;
    }
    if (/^https?:/.test(request.url())) seen.urls.push(request.url());
  });
  page.on("response", (response) => {
    const type = response.request().resourceType();
    if (response.status() >= 300) return;
    if (type === "stylesheet" && !seen.reducedRule) {
      track(
        response.text().then((css) => {
          seen.reducedRule ||= /prefers-reduced-motion/.test(css);
        }),
      );
    }
    if (type === "font" && !response.url().startsWith("data:")) {
      track(response.body().then((body) => seen.fonts.set(response.url(), { bytes: body.length, variable: isVariableFont(body) })));
    }
  });
  return seen;
}

const LIBRARIES = {
  gsap: /gsap|tweenmax|greensock/i,
  scrolltrigger: /scroll-?trigger/i,
  motion: /framer-motion|\/motion@|\/motion(\.min)?\.m?js|\/motion\.[\w-]+\.m?js/i,
  lottie: /lottie|bodymovin/i,
  rive: /rive[._-]|\.riv(\?|$)|@rive-app|\/rive\//i,
  three: /\/three[@./-]|three\.(module|min)/i,
  spline: /splinetool|spline\.design|\.splinecode/i,
  lenis: /lenis/i,
  locomotive: /locomotive-?scroll/i,
};

/** The families the browser really drew each role with. */
async function renderedFonts(cdp, roles) {
  const found = {};
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  await cdp.send("DOM.getDocument", { depth: 0 });
  for (const role of roles) {
    const { result } = await cdp.send("Runtime.evaluate", { expression: `window.__study.roles[${JSON.stringify(role)}]` });
    if (!result.objectId) continue;
    const { nodeId } = await cdp.send("DOM.requestNode", { objectId: result.objectId });
    if (!nodeId) continue;
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    found[role] = fonts.sort((a, b) => b.glyphCount - a.glyphCount)[0]?.familyName ?? null;
  }
  await cdp.send("CSS.disable");
  await cdp.send("DOM.disable");
  return found;
}

function fontFacts({ type, rendered, faces, files, pageUrl, phone }) {
  const host = new URL(pageUrl).hostname;
  const roles = {};
  for (const role of ["h1", "h2", "body", "nav", "button", "label", "code"]) {
    const facts = type[role];
    if (!facts) {
      roles[role] = null;
      continue;
    }
    const family = readableFamily(rendered[role], facts.css_family);
    roles[role] = {
      family,
      class: fontClass(family) ?? fontClass(facts.css_family),
      weight: facts.weight,
      size: facts.size,
      line_height: facts.line_height,
      letter_spacing: facts.letter_spacing,
      features: facts.features,
      tabular: facts.tabular,
      css_family: facts.css_family,
    };
  }
  const loaded = loadedFonts(faces, type.used_weights);
  const known = [...files.values()].map((file) => file.variable).filter((v) => v !== null);
  const ratio = (h1, body) => (h1 && body ? Math.round((h1.size / body.size) * 100) / 100 : null);
  return {
    roles,
    names: loaded.names,
    families: loaded.families,
    weights: loaded.weights,
    sources: [...new Set([...files.keys()].map((url) => fontSource(url, host)))],
    variable: known.length ? known.some(Boolean) : faces.length ? loaded.ranged : null,
    bytes: [...files.values()].reduce((sum, file) => sum + file.bytes, 0),
    files: files.size,
    ratio_1440: ratio(type.h1, type.body),
    ratio_390: phone ? ratio(phone.h1, phone.body) : null,
  };
}

const summarise = (seen) => {
  const list = (pick) => [...new Set(seen.flatMap(pick))];
  return {
    count: seen.length,
    infinite: seen.filter((a) => a.infinite).length,
    kinds: list((a) => a.kind),
    durations: seen.map((a) => a.duration).sort((a, b) => a - b).slice(0, 300),
    easings: seen.map((a) => a.easing).slice(0, 300),
    properties: list((a) => a.properties),
  };
};

/** Light or dark as the eye sees it: the middle brightness of the first screen's pixels. */
async function pixels(browser, jpeg) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    return await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      const canvas = new OffscreenCanvas(180, 112);
      const ink = canvas.getContext("2d");
      ink.drawImage(image, 0, 0, 180, 112);
      const { data: px } = ink.getImageData(0, 0, 180, 112);
      const lumas = [];
      let min = 255;
      let max = 0;
      for (let i = 0; i < px.length; i += 4) {
        const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        lumas.push(l);
        min = Math.min(min, l);
        max = Math.max(max, l);
      }
      lumas.sort((a, b) => a - b);
      return { luma: Math.round(lumas[lumas.length >> 1]), flat: max - min < 6 };
    }, jpeg.toString("base64"));
  } finally {
    await context.close();
  }
}

const shoot = (page, path, options = {}) => page.screenshot({ type: "jpeg", quality: 70, timeout: 12_000, path, ...options });

async function desktop(browser, url, dir, notes) {
  const context = await newContext(browser, { viewport: DESKTOP });
  const page = await context.newPage();
  const seen = listen(page);
  await page.addInitScript(installWatcher);
  const cdp = await context.newCDPSession(page);
  const recording = recordFrames(cdp);
  await recording.start();
  const facts = await visit(page, url, (opened) => measure({ browser, page, cdp, seen, recording, dir, notes }, opened));
  await context.close();
  return facts;
}

/** Everything read from the open page at 1440 px, from its first paint to its footer. */
async function measure({ browser, page, cdp, seen, recording, dir, notes }, { status, born, moved, stay }) {
  if (moved) {
    // What was noted about the page before belongs to that page.
    notes.length = 0;
    notes.push("the page moved itself on after loading: the page it went to was measured");
    await recording.stop();
    await recording.start();
  }
  const painted = await untilPainted(page);
  await settle(page);
  await sleep(Math.max(0, painted + 3200 - Date.now()));
  await stay();
  await recording.stop();
  const atLoad = await page.evaluate(() => window.__study.takeAnimations());
  if (!(await saveFrames(recording.frames.filter((f) => f.at >= born), painted, dir))) notes.push("motion frames: the browser drew none");

  await page.evaluate(installPage);
  // Some pages open with a curtain; give it a moment to lift.
  for (let i = 0; i < 8 && !(await page.evaluate(() => window.__study.ready())); i++) await sleep(500);
  if (await page.evaluate(() => window.__study.empty())) throw new SiteFailure("empty page", true);
  await page.evaluate(installMotion);

  const top = await shoot(page, join(dir, "top-1440.jpg"));
  const look = await pixels(browser, top);
  if (look.flat) throw new SiteFailure("blank page", true);
  await shoot(page, join(dir, "nav-1440.jpg"), { clip: { x: 0, y: 0, width: DESKTOP.width, height: 160 } });

  const first = await page.evaluate(() => {
    const s = window.__study;
    s.noteWaiting();
    const nav = s.nav();
    const { button, button2 } = s.buttons();
    return { nav, button, button2, page: s.page(), hero: s.hero(), type: s.type(), faces: s.loadedFonts() };
  });
  const rendered = await renderedFonts(cdp, ["h1", "nav", "button"].filter((role) => first.type[role]));

  let hover = null;
  if (first.button) {
    await page.evaluate(() => window.__study.hoverBefore());
    await sleep(250);
    await page.evaluate(() => window.__study.hoverBefore());
    const spot = await page.evaluate(() => window.__study.hoverPoint());
    if (!spot) notes.push("hover: something covers the main button");
    else {
      await page.mouse.move(spot.x, spot.y, { steps: 3 });
      await sleep(700);
      hover = await page.evaluate(() => window.__study.hoverAfter());
      if (!hover) notes.push("hover: the button did not take the mouse");
      const x = Math.min(Math.max(0, spot.left + spot.width / 2 - 300), DESKTOP.width - 600);
      const y = Math.min(Math.max(0, spot.top + spot.height / 2 - 130), DESKTOP.height - 260);
      await shoot(page, join(dir, "hover-1440.jpg"), { clip: { x, y, width: 600, height: 260 } });
      await page.mouse.move(1, 500);
      await sleep(150);
    }
  }

  // Forget what the hover started, so the scroll reports only its own movement.
  await page.evaluate(() => {
    window.__study.takeAnimations();
    window.__study.beginScroll();
  });
  let navLater = null;
  let y = 0;
  const step = async (to, dwell) => page.evaluate(([target, ms]) => window.__study.scrollStep(target, ms), [to, dwell]);
  for (const to of [400, 800, 1200]) y = await step(to, 400);
  if (y >= 300) {
    await sleep(450);
    navLater = first.nav && (await page.evaluate(([nav, moved]) => window.__study.navAfterScroll(nav, moved), [first.nav, y]));
    await shoot(page, join(dir, "nav-scrolled-1440.jpg"), { clip: { x: 0, y: 0, width: DESKTOP.width, height: 160 } });
  } else notes.push("the page does not scroll");

  // Slow enough for lazy pictures and entrances, bounded so an endless page ends.
  const height = await page.evaluate(() => window.__study.scroller().scrollHeight);
  const stride = Math.min(820, Math.max(500, height / 24));
  if (y >= 300) {
    for (let at = y + stride, steps = 0; steps < 36; at += stride, steps++) {
      const reached = await step(at, 270);
      if (reached < at - 2) break;
    }
  }
  await step(1e7, 300);
  await sleep(300);
  await shoot(page, join(dir, "footer-1440.jpg"));

  const whole = await page.evaluate(() => {
    const s = window.__study;
    const motion = s.motionResult();
    return {
      ...s.sections(),
      type: s.type(),
      motion,
      onScroll: s.takeAnimations(),
      transitions: s.transitions(),
      footer: s.footer(),
      card: s.cards(),
      field: s.fields(),
      layout: s.layout(),
      colours: s.colours(),
      height: s.scroller().scrollHeight,
      innerScroller: s.scroller() !== document.scrollingElement,
      inlineReduced: [...document.querySelectorAll("style")].some((el) => el.textContent.includes("prefers-reduced-motion")),
      asksReduced: s.asksReducedMotion,
      traces: s.libraryTraces(),
      faces: s.loadedFonts(),
    };
  });
  // Section headlines, reading text, labels and code live further down and may only be drawn by now.
  const later = ["h2", "body", "label", "code"];
  Object.assign(rendered, await renderedFonts(cdp, later.filter((role) => whole.type[role])));
  const type = { ...first.type, ...Object.fromEntries(later.map((role) => [role, whole.type[role]])), used_weights: whole.type.used_weights };
  await page.evaluate(() => window.__study.scroller().scrollTo({ top: 0, behavior: "instant" }));
  await sleep(500);
  if (whole.innerScroller) notes.push("the page scrolls inside a box: full-1440 shows its first screen");
  await shoot(page, join(dir, "full-1440.jpg"), { fullPage: true, clip: { x: 0, y: 0, width: DESKTOP.width, height: Math.max(DESKTOP.height, Math.min(FULL_HEIGHT, whole.height)) } }).catch((error) => {
    onlyTimeout(error);
    notes.push("full-1440: no picture within 12 s");
  });

  await atMost(Promise.all(seen.pending), 1500);
  return { status, finalUrl: page.url(), look, first, type, rendered, hover, navLater, whole, atLoad, seen };
}

async function phoneVisit(browser, url, dir) {
  const context = await newContext(browser, { viewport: PHONE, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await page.addInitScript(installWatcher);
    return await visit(page, url, async ({ stay }) => {
      await untilPainted(page);
      await settle(page);
      await sleep(1200);
      await stay();
      await page.evaluate(installPage);
      for (let i = 0; i < 6 && !(await page.evaluate(() => window.__study.ready())); i++) await sleep(500);
      await shoot(page, join(dir, "top-390.jpg"));
      const { h1, body } = await page.evaluate(() => {
        window.__study.nav();
        return window.__study.type();
      });
      return { h1, body };
    });
  } finally {
    await context.close();
  }
}

/** The same first seconds with "reduce motion" switched on: how many animations still start. */
async function reducedVisit(browser, url) {
  const context = await newContext(browser, { viewport: DESKTOP, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.addInitScript(installWatcher);
    return await visit(page, url, async ({ stay }) => {
      const painted = await untilPainted(page);
      await settle(page);
      await sleep(Math.max(0, painted + 3200 - Date.now()));
      await stay();
      return (await page.evaluate(() => window.__study.takeAnimations())).length;
    });
  } finally {
    await context.close();
  }
}

/** @returns the facts of one site; its pictures are written into dir. Throws SiteFailure when the site shows no page. */
export async function captureSite(browser, { domain, url }, dir, deadline) {
  const started = Date.now();
  const notes = [];
  const main = await desktop(browser, url, dir, notes);
  const { first, whole, seen, hover, navLater } = main;

  // The two extra visits may fail without losing the site: what they would have told stays null.
  const extra = (name, visit) =>
    atMost(visit, Math.max(1000, deadline - Date.now() - 2000)).then(
      (value) => {
        if (value === undefined) notes.push(`${name}: not done in time`);
        return value ?? null;
      },
      (error) => {
        notes.push(`${name}: ${error.message.split("\n")[0].slice(0, 160)}`);
        return null;
      },
    );
  const [phone, reduced] = await Promise.all([extra("390 px visit", phoneVisit(browser, main.finalUrl, dir)), extra("reduced motion visit", reducedVisit(browser, main.finalUrl))]);

  const fonts = fontFacts({ type: main.type, rendered: main.rendered, faces: whole.faces, files: seen.fonts, pageUrl: main.finalUrl, phone });
  const typeFacts = (role, keys) => {
    const facts = main.type[role];
    return facts && { ...Object.fromEntries(keys.map((key) => [key, facts[key]])), family: fonts.roles[role].family };
  };
  const heading = ["text", "size", "weight", "line_height", "letter_spacing", "align", "color"];
  const { top: _, width: __, ...nav } = first.nav ?? {};
  const libraries = Object.keys(LIBRARIES).filter((name) => seen.urls.some((address) => LIBRARIES[name].test(address)));
  const normal = main.atLoad.length;
  const { background, ...hero } = first.hero;

  return {
    domain,
    captured_at: new Date(started).toISOString(),
    seconds: Math.round((Date.now() - started) / 100) / 10,
    notes,
    page: {
      url: main.finalUrl,
      status: main.status,
      ...first.page,
      height: whole.height,
      fonts: fonts.names,
      theme: main.look.luma < 115 ? "dark" : "light",
      luma: main.look.luma,
    },
    type: {
      h1: typeFacts("h1", [...heading, "box"]),
      h2: typeFacts("h2", heading),
      body: typeFacts("body", ["size", "weight", "line_height", "letter_spacing", "color"]),
    },
    fonts,
    palette: palette(whole.colours),
    nav: first.nav && {
      ...nav,
      position: navLater?.position ?? nav.position,
      on_scroll: navLater?.on_scroll ?? null,
      scroll_changes: navLater?.scroll_changes ?? null,
      scrolled: navLater?.scrolled ?? null,
    },
    button: first.button && { ...first.button, hover_changes: hover?.hover_changes ?? null, transition_ms: hover?.transition_ms ?? null, hover_detail: hover?.hover_detail ?? null },
    button2: first.button2,
    card: whole.card,
    field: whole.field,
    hero,
    sections: whole.sections,
    section_items: whole.section_items,
    section_count: whole.section_count,
    footer: whole.footer,
    layout: whole.layout,
    motion: {
      load: summarise(main.atLoad),
      scroll: summarise(whole.onScroll),
      transition_elements: whole.transitions.elements,
      transition_ms: whole.transitions.median,
      transition_easing: whole.transitions.easing,
      ...whole.motion,
      background,
      libraries: Object.keys(LIBRARIES).filter((name) => libraries.includes(name) || whole.traces.includes(name)),
      libraries_in_urls: libraries,
      reduced_rule: seen.reducedRule || whole.inlineReduced,
      reduced_asked_by_script: whole.asksReduced,
      reduced_count: reduced,
      // Loads differ by a few animations by chance, so "fewer" needs a tenth less.
      reduced_fewer: normal && reduced !== null ? reduced < normal * 0.9 : null,
    },
  };
}
