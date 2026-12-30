// Runs inside the captured page, like in-page.mjs: both functions are sent as source and use nothing from this file's scope.

/** Added before the page's own scripts: collects every animation the page starts, and whether scripts ask about reduced motion. */
export function installWatcher() {
  if (window.top !== window || window.__study) return;
  const study = (window.__study = {});
  study.asksReducedMotion = false;
  const matchMedia = window.matchMedia.bind(window);
  window.matchMedia = (query) => {
    if (/prefers-reduced-motion/.test(query)) study.asksReducedMotion = true;
    return matchMedia(query);
  };

  const known = new WeakSet();
  let bucket = [];
  const describe = (animation) => {
    const { effect } = animation;
    if (!effect?.getKeyframes) return null;
    const timing = effect.getComputedTiming();
    const duration = Number(timing.duration);
    // Reduced-motion styles often shorten an animation to nothing instead of removing it; a scroll-driven one has no time in ms.
    if (!(duration > 50)) return null;
    const frames = effect.getKeyframes();
    const properties = new Set();
    for (const frame of frames) {
      for (const key of Object.keys(frame)) if (!/^(offset|computedOffset|easing|composite)$/.test(key)) properties.add(key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
    }
    let easing = timing.easing === "linear" && frames[0]?.easing ? frames[0].easing : timing.easing;
    if (/^linear\(/.test(easing)) easing = "spring";
    return {
      kind: animation instanceof CSSTransition ? "css-transition" : animation instanceof CSSAnimation ? "css-animation" : "script",
      duration: Math.round(duration),
      infinite: timing.iterations === Infinity,
      easing: easing.replace(/\s+/g, " ").replace(/(\d\.\d{3})\d+/g, "$1"),
      properties: [...properties],
    };
  };
  study.collect = () => {
    for (const animation of document.getAnimations()) {
      if (known.has(animation)) continue;
      known.add(animation);
      const facts = describe(animation);
      if (facts) bucket.push(facts);
    }
  };
  /** What was seen since the last call. */
  study.takeAnimations = () => {
    study.collect();
    const seen = bucket;
    bucket = [];
    return seen;
  };
  setInterval(() => document.documentElement && study.collect(), 150);
  // Sections the browser skips while they are off screen have no size to measure and stay blank in the full picture.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("*{content-visibility:visible!important}");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  study.showAll = () => document.adoptedStyleSheets.includes(sheet) || (document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]);
}

/** Added after the page has settled, on top of installPage(). */
export function installMotion() {
  const study = window.__study;
  if (study.beginScroll) return;
  const vh = innerHeight;
  const { median, round, visible, box, scroller, inOverlay } = study;

  study.transitions = () => {
    const times = [];
    const easings = [];
    for (const el of document.querySelectorAll("body *")) {
      const s = getComputedStyle(el);
      if (s.transitionProperty === "none") continue;
      const time = Math.max(...s.transitionDuration.split(",").map((t) => parseFloat(t) * 1000));
      if (!(time > 1) || !el.checkVisibility()) continue;
      // A child that only inherits its parent's reset still counts once per element: this is how much of the page can ease.
      times.push(time);
      easings.push(s.transitionTimingFunction.split(/,(?![^(]*\))/)[0].trim());
    }
    return { elements: times.length, median: round(median(times)), easing: study.mode(easings) };
  };

  const offsetOf = (s) => {
    let x = 0;
    let y = 0;
    let plain = true;
    if (s.transform !== "none") {
      const m = new DOMMatrixReadOnly(s.transform);
      x += m.m41;
      y += m.m42;
      plain = Math.abs(m.m12) < 0.01 && Math.abs(m.m21) < 0.01;
    }
    if (s.translate && s.translate !== "none") {
      const [tx = 0, ty = 0] = s.translate.split(" ").map(parseFloat);
      x += tx;
      y += ty;
    }
    return { x, y, plain, length: Math.hypot(x, y) };
  };

  /** Elements below the first screen that are transparent or shifted now, and so may appear on scroll. */
  function waiting() {
    const list = new Map();
    for (const el of document.querySelectorAll("body *")) {
      if (list.size >= 400) break;
      const s = getComputedStyle(el);
      const faint = s.opacity < 0.3;
      if (!faint && s.transform === "none" && s.translate === "none") continue;
      if (el.closest("svg") || el.closest("[aria-hidden='true'] [role='menu']") || inOverlay(el)) continue;
      const b = box(el);
      if (b.y < vh * 0.95 || b.w < 20 || b.h < 8 || s.position === "fixed" || s.display === "none") continue;
      const offset = offsetOf(s);
      if (!faint && (!offset.plain || offset.length < 6 || offset.length > 400)) continue;
      list.set(el, { faint, opacity: +s.opacity, offset });
    }
    return list;
  }
  study.noteWaiting = () => {
    study.waitingFirst = waiting();
  };

  let watch = [];
  let stop = false;
  const NUMBER = /^[^\d]{0,3}\d[\d.,\s]*[^\d]{0,8}$/;

  study.beginScroll = () => {
    // Only what stayed hidden while the page stood still: a carousel changes without any scrolling.
    const now = waiting();
    for (const [el, first] of study.waitingFirst ?? now) {
      const later = now.get(el);
      if (later && later.faint === first.faint && Math.abs(later.offset.length - first.offset.length) < 2) watch.push({ el, ...later, started: null, ended: null, last: `${later.opacity}|${later.offset.length.toFixed(1)}` });
    }
    study.numbers = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.data.trim();
      if (text.length <= 14 && NUMBER.test(text) && node.parentElement && box(node.parentElement).y > vh * 0.6) study.numbers.set(node.parentElement, { values: [node.parentElement.textContent.trim()] });
    }
    study.tracks = new Map();
    const frame = () => {
      const t = performance.now();
      for (const w of watch) {
        if (w.done) continue;
        const r = w.el.getBoundingClientRect();
        if (r.top > vh * 1.3 || r.bottom < -vh * 0.5) continue;
        const s = getComputedStyle(w.el);
        const offset = offsetOf(s);
        const key = `${(+s.opacity).toFixed(2)}|${offset.length.toFixed(1)}`;
        if (key !== w.last) {
          w.started ??= w.at ?? t;
          w.ended = t;
          w.last = key;
          w.time = Math.max(w.time ?? 0, ...w.el.getAnimations().map((a) => a.effect?.getComputedTiming()).filter((x) => x && x.iterations !== Infinity && Number(x.duration) < 5000).map((x) => Number(x.duration)));
        }
        w.at = t;
        w.now = { opacity: +s.opacity, length: offset.length };
        if (w.ended && t - w.ended > 700 && w.now.opacity > 0.9) w.done = true;
      }
      for (const [el, entry] of study.numbers) {
        const text = el.textContent.trim();
        if (text !== entry.values.at(-1) && entry.values.length < 40) entry.values.push(text);
      }
      if (!stop) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  const clippedBy = (el) => {
    for (let node = el.parentElement, i = 0; node && node !== document.body && i < 6; i++, node = node.parentElement) {
      const s = getComputedStyle(node);
      if (/hidden|clip|auto|scroll/.test(`${s.overflowX} ${s.overflowY}`) || s.maskImage !== "none") return node;
    }
    return null;
  };
  /** Things that could be running tape: rows wider than their frame, and children that move by themselves. */
  function tapes() {
    const list = [];
    const near = (r) => r.bottom > 0 && r.top < vh && r.height > 12;
    for (const el of document.querySelectorAll("body *")) {
      if (el.childElementCount < 2 || el.closest("svg")) continue;
      const r = el.getBoundingClientRect();
      if (!near(r) || (r.width < 400 && r.height < 300)) continue;
      const own = /hidden|clip/.test(getComputedStyle(el).overflowX) && el.scrollWidth > r.width * 1.2;
      const frame = own ? el : clippedBy(el);
      if (!frame) continue;
      const f = frame.getBoundingClientRect();
      if (r.width > f.width * 1.05 || r.height > f.height * 1.15 || el.scrollWidth > f.width * 1.2) {
        list.push({ el, group: el.parentElement });
        // Some scripts move every item of the row and leave the row itself in place.
        for (const child of [...el.children].filter((c) => c.getBoundingClientRect().width >= 24).slice(0, 8)) list.push({ el: child, group: el, single: true });
      }
    }
    for (const animation of document.getAnimations()) {
      const el = animation.effect?.target;
      if (!el || animation.effect.pseudoElement || animation.effect.getComputedTiming().iterations !== Infinity || el.closest("svg")) continue;
      const r = el.getBoundingClientRect();
      const frame = near(r) && r.width >= 24 ? clippedBy(el) : null;
      if (frame && frame.getBoundingClientRect().width >= 240 && el.parentElement.childElementCount >= 2) list.push({ el, group: el.parentElement, single: el.childElementCount < 2 });
    }
    return list.slice(0, 500);
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const position = (el) => {
    const r = el.getBoundingClientRect();
    // Positions belong to the last drawn frame, so the clock must be that frame's too.
    return { t: document.timeline.currentTime, x: r.left, y: r.top + scroller().scrollTop };
  };
  /** Scroll to y, stay there, and look for tape moving at a constant speed while nothing scrolls. */
  study.scrollStep = async (y, dwell) => {
    const root = scroller();
    root.scrollTo({ top: y, behavior: "instant" });
    await wait(dwell * 0.4);
    const found = await runningTapes(dwell);
    if ([...found].some((group) => !study.tracks.has(group))) {
      // An entrance glides at an even speed for a moment too; a tape still runs once entrances are over.
      await wait(900);
      const still = await runningTapes(dwell);
      for (const group of found) if (still.has(group)) study.tracks.set(group, true);
    }
    return Math.round(root.scrollTop);
  };
  async function runningTapes(dwell) {
    const running = new Set();
    const list = tapes();
    // On a busy machine frames come late, and a speed needs a few of them.
    const gap = Math.max(dwell * 0.3, list.length ? 160 : 0);
    const a = list.map(({ el }) => position(el));
    await wait(gap);
    const b = list.map(({ el }) => position(el));
    await wait(gap);
    const c = list.map(({ el }) => position(el));
    const moving = new Map();
    list.forEach((item, i) => {
      for (const axis of ["x", "y"]) {
        if (b[i].t <= a[i].t || c[i].t <= b[i].t) continue;
        const v1 = (b[i][axis] - a[i][axis]) / (b[i].t - a[i].t);
        const v2 = (c[i][axis] - b[i][axis]) / (c[i].t - b[i].t);
        // px per ms; below 0.008 is standing still, above 0.6 is a slide change.
        if (Math.abs(v1) < 0.008 || Math.abs(v1) > 0.6 || v1 * v2 <= 0 || Math.abs(v1 - v2) > Math.max(0.006, Math.abs(v1) * 0.3)) continue;
        const entry = moving.get(item.group) ?? { speeds: [], wide: false };
        entry.speeds.push(v1);
        entry.wide ||= !item.single;
        moving.set(item.group, entry);
        break;
      }
    });
    for (const [group, { speeds, wide }] of moving) {
      // Items of one tape keep pace; things that float about each go their own way.
      const middle = study.median(speeds);
      const together = speeds.filter((v) => Math.abs(v - middle) <= Math.abs(middle) * 0.3).length;
      if (wide || (together >= 3 && together >= speeds.length * 0.8)) running.add(group);
    }
    return running;
  }

  study.motionResult = () => {
    stop = true;
    const reveals = [];
    for (const w of watch) {
      if (!w.ended || !w.now) continue;
      const appeared = w.faint ? w.now.opacity >= 0.85 : w.offset.length - w.now.length > w.offset.length * 0.8;
      if (!appeared) continue;
      const measured = w.time > 0 ? w.time : w.ended - w.started;
      // Switched on from one frame to the next is showing, not moving in.
      if (measured < 60) continue;
      // A change that runs with the scroll wheel for seconds is tied to scrolling, not an entrance.
      if (measured > 4000 || (!w.faint && measured > 2500)) continue;
      reveals.push({ el: w.el, distance: Math.min(w.offset.length - w.now.length, 600), time: measured });
    }
    const moved = reveals.map((r) => r.distance).filter((d) => d >= 1);

    // Tracks inside tracks are one tape.
    const groups = [...study.tracks.keys()].filter((g) => ![...study.tracks.keys()].some((o) => o !== g && o.contains(g)));
    let sticky = 0;
    const counted = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.classList?.contains("pin-spacer")) {
        if (el.getBoundingClientRect().height > vh * 1.2) {
          sticky++;
          counted.push(el);
        }
        continue;
      }
      const s = getComputedStyle(el);
      if (s.position !== "sticky" || !visible(el) || counted.some((c) => c.contains(el)) || el.closest("table, header, nav")) continue;
      const r = el.getBoundingClientRect();
      const parent = el.parentElement.getBoundingClientRect();
      if (study.bar?.bar && (el.contains(study.bar.bar) || study.bar.bar.contains(el))) continue;
      if (r.height < vh * 0.25 || r.width < 200 || parent.height - r.height < 200) continue;
      if (counted.some((c) => c.parentElement === el.parentElement)) continue;
      counted.push(el);
      sticky++;
    }
    const counting = [];
    for (const { values } of study.numbers.values()) {
      const nums = values.map((v) => parseFloat(v.replace(/[^\d.]/g, ""))).filter(Number.isFinite);
      const ups = nums.filter((n, i) => i && n > nums[i - 1]).length;
      if (nums.length >= 4 && ups >= (nums.length - 1) * 0.8) counting.push(`${values[0]} to ${values.at(-1)}`);
    }
    if ([...document.querySelectorAll("number-flow, number-flow-react")].some((el) => study.visible(el) && !el.closest('[aria-hidden="true"]'))) counting.push("number-flow");
    return {
      reveals: { count: reveals.length, distance: moved.length ? round(median(moved)) : null, ms: reveals.length ? round(median(reveals.map((r) => r.time))) : null },
      sticky_sections: sticky,
      marquees: groups.length,
      counters: counting.length > 0,
      seen: {
        marquees: groups.map((g) => ({ top: round(box(g).y), text: study.words(g).slice(0, 40) })),
        counters: counting.slice(0, 5),
        reveals: reveals.slice(0, 5).map((r) => ({ top: round(box(r.el).y), text: study.words(r.el).slice(0, 40) })),
        sticky: counted.map((el) => ({ top: round(box(el).y), height: round(box(el).h) })),
      },
    };
  };

  /** Libraries that leave a trace in the page even when they are bundled under another file name. */
  study.libraryTraces = () => {
    const found = [];
    const html = document.documentElement;
    if (window.gsap || window.gsapVersions || window.TweenMax) found.push("gsap");
    if (window.ScrollTrigger || document.querySelector(".pin-spacer")) found.push("scrolltrigger");
    if (document.querySelector("[data-framer-appear-id], [data-projection-id], [data-framer-name]") || window.MotionIsMounted) found.push("motion");
    if (document.querySelector("lottie-player, dotlottie-player, dotlottie-wc, [data-animation-type='lottie']") || window.lottie || window.bodymovin) found.push("lottie");
    if (window.__THREE__ || window.THREE) found.push("three");
    if (document.querySelector("spline-viewer")) found.push("spline");
    if (/\blenis\b/.test(html.className) || window.lenis || window.lenisVersion || window.Lenis) found.push("lenis");
    if (document.querySelector("[data-scroll-container]") || /has-scroll-(init|smooth)/.test(html.className)) found.push("locomotive");
    return found;
  };
}
