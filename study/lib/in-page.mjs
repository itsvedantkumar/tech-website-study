// Runs inside the captured page: installPage() is sent there as source, so it may use nothing from this file's scope.
// It puts the measuring functions on window.__study. Lengths are CSS px; a value that cannot be measured is null.

export function installPage() {
  if (window.__study?.nav) return;
  const study = (window.__study ??= {});
  const vw = innerWidth;
  const vh = innerHeight;

  // ---- colours -------------------------------------------------------------------------------
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ink = canvas.getContext("2d", { willReadFrequently: true });
  const colourCache = new Map();
  /** Any CSS colour as {r, g, b, a}, through the browser's own parser, so lab() and oklch() work. */
  function colour(css) {
    if (!css || css === "none") return null;
    let value = colourCache.get(css);
    if (value !== undefined) return value;
    const plain = css.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
    if (plain) {
      value = { r: +plain[1], g: +plain[2], b: +plain[3], a: plain[4] === undefined ? 1 : +plain[4] };
    } else if (!CSS.supports("color", css)) {
      value = null;
    } else {
      ink.clearRect(0, 0, 1, 1);
      ink.fillStyle = css;
      ink.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
      value = { r, g, b, a: Math.round((a / 255) * 100) / 100 };
    }
    colourCache.set(css, value);
    return value;
  }
  const two = (n) => Math.round(n).toString(16).padStart(2, "0");
  const hex = (c) => (c ? `#${two(c.r)}${two(c.g)}${two(c.b)}${c.a < 1 ? two(c.a * 255) : ""}` : null);
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const distance = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
  const COLOUR_IN_CSS = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)|#[0-9a-f]{3,8}\b/gi;

  // ---- geometry and visibility ---------------------------------------------------------------
  /** The element that really scrolls: the document, or on some sites one tall inner box. */
  function scroller() {
    if (study.scrollBox?.isConnected) return study.scrollBox;
    const root = document.scrollingElement ?? document.documentElement;
    let found = root;
    if (root.scrollHeight <= vh + 50) {
      for (const el of document.querySelectorAll("body, body *")) {
        if (el.scrollHeight <= Math.max(found.scrollHeight, vh + 50) || el.clientHeight < vh * 0.7 || el.clientWidth < vw * 0.7) continue;
        if (/auto|scroll/.test(getComputedStyle(el).overflowY)) found = el;
      }
    }
    return (study.scrollBox = found);
  }
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const top = r.top + scroller().scrollTop;
    return { x: r.left, y: top, w: r.width, h: r.height, right: r.right, bottom: top + r.height };
  };
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  };
  /** Rendered, not transparent, and not cut away by an ancestor that hides its overflow. */
  function visible(el) {
    if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false })) return false;
    const r = el.getBoundingClientRect();
    // One pixel is how pages hide text for screen readers.
    if (r.width < 2 || r.height < 2 || r.right <= 0 || r.left >= vw) return false;
    let parent = el.parentElement;
    for (let i = 0; parent && parent !== document.body && i < 10; i++, parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.opacity < 0.05) return false;
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const p = parent.getBoundingClientRect();
      if (Math.min(r.right, p.right) - Math.max(r.left, p.left) < Math.min(2, r.width) || Math.min(r.bottom, p.bottom) - Math.max(r.top, p.top) < Math.min(2, r.height)) return false;
    }
    return true;
  }
  const words = (el) => (el?.innerText ?? el?.value ?? "").replace(/\s+/g, " ").trim();
  const ownText = (el) => {
    let text = "";
    for (const node of el.childNodes) if (node.nodeType === 3) text += node.data;
    return text.replace(/\s+/g, " ").trim();
  };
  const round = (n, digits = 0) => (Number.isFinite(n) ? Math.round(n * 10 ** digits) / 10 ** digits : null);
  const median = (list) => {
    if (!list.length) return null;
    const sorted = [...list].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const mode = (list) => {
    const counts = new Map();
    for (const item of list) counts.set(item, (counts.get(item) ?? 0) + 1);
    let best = null;
    for (const [item, count] of counts) if (best === null || count > counts.get(best)) best = item;
    return best;
  };
  const splitLayers = (css) => css.split(/,(?![^(]*\))/).map((part) => part.trim());

  // ---- what an element paints ----------------------------------------------------------------
  function ownPaint(style) {
    const paint = { bg: null, gradient: null, image: false, border: null, shadow: false, blur: false, radius: 0, sides: 0 };
    const bg = colour(style.backgroundColor);
    if (bg?.a > 0.02) paint.bg = bg;
    if (style.backgroundImage !== "none") {
      if (style.backgroundImage.includes("gradient(")) paint.gradient = style.backgroundImage;
      if (style.backgroundImage.includes("url(")) paint.image = true;
    }
    let widest = 0;
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const width = parseFloat(style[`border${side}Width`]);
      const c = colour(style[`border${side}Color`]);
      if (width > 0 && style[`border${side}Style`] !== "none" && c?.a > 0.03) {
        paint.sides++;
        if (width > widest) {
          widest = width;
          paint.border = { width, colour: c };
        }
      }
    }
    if (style.boxShadow !== "none") {
      for (const layer of splitLayers(style.boxShadow)) {
        const c = colour(layer.match(COLOUR_IN_CSS)?.[0]);
        const [x = 0, y = 0, blur = 0, spread = 0] = (layer.replace(COLOUR_IN_CSS, "").match(/-?[\d.]+px/g) ?? []).map(parseFloat);
        if (!c || c.a <= 0.02) continue;
        // A sharp ring or hairline drawn with a shadow is a border to the eye.
        if (!blur && !x && !y && spread > 0 && spread <= 3) {
          if (!paint.border || paint.border.colour.a < c.a) paint.border = { width: spread, colour: c };
          paint.sides = 4;
        } else if (!blur && !spread && Math.abs(x) + Math.abs(y) <= 2) {
          paint.border ??= { width: Math.abs(x) + Math.abs(y), colour: c };
          paint.sides ||= 1;
        } else if (!layer.includes("inset") && (blur || x || y)) paint.shadow = true;
      }
    }
    paint.blur = /blur\(/.test(`${style.backdropFilter} ${style.webkitBackdropFilter ?? ""}`);
    paint.radius = parseFloat(style.borderTopLeftRadius) || 0;
    paint.percentRadius = style.borderTopLeftRadius.includes("%");
    return paint;
  }
  const paints = (p) => Boolean(p.bg || p.gradient || p.image || p.border || p.shadow || p.blur);

  /** What the box looks like, whether drawn by the element, a pseudo-element, or a child that fills it. */
  function paintOf(el, share = 0.85) {
    const area = el.getBoundingClientRect();
    const result = { bg: null, gradient: null, image: false, border: null, shadow: false, blur: false, radius: 0, sides: 0, from: null };
    const merge = (p, source, size) => {
      if (!paints(p)) return;
      // A child drawn over its parent is the face people see: a raised button is a dark base under a bright one.
      if ((!result.bg && !result.gradient) || p.bg?.a >= 0.9 || p.gradient) {
        result.bg = p.bg;
        result.gradient = p.gradient;
      }
      result.image ||= p.image;
      result.shadow ||= p.shadow;
      result.blur ||= p.blur;
      if (p.border && (!result.border || p.sides > result.sides)) {
        result.border = p.border;
        result.sides = p.sides;
      }
      if (!result.radius) result.radius = p.percentRadius ? Math.min(size.width, size.height) / 2 : Math.min(p.radius, size.height / 2);
      result.from ??= source;
    };
    merge(ownPaint(getComputedStyle(el)), el, area);
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(el, pseudo);
      if (style.content === "none" || style.content === "normal" || style.opacity < 0.05 || style.position !== "absolute") continue;
      if (parseFloat(style.width) >= area.width * share && parseFloat(style.height) >= area.height * share) merge(ownPaint(style), el, area);
    }
    let seen = 0;
    for (const child of el.querySelectorAll("*:not(svg *)")) {
      if (++seen > 40) break;
      const r = child.getBoundingClientRect();
      if (r.width < area.width * share || r.height < area.height * share || r.width > area.width * 1.3 || r.height > area.height * 1.4) continue;
      const style = getComputedStyle(child);
      if (style.opacity < 0.05 || style.visibility === "hidden" || /^(IMG|VIDEO|CANVAS)$/.test(child.tagName)) continue;
      merge(ownPaint(style), child, r);
    }
    return result;
  }

  /** The colour behind an element: the nearest ancestors that paint, blended. Null over a picture or gradient. */
  function groundOf(el, allowPictures = false) {
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const p = ownPaint(getComputedStyle(node));
      if ((p.image || p.gradient) && !allowPictures && !layers.length) return null;
      if (p.bg) layers.push(p.bg);
      if (p.bg?.a === 1) break;
    }
    return layers.reverse().reduce((under, top) => over(top, under), { r: 255, g: 255, b: 255, a: 1 });
  }

  // ---- overlays that are not part of the design ----------------------------------------------
  const CONSENT = /cookie|consent|gdpr|onetrust|usercentrics|cookiebot|didomi|osano|termly|iubenda|cky-|trustarc|ketch/i;
  function overlays() {
    const found = [];
    const visit = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) visit(el.shadowRoot);
        const position = getComputedStyle(el).position;
        if (position !== "fixed" && position !== "sticky" && el.tagName !== "DIALOG") continue;
        const r = el.getBoundingClientRect();
        // A page may live inside a window of its own; that is no overlay.
        if (r.width * r.height < 5000 || !inView(el) || !visible(el) || el.contains(scroller())) continue;
        const name = `${el.id} ${el.className?.baseVal ?? el.className} ${el.getAttribute("aria-label") ?? ""} ${el.title ?? ""} ${el.src ?? ""}`;
        const text = words(el).slice(0, 1500);
        const consent = CONSENT.test(name) || (/cookie banner|(uses?|using) (\S+ ){0,2}cookies/i.test(text) && text.length < 1500 && r.top > 60) || (/cookie|consent|privacy (choices|preferences)/i.test(text) && /accept|agree|allow|reject|decline|got it|ok\b|manage|settings|dismiss|close/i.test(text) && text.length < 1500 && r.top > 60);
        if (consent || el.getAttribute("role") === "dialog" || el.tagName === "DIALOG") found.push({ el, consent, r });
      }
    };
    visit(document.documentElement);
    return found;
  }
  /** The part of an overlay that is drawn: banners often sit in a transparent box over the whole window. */
  function drawnBox(el) {
    const parts = [];
    const visit = (node) => {
      const p = ownPaint(getComputedStyle(node));
      const r = node.getBoundingClientRect();
      if ((p.bg?.a > 0.5 || p.gradient) && r.width * r.height > 4000) parts.push(r);
      else for (const child of [...(node.shadowRoot?.children ?? []), ...node.children]) visit(child);
    };
    visit(el);
    return parts.length ? parts.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a)) : el.getBoundingClientRect();
  }
  function cookieBanner() {
    let share = 0;
    for (const { consent, el } of overlays()) {
      if (!consent) continue;
      const r = drawnBox(el);
      const w = Math.min(r.right, vw) - Math.max(r.left, 0);
      const h = Math.min(r.bottom, vh) - Math.max(r.top, 0);
      share = Math.max(share, (w * h) / (vw * vh));
    }
    return { present: share > 0, share: round(share * 100, 1), covers_first_screen: share > 0.35 };
  }
  const inOverlay = (el) => (study.overlayEls ??= overlays().map((o) => o.el)).some((o) => o.contains(el) || o.getRootNode().host?.contains(el));

  // ---- navigation bar ------------------------------------------------------------------------
  const PRESSABLE = 'a, button, summary, [role="button"], [aria-haspopup]:not(html):not(body), [aria-expanded]';
  const isPlainMenu = (el) => el.getAttribute("aria-haspopup") !== "dialog" && ((el.hasAttribute("aria-haspopup") && el.getAttribute("aria-haspopup") !== "false") || el.hasAttribute("aria-expanded") || el.tagName === "SUMMARY");

  function findBar() {
    let items = [];
    for (const el of document.querySelectorAll(PRESSABLE)) {
      const r = el.getBoundingClientRect();
      const middle = r.top + r.height / 2;
      if (middle < 0 || middle > 170 || r.height > 110 || r.height < 8 || r.width < 8 || r.width > 420) continue;
      if (inOverlay(el) || !visible(el)) continue;
      items.push({ el, r, middle });
    }
    items = items.filter((a) => !items.some((b) => b !== a && b.el.contains(a.el)));
    let row = [];
    for (const item of items) {
      const mates = items.filter((other) => Math.abs(other.middle - item.middle) <= 13);
      if (mates.length > row.length) row = mates;
    }
    if (row.length < 2) return null;
    const left = Math.min(...row.map((i) => i.r.left));
    const right = Math.max(...row.map((i) => i.r.right));
    if (row.length < 3 && right - left < vw * 0.4) return null;

    let common = row[0].el;
    while (!row.every((i) => common.contains(i.el))) common = common.parentElement;
    const rowTop = Math.min(...row.map((i) => i.r.top));
    const rowBottom = Math.max(...row.map((i) => i.r.bottom));
    // The bar is the largest ancestor that is still only the bar: not a header that also holds an announcement or the hero.
    let bar = null;
    const chain = [];
    for (let el = common; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      chain.push(el);
      if (r.height > 175 || (bar && r.height > rowBottom - rowTop + 90)) continue;
      if (r.height < (rowBottom - rowTop) * 0.7) continue;
      if (bar && bar.getBoundingClientRect().top - r.top > 24 && words(el).length > words(bar).length + 8) break;
      if (r.top > rowTop + 4) continue;
      bar = el;
      // What wraps a pinned bar only holds its place in the page.
      if (/fixed|sticky/.test(getComputedStyle(el).position)) break;
    }
    return { row: row.sort((a, b) => a.r.left - b.r.left), bar, chain, rowTop, rowBottom, left, right };
  }

  const barParts = (found) => {
    // The ground of a pinned bar is often a layer beside its content, inside the same pinned box.
    const pinned = found.chain.find((el) => /fixed|sticky/.test(getComputedStyle(el).position));
    const outer = pinned && pinned.getBoundingClientRect().height <= 220 ? pinned : found.bar;
    const r = outer.getBoundingClientRect();
    const layers = [];
    const add = (p, rect) => paints(p) && layers.push({ p, r: rect });
    for (const el of [outer, ...outer.querySelectorAll("*")]) {
      const er = el.getBoundingClientRect();
      const wide = er.width >= Math.min(found.right - found.left, r.width) * 0.55;
      const style = getComputedStyle(el);
      if (style.opacity < 0.05 || style.visibility === "hidden") continue;
      // A hairline drawn as its own element counts as the bar's border.
      if (el !== outer && wide && er.height > 0 && er.height <= 2 && er.top >= found.rowTop && colour(style.backgroundColor)?.a > 0.03) {
        layers.push({ line: true, r: er });
        continue;
      }
      const tall = er.height >= (found.rowBottom - found.rowTop) * 0.9 && er.height <= 180 && er.top <= found.rowTop + 6 && er.bottom >= found.rowBottom - 6;
      if (!wide || !tall) continue;
      const p = ownPaint(style);
      const pr = p.percentRadius ? er.height / 2 : Math.min(p.radius, er.height / 2);
      add({ ...p, radius: pr }, er);
      for (const pseudo of ["::before", "::after"]) {
        const ps = getComputedStyle(el, pseudo);
        if (ps.content === "none" || ps.content === "normal" || ps.opacity < 0.05 || ps.position !== "absolute") continue;
        const w = parseFloat(ps.width);
        const h = parseFloat(ps.height);
        const pp = ownPaint(ps);
        if (w >= er.width * 0.8 && h <= 2 && pp.bg) layers.push({ line: true, r: er });
        else if (w >= er.width * 0.8 && h >= er.height * 0.7) add({ ...pp, radius: Math.min(pp.radius || pr, er.height / 2) }, er);
      }
    }
    return layers;
  };

  /** How the bar is drawn right now. */
  function barLook(found) {
    const layers = barParts(found);
    const filled = layers.filter((l) => l.p && (l.p.bg?.a > 0.05 || l.p.gradient || l.p.blur || l.p.shadow || l.p.sides >= 3));
    // The box people see: the smallest inset one, when a painted box is narrower than the window and rounded or away from the top.
    const inset = filled.filter((l) => l.r.left >= 8 && l.r.right <= vw - 8 && (l.p.radius >= 4 || l.r.top >= 6));
    const floating = inset.length > 0 && !filled.some((l) => l.r.width >= vw - 4 && l.p.bg?.a > 0.9);
    const drawn = floating ? inset : filled;
    const solidest = drawn.reduce((best, l) => ((l.p.bg?.a ?? 0) > (best?.a ?? 0) ? l.p.bg : best), null);
    const blur = drawn.some((l) => l.p.blur);
    const alpha = solidest?.a ?? 0;
    const background = alpha >= 0.95 ? "solid" : blur ? "blurred" : alpha >= 0.5 ? "solid" : "transparent";
    const shape = floating ? inset.reduce((a, b) => (b.r.width > a.r.width ? b : a)).r : found.bar.getBoundingClientRect();
    return {
      height: round(shape.bottom - Math.max(shape.top, announcementAbove(found.rowTop) ?? shape.top)),
      width: round(shape.width),
      floating,
      radius: floating ? round(Math.max(...inset.map((l) => l.p.radius))) : 0,
      background,
      background_color: hex(solidest),
      border: layers.some((l) => l.line || (l.p.border && l.p.border.width >= 0.5)),
      shadow: drawn.some((l) => l.p.shadow),
    };
  }

  const isButtonLike = (el, ground, tallest = 80) => {
    const text = words(el);
    const r = el.getBoundingClientRect();
    if (!text || r.height < 22 || r.height > tallest) return false;
    const p = paintOf(el);
    if (p.gradient || (p.border && p.sides >= 4 && p.border.colour.a > 0.05)) return true;
    if (!p.bg || p.bg.a <= 0.04) return false;
    return !ground || distance(over(p.bg, ground), ground) > 8;
  };

  /** Words that take up room: a label for screen readers squeezed into one pixel is not a link people see. */
  const showsText = (el) => Boolean(words(el)) && [el, ...el.querySelectorAll("*")].some((node) => {
    const r = node.getBoundingClientRect();
    return ownText(node) && r.width > 5 && r.height > 5 && node.checkVisibility();
  });

  study.nav = function nav() {
    const found = findBar();
    study.bar = found;
    if (!found?.bar) return null;
    const look = barLook(found);
    const ground = groundOf(found.bar, true);
    const middle = vw / 2;
    const logo = found.row[0].r.left < vw * 0.45 ? found.row[0] : null;
    const isLogo = (item) => {
      const href = item.el.getAttribute?.("href");
      return item === logo && (item.el.querySelector("svg, img, picture") || href === "/" || href === "#" || href === location.origin || href === location.href);
    };
    const named = found.row.filter((item) => showsText(item.el) && !isLogo(item));
    // A highlight that slides between the links is a painted box of its own behind one of them.
    const highlights = [...found.bar.querySelectorAll("div, span, li")].filter((el) => !ownText(el) && el.childElementCount < 2).map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 40 && r.height >= 22 && r.height < 80);
    const highlighted = ({ el, r }) => highlights.some((h) => !el.contains(h.el) && Math.abs(h.r.left - r.left) < 14 && Math.abs(h.r.right - r.right) < 14 && Math.abs(h.r.top - r.top) < 10 && h.el.checkVisibility() && parseFloat(getComputedStyle(h.el).opacity) > 0.8 && ownPaint(getComputedStyle(h.el)).bg?.a > 0.03);
    const buttons = named.filter((item) => isButtonLike(item.el, ground) || highlighted(item));
    const links = named.filter((item) => !buttons.includes(item));

    // Links that stand together are one cluster; the largest cluster is "the links", the rest sits beside the buttons.
    const clusters = [];
    for (const item of links) {
      const last = clusters.at(-1)?.at(-1);
      if (last && item.r.left - last.r.right < 56) clusters.at(-1).push(item);
      else clusters.push([item]);
    }
    const main = clusters.reduce((a, b) => (b.length > (a?.length ?? 0) ? b : a), null);
    let align = null;
    if (main) {
      const start = main[0].r.left;
      const end = main.at(-1).r.right;
      const logoEnd = logo && isLogo(logo) ? logo.r.right : found.left;
      if (Math.abs((start + end) / 2 - middle) <= vw * 0.045 && start - logoEnd > 60) align = "centre";
      else align = start - logoEnd < Math.max(...found.row.map((i) => i.r.right)) - end || start < middle * 0.62 ? "left" : "right";
      if (align === "left" && start > middle) align = "right";
    }

    let position = "static";
    for (const el of found.chain) {
      const css = getComputedStyle(el).position;
      if (css === "fixed" || css === "sticky") position = css;
    }
    const hiddenLinks = (item) => {
      const li = item.el.closest("li") ?? item.el.parentElement;
      if (!li || li.contains(found.bar) || found.row.filter((i) => li.contains(i.el)).length > 1) return false;
      return [...li.querySelectorAll("a")].filter((a) => a !== item.el && !visible(a)).length >= 3;
    };
    const top = found.bar.getBoundingClientRect().top;
    return {
      ...look,
      position,
      links: links.length,
      link_align: align,
      menus: links.filter((item) => isPlainMenu(item.el) || item.el.querySelector("[aria-haspopup], [aria-expanded]") || hiddenLinks(item)).length,
      buttons: buttons.length,
      announcement: announcementAbove(found.rowTop) !== null,
      top: round(top),
    };
  };
  /** The bottom edge of a full-width line of text above the links, or null. */
  function announcementAbove(rowTop) {
    if (rowTop < 22) return null;
    for (const x of [vw / 2, vw * 0.4, vw * 0.6]) {
      let bottom = null;
      for (let el = document.elementFromPoint(x, Math.min(rowTop / 2, 20)); el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        const r = el.getBoundingClientRect();
        if (r.height > 110 || r.bottom > rowTop + 2) break;
        if (r.width >= vw * 0.9 && words(el).length >= 10) bottom = r.bottom;
      }
      if (bottom !== null) return bottom;
    }
    return null;
  }

  /** The bar after scrolling: compares with what nav() stored. */
  study.navAfterScroll = function navAfterScroll(before, moved) {
    const bar = study.bar?.bar;
    if (!bar) return null;
    const r = bar.getBoundingClientRect();
    const shown = bar.isConnected && r.bottom > 12 && r.top < 170 && visible(bar) && study.bar.row.some((i) => inView(i.el) && visible(i.el));
    if (!shown) {
      const again = findBar();
      if (again?.bar && again.chain.some((el) => /fixed|sticky/.test(getComputedStyle(el).position))) {
        // Another copy of the bar took over.
        study.bar = again;
        return compareBars(before, barLook(again), before.position === "static" ? "fixed" : before.position);
      }
      const scrolledAway = Math.abs(before.top - moved - r.top) < 80 && r.bottom < 0;
      if (before.position === "static" || (before.position === "sticky" && scrolledAway)) return { position: "static", on_scroll: null, scroll_changes: [], scrolled: null };
      return { position: before.position, on_scroll: "hides", scroll_changes: ["hides"], scrolled: null };
    }
    const row = study.bar.row.filter((i) => i.el.isConnected && visible(i.el)).map((i) => ({ ...i, r: i.el.getBoundingClientRect() })).filter((i) => i.r.top < 200);
    if (!row.length) return compareBars(before, null, before.position);
    const now = {
      ...study.bar,
      row,
      rowTop: Math.min(...row.map((i) => i.r.top)),
      rowBottom: Math.max(...row.map((i) => i.r.bottom)),
      left: Math.min(...row.map((i) => i.r.left)),
      right: Math.max(...row.map((i) => i.r.right)),
    };
    return compareBars(before, barLook(now), before.position === "static" ? "fixed" : before.position);
  };
  function compareBars(before, now, position) {
    const changes = [];
    if (now) {
      if (before.background === "transparent" && now.background !== "transparent") changes.push("gains-background");
      if (now.height < before.height - 5 || now.width < before.width - 60) changes.push("shrinks");
    }
    return { position, on_scroll: now ? (changes[0] ?? "unchanged") : null, scroll_changes: changes, scrolled: now };
  }

  // ---- type ----------------------------------------------------------------------------------
  /** The element whose own text nodes carry most of the words, so nested spans report their real style. */
  function textCarrier(el) {
    let best = el;
    let most = ownText(el).length;
    for (const child of el.querySelectorAll("*")) {
      const length = ownText(child).length;
      if (length > most && child.checkVisibility()) {
        most = length;
        best = child;
      }
    }
    return best;
  }
  const lengthOf = (css) => (css === "normal" ? 0 : parseFloat(css) || 0);
  function typeOf(el) {
    const carrier = textCarrier(el);
    const s = getComputedStyle(carrier);
    const size = parseFloat(s.fontSize);
    const align = getComputedStyle(el).textAlign;
    return {
      text: words(el).slice(0, 200),
      css_family: s.fontFamily.split(",")[0].replace(/["']/g, "").trim(),
      size: round(size, 1),
      weight: Number(s.fontWeight),
      line_height: s.lineHeight === "normal" ? null : round(parseFloat(s.lineHeight) / size, 2),
      letter_spacing: round(lengthOf(s.letterSpacing), 2),
      align: visualAlign(el, align),
      color: hex(colour(s.color)),
      features: s.fontFeatureSettings === "normal" ? [] : s.fontFeatureSettings.split(",").map((f) => f.replace(/["']/g, "").replace(/ (1|on)$/, "").trim()),
      tabular: s.fontVariantNumeric.includes("tabular-nums") || /"tnum"(?! 0| off)/.test(s.fontFeatureSettings),
    };
  }
  /** Text aligned left inside a shrunk, centred box is centred to the eye when it is one line. */
  function visualAlign(el, css) {
    const plain = css === "start" || css === "justify" || css === "-webkit-auto" ? "left" : css === "end" ? "right" : css.replace("-webkit-", "");
    if (plain !== "left") return plain;
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    if (!r.width || r.width > vw * 0.9) return plain;
    const lines = Math.round(r.height / parseFloat(getComputedStyle(textCarrier(el)).fontSize));
    return lines <= 1 && Math.abs(r.left + r.width / 2 - vw / 2) < 12 ? "center" : plain;
  }

  function headline() {
    const h1s = [...document.querySelectorAll('h1, [role="heading"][aria-level="1"]')].filter((el) => visible(el) && showsText(el) && !inOverlay(el) && el.getBoundingClientRect().height > 8);
    const big = h1s.filter((el) => box(el).y < vh * 1.2);
    // Some pages keep a tiny h1 for search engines and draw the headline in another tag.
    let best = big[0] ?? h1s[0] ?? null;
    if (!best || parseFloat(getComputedStyle(textCarrier(best)).fontSize) < 24) {
      const { el } = textItems().filter((t) => t.y < vh && t.size >= 28 && !(study.bar?.bar && study.bar.bar.contains(t.el))).reduce((a, b) => (b.size > (a?.size ?? 0) ? b : a), {}) ?? {};
      if (el) best = el.closest("h1, h2, h3") ?? (el.getBoundingClientRect().height > 8 ? el : el.parentElement);
    }
    return best;
  }

  /** Every visible element that directly holds text. */
  function textItems(faintToo = false) {
    if (!faintToo && study.textCache && performance.now() - study.textCache.at < 400) return study.textCache.items;
    const items = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let node = walker.nextNode(); node && items.length < 6000; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.data.trim() || !el || seen.has(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
      seen.add(el);
      if (faintToo ? !el.checkVisibility({ visibilityProperty: true }) : !visible(el)) continue;
      const b = box(el);
      items.push({ el, ...b, text: ownText(el), size: parseFloat(getComputedStyle(el).fontSize) });
    }
    if (!faintToo) study.textCache = { at: performance.now(), items };
    return items;
  }

  study.type = function type() {
    const h1 = headline();
    study.roles = { h1 };
    let h2 = [...document.querySelectorAll("h2")].filter((el) => visible(el) && showsText(el) && !inOverlay(el) && el !== h1 && !el.closest("footer"));
    // The usual section headline: the most common size among the large ones, since labels and footnotes are marked h2 too.
    const sizeOf = (el) => parseFloat(getComputedStyle(textCarrier(el)).fontSize);
    const footer = footerEl();
    const end = footer ? box(footer).y : Infinity;
    const large = h2.filter((el) => sizeOf(el) >= 22 && box(el).y < end);
    if (large.length) h2 = large;
    else {
      // Section headlines written in other tags: short large lines below the first screen.
      const lines = textItems().filter((t) => t.size >= 22 && t.text.length >= 8 && t.text.length <= 120 && t.y > vh * 0.8 && t.y < end && !inOverlay(t.el)).map((t) => t.el);
      if (lines.length >= 2) h2 = lines;
    }
    const h2Size = mode(h2.map(sizeOf).sort((a, b) => b - a));
    study.roles.h2 = h2.find((el) => parseFloat(getComputedStyle(textCarrier(el)).fontSize) === h2Size) ?? null;

    const items = textItems();
    const totals = new Map();
    // Text still waiting to fade in counts, or the answer would depend on how far the page was scrolled.
    for (const t of textItems(true)) {
      if (t.y > end || t.w < 8 || t.text.length < 25 || t.size < 12 || t.size > 20 || t.el.closest('pre, code, footer, nav, header, [aria-hidden="true"]') || inOverlay(t.el)) continue;
      const s = getComputedStyle(t.el);
      const key = `${s.fontFamily}|${t.size}`;
      const entry = totals.get(key) ?? { chars: 0, el: t.el, longest: 0 };
      entry.chars += t.text.length;
      if (t.text.length > entry.longest) {
        entry.longest = t.text.length;
        entry.el = t.el;
      }
      totals.set(key, entry);
    }
    // Legal notes can outweigh the copy; reading text is 14 px or more wherever a page has a fair amount of it.
    const all = [...totals.entries()].map(([key, entry]) => ({ ...entry, size: parseFloat(key.split("|")[1]) }));
    const copy = all.filter((entry) => entry.size >= 14);
    const sum = (list) => list.reduce((n, entry) => n + entry.chars, 0);
    const pool = sum(copy) >= sum(all) * 0.12 ? copy : all;
    study.roles.body = pool.reduce((a, b) => (b.chars > (a?.chars ?? 0) ? b : a), null)?.el ?? null;
    const bodySize = study.roles.body ? parseFloat(getComputedStyle(study.roles.body).fontSize) : 16;
    study.roles.nav = study.bar?.row?.map((i) => i.el).find((el, index) => index > 0 && el.isConnected && words(el)) ?? null;
    study.roles.button = study.buttonEl ?? null;
    // Small labels: short lines above headings, set smaller than body or in capitals.
    const labels = items.filter((t) => {
      if (t.text.length < 2 || t.text.length > 40 || t.size < 10 || t.size > Math.min(15, bodySize) || t.el.closest('nav, header, footer, button, a, pre, code, [role="button"], [aria-hidden="true"], input')) return false;
      const s = getComputedStyle(t.el);
      return s.textTransform === "uppercase" || t.size < bodySize || (t.text === t.text.toUpperCase() && /[A-Z]{3}/.test(t.text));
    });
    const labelKey = (t) => `${getComputedStyle(t.el).fontFamily}|${t.size}`;
    const commonLabel = mode(labels.map(labelKey));
    study.roles.label = labels.find((t) => labelKey(t) === commonLabel)?.el ?? null;
    study.roles.code = items.find((t) => t.text.length >= 2 && (t.el.closest("pre, code, kbd, samp") || /mono|courier|consol|menlo/i.test(getComputedStyle(t.el).fontFamily.split(",")[0])))?.el ?? null;

    const out = {};
    for (const [role, el] of Object.entries(study.roles)) {
      out[role] = el ? typeOf(el) : null;
      if (el) study.roles[role] = textCarrier(el);
    }
    if (h1) {
      const b = box(h1);
      out.h1.box = { x: round(b.x), y: round(b.y), width: round(b.w), height: round(b.h) };
    }
    out.used_weights = [...new Set(items.map((t) => Number(getComputedStyle(t.el).fontWeight)))].sort((a, b) => a - b);
    return out;
  };
  study.loadedFonts = () => [...document.fonts].filter((f) => f.status === "loaded").map((f) => ({ family: f.family.replace(/["']/g, ""), weight: f.weight, style: f.style }));

  // ---- buttons -------------------------------------------------------------------------------
  const ACTION = /\b(start|get|try|sign|book|demo|download|contact|talk|request|join|install|buy|build|create|open|see|watch|explore|learn|shop|deploy|schedule|subscribe|apply|launch|claim|free)\b/i;
  function pressableInHero() {
    const barEl = study.bar?.bar;
    const out = [];
    for (const el of document.querySelectorAll('a, button, [role="button"], input[type="submit"], input[type="button"]')) {
      const r = el.getBoundingClientRect();
      if (r.top < 40 || r.bottom > vh + 20 || r.height < 14 || r.height > 90 || r.width < 30 || r.width > 520) continue;
      const text = words(el) || el.value || "";
      if (text.length < 2 || text.length > 48 || barEl?.contains(el) || inOverlay(el) || !visible(el)) continue;
      if (/tab|switch|option/.test(el.getAttribute("role") ?? "")) continue;
      out.push({ el, r, text });
    }
    return out;
  }
  const kindOf = (p, ground) => {
    if (p.gradient) return "filled";
    if (p.bg && p.bg.a > 0.03 && (!ground || distance(over(p.bg, ground), ground) > 10)) return "filled";
    return p.border && p.sides >= 4 && p.border.colour.a > 0.04 ? "outline" : "text";
  };
  function buttonFacts(el) {
    if (!el) return null;
    const p = paintOf(el);
    const ground = groundOf(el.parentElement, true);
    const kind = kindOf(p, ground);
    const r = (kind !== "text" && p.from ? p.from : el).getBoundingClientRect();
    const carrier = textCarrier(el);
    const s = getComputedStyle(carrier);
    const range = document.createRange();
    range.selectNodeContents(carrier);
    const t = carrier.tagName === "INPUT" ? null : range.getBoundingClientRect();
    const visibleIcon = [...el.querySelectorAll("svg, img, i")].some((icon) => {
      const ir = icon.getBoundingClientRect();
      return ir.width >= 5 && ir.width <= 48 && ir.height >= 5 && visible(icon);
    });
    const own = getComputedStyle(p.from ?? el);
    const pad = parseFloat(own.paddingLeft) || (t ? Math.max(0, t.left - r.left) : null);
    return {
      text: (words(el) || el.value).slice(0, 80),
      kind,
      background: kind === "text" ? null : p.bg ? hex(p.bg) : null,
      gradient: Boolean(p.gradient),
      color: hex(colour(s.color)),
      border: kind !== "text" && Boolean(p.border),
      border_color: p.border ? hex(p.border.colour) : null,
      radius: kind === "text" ? null : round(p.radius, 1),
      pill: kind !== "text" && p.radius >= r.height / 2 - 1,
      height: round(r.height),
      width: round(r.width),
      padding_x: kind === "text" ? null : round(pad),
      font_size: round(parseFloat(s.fontSize), 1),
      font_weight: Number(s.fontWeight),
      shadow: kind !== "text" && p.shadow,
      icon: visibleIcon || /[→›»↗➔]/.test(words(el)),
    };
  }

  study.buttons = function buttons() {
    study.buttonEl = null;
    const h1 = headline();
    const h = h1 ? h1.getBoundingClientRect() : null;
    const candidates = pressableInHero().map((c) => {
      const p = paintOf(c.el);
      const ground = groundOf(c.el.parentElement, true);
      const kind = kindOf(p, ground);
      let score = kind === "filled" ? 2 : kind === "outline" ? 1 : 0;
      if (kind === "filled" && (p.gradient || Math.abs(luma(over(p.bg, ground)) - luma(ground)) > 70 || distance(over(p.bg, ground), ground) > 120)) score += 2;
      if (h && c.r.top >= h.top && c.r.top < h.bottom + 420) score += 2;
      if (ACTION.test(c.text)) score += 1.5;
      if (c.r.height < 26) score -= 1;
      return { ...c, kind, score };
    }).filter((c) => c.kind !== "text");
    let main = candidates.filter((c) => c.score >= 3).reduce((a, b) => (!a || b.score > a.score + 0.01 ? b : a), null);
    let where = "hero";
    if (!main) {
      where = "navbar";
      // Links that line up without a shared bar each stand on what is behind them.
      const groundUnder = (el) => groundOf(study.bar.bar ?? el.parentElement, true);
      const inBar = (study.bar?.row ?? []).filter((i) => words(i.el) && isButtonLike(i.el, groundUnder(i.el))).map((i) => {
        const p = paintOf(i.el);
        const ground = groundUnder(i.el);
        return { ...i, strength: p.gradient ? 200 : p.bg ? distance(over(p.bg, ground), ground) : 1 };
      });
      main = inBar.reduce((a, b) => (!a || b.strength >= a.strength ? b : a), null);
    }
    if (!main) return { button: null, button2: null };
    study.buttonEl = main.el;
    const m = main.el.getBoundingClientRect();
    let second = null;
    if (where === "hero") {
      const near = pressableInHero().filter((c) => {
        if (c.el === main.el || c.el.contains(main.el) || main.el.contains(c.el)) return false;
        const gapX = Math.max(c.r.left - m.right, m.left - c.r.right, 0);
        const gapY = Math.max(c.r.top - m.bottom, m.top - c.r.bottom, 0);
        return (gapY === 0 && gapX < 90) || (gapX === 0 && gapY < 40 && c.r.top > m.top);
      });
      second = near.sort((a, b) => Math.hypot(a.r.left - m.right, a.r.top - m.top) - Math.hypot(b.r.left - m.right, b.r.top - m.top))[0]?.el ?? null;
    }
    return { button: { where, ...buttonFacts(main.el) }, button2: buttonFacts(second) };
  };

  const HOVER_PROPS = ["background-color", "background-image", "background-position", "background-size", "color", "border-top-color", "box-shadow", "transform", "translate", "scale", "rotate", "opacity", "filter", "text-decoration-line", "text-decoration-color", "border-top-left-radius", "width", "column-gap", "letter-spacing", "clip-path", "fill", "stroke", "outline-color"];
  function hoverState() {
    const state = new Map();
    const el = study.buttonEl;
    const parts = [el, ...[...el.querySelectorAll("*")].slice(0, 30)];
    parts.forEach((part, index) => {
      for (const pseudo of [null, "::before", "::after"]) {
        const s = getComputedStyle(part, pseudo);
        if (pseudo && (s.content === "none" || s.content === "normal")) continue;
        const on = pseudo ? pseudo.slice(2) : index ? "child" : "self";
        for (const property of HOVER_PROPS) state.set(`${index}${pseudo ?? ""}|${property}`, { on, property, value: s.getPropertyValue(property), part, pseudo });
      }
    });
    return state;
  }
  study.hoverBefore = () => {
    study.hover = study.hover ? { ...study.hover, second: hoverState() } : { first: hoverState() };
  };
  /** Where to rest the mouse: a point of the button nothing else covers, or null. */
  study.hoverPoint = () => {
    const el = study.buttonEl;
    if (!el?.isConnected) return null;
    const r = el.getBoundingClientRect();
    for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]) {
      const x = r.left + r.width * fx;
      const y = r.top + r.height * fy;
      const hit = document.elementFromPoint(x, y);
      if (hit && (el.contains(hit) || hit.contains(el) && hit.getBoundingClientRect().height < 120)) return { x, y, left: r.left, top: r.top, width: r.width, height: r.height };
    }
    return null;
  };
  study.hoverAfter = () => {
    const el = study.buttonEl;
    if (!el?.isConnected || !el.matches(":hover")) return null;
    const { first, second } = study.hover;
    const detail = [];
    let time = 0;
    for (const [key, now] of hoverState()) {
      const was = first.get(key);
      // What moves by itself without the mouse is not a hover change.
      if (!was || was.value !== second.get(key)?.value || was.value === now.value) continue;
      const property = now.property.replace("border-top-color", "border-color").replace("border-top-left-radius", "border-radius");
      detail.push({ on: now.on, property, from: was.value.slice(0, 120), to: now.value.slice(0, 120) });
      const s = getComputedStyle(now.part, now.pseudo);
      const times = s.transitionDuration.split(",").map((t) => parseFloat(t) * (t.includes("ms") ? 1 : 1000));
      const props = s.transitionProperty.split(",").map((p) => p.trim());
      const index = props.findIndex((p) => p === "all" || p === now.property || now.property.startsWith(p));
      if (index >= 0) time = Math.max(time, times[index % times.length]);
    }
    // A colour that children inherit is one change, not one per child.
    const unique = detail.filter((d, i) => detail.findIndex((o) => o.property === d.property && o.from === d.from && o.to === d.to) === i);
    return { hover_changes: [...new Set(unique.map((d) => d.property))], hover_detail: unique.slice(0, 12), transition_ms: unique.length ? round(time) : null };
  };

  // ---- first screen --------------------------------------------------------------------------
  study.hero = function hero() {
    const counts = { images: 0, videos: 0, videos_autoplay: 0, canvases: 0, svgs: 0 };
    const seen = (el, w, h) => {
      const r = el.getBoundingClientRect();
      return r.width >= w && r.height >= h && Math.min(r.bottom, vh) - Math.max(r.top, 0) >= Math.min(24, r.height) && inView(el) && !inOverlay(el) && visible(el);
    };
    let background = "none";
    const h1 = headline()?.getBoundingClientRect();
    const covers = (el) => {
      const r = el.getBoundingClientRect();
      const share = ((Math.min(r.right, vw) - Math.max(r.left, 0)) * (Math.min(r.bottom, vh) - Math.max(r.top, 0))) / (vw * vh);
      const behind = h1 && r.left <= h1.left + 4 && r.right >= h1.right - 4 && r.top <= h1.top + 4 && r.bottom >= h1.bottom - 4;
      return share > 0.3 && (behind || share > 0.85);
    };
    for (const el of document.querySelectorAll("img, video, canvas, svg")) {
      const tag = el.tagName.toLowerCase();
      if (tag === "img" && seen(el, 40, 24)) counts.images++;
      if (tag === "video" && seen(el, 80, 60)) {
        counts.videos++;
        if (el.autoplay || !el.paused) counts.videos_autoplay++;
        if (covers(el)) background = "video";
      }
      if (tag === "canvas" && seen(el, 80, 60)) {
        counts.canvases++;
        if (background === "none" && covers(el)) background = "canvas";
      }
      if (tag === "svg" && !el.parentElement?.closest("svg") && seen(el, 200, 100)) counts.svgs++;
    }
    for (const el of document.querySelectorAll("div, section, span, a, figure, header")) {
      if (getComputedStyle(el).backgroundImage.includes("url(") && seen(el, 60, 60)) counts.images++;
    }
    return { ...counts, background };
  };

  study.page = function page() {
    const meta = document.querySelector('meta[name="description" i], meta[property="og:description" i]');
    const root = groundOf(document.body, true);
    const h1 = headline();
    let first = h1 ? groundOf(h1, false) : null;
    // A full-width layer beside the text can carry the first section's colour; a picture or canvas there leaves it unknown.
    if (h1 && first) {
      const r = h1.getBoundingClientRect();
      const x = Math.max(0, r.left - 20);
      for (const el of document.elementsFromPoint(x, Math.min(vh - 1, r.top + r.height / 2))) {
        if (el.contains(h1)) continue;
        const er = el.getBoundingClientRect();
        if (er.width < vw * 0.9) continue;
        if (/^(IMG|VIDEO|CANVAS|svg|PICTURE|IFRAME)$/.test(el.tagName)) first = null;
        else {
          const p = ownPaint(getComputedStyle(el));
          if (p.image || p.gradient) first = null;
          else if (p.bg?.a === 1) first = p.bg;
        }
        break;
      }
    }
    const generator = document.querySelector('meta[name="generator" i]')?.content ?? "";
    const html = document.documentElement;
    const urls = [...document.querySelectorAll("script[src], link[href]")].map((el) => el.src || el.href).join(" ");
    const builders = [];
    if (/\/_next\//.test(urls) || document.querySelector("#__next, #__NEXT_DATA__")) builders.push("next");
    if (/framerusercontent\.com/.test(urls) || /framer/i.test(generator)) builders.push("framer");
    if (/webflow/i.test(generator) || html.dataset.wfSite || html.dataset.wfPage) builders.push("webflow");
    if (/wordpress/i.test(generator) || /\/wp-(content|includes)\//.test(urls)) builders.push("wordpress");
    if (/astro/i.test(generator) || /\/_astro\//.test(urls) || document.querySelector("astro-island")) builders.push("astro");
    if (/\/_nuxt\//.test(urls) || document.querySelector("#__nuxt, #__NUXT_DATA__")) builders.push("nuxt");
    const consent = cookieBanner();
    return {
      title: document.title.trim(),
      description: meta?.content?.trim() || null,
      height: scroller().scrollHeight,
      background: hex(root),
      hero_background: hex(first),
      builders,
      cookie_banner: consent.present,
      cookie_banner_share: consent.share,
      cookie_banner_covers: consent.covers_first_screen,
    };
  };

  study.ready = () => {
    const h1 = headline();
    return Boolean(h1 && inView(h1)) || textItems().filter((t) => t.y < vh).length > 6;
  };
  study.empty = () => !words(document.body) && !document.querySelector("img, video, canvas, svg");

  // ---- the full page: blocks and sections ----------------------------------------------------
  const isHeading = (el) => /^H[1-4]$/.test(el.tagName) || el.getAttribute("role") === "heading";
  function footerEl() {
    const page = scroller().scrollHeight;
    const named = [...document.querySelectorAll('footer, [role="contentinfo"], [id*="footer" i], [class*="footer" i]')].filter((el) => {
      const b = box(el);
      return b.w >= vw * 0.6 && b.h >= 40 && b.bottom > page - 700 && b.h < 3500 && visible(el);
    });
    const best = named.reduce((a, b) => (!a || box(b).h * box(b).w > box(a).h * box(a).w * 1.02 ? b : a), null);
    // A wrapper that reaches far above the links is the closing section plus the footer.
    // Legal notes may follow the footer, so a real one may end well above the page's end.
    const real = [...document.querySelectorAll('footer, [role="contentinfo"]')].filter((el) => {
      const b = box(el);
      return b.w >= vw * 0.5 && b.h >= 40 && b.y > page * 0.4 && b.bottom > page - 3000 && visible(el) && el.querySelectorAll("a").length >= 3;
    });
    if (real.length) return real.reduce((a, b) => (box(b).h > box(a).h ? b : a));
    if (best) return best;
    // No name to go by: the box around the last links of the page, when it holds a footer's worth of them.
    let found = null;
    for (let el = [...document.querySelectorAll("a[href]")].filter((a) => visible(a) && scroller().contains(a) && !study.bar?.bar?.contains(a)).at(-1)?.parentElement; el && el !== document.body; el = el.parentElement) {
      const b = box(el);
      if (b.h > 1600 || b.y < page - 2000) break;
      if (b.w >= vw * 0.6 && el.querySelectorAll("a").length >= 8) found = el;
    }
    return found;
  }
  function blocks() {
    const footer = footerEl();
    const limit = footer ? box(footer).y + 4 : Infinity;
    const usable = (el) => {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|LINK|NAV)$/.test(el.tagName) || el === footer || footer?.contains(el)) return false;
      if (getComputedStyle(el).position === "fixed" || inOverlay(el)) return false;
      if (study.bar?.bar && (el === study.bar.bar || study.bar.bar.contains(el))) return false;
      const b = box(el);
      return b.h >= 40 && b.w >= vw * 0.5 && b.y < limit - 20 && el.checkVisibility();
    };
    const split = (el, depth) => {
      let kids = [...el.children].filter((k) => getComputedStyle(k).display === "contents" ? true : usable(k));
      kids = kids.flatMap((k) => (getComputedStyle(k).display === "contents" ? [...k.children].filter(usable) : [k]));
      if (!kids.length) return [el];
      const b = box(el);
      // Wide tiles with narrow ones beside or between them are one grid, not a stack of sections.
      const narrow = [...el.children].filter((k) => !kids.includes(k) && !/fixed|absolute/.test(getComputedStyle(k).position) && k.checkVisibility()).map(box).filter((n) => n.w >= 150 && n.w < vw * 0.5 && n.h >= 100);
      if (narrow.length >= 2 || narrow.some((n) => kids.some((k) => Math.min(box(k).bottom, n.bottom) - Math.max(box(k).y, n.y) > 50))) return [el];
      if (kids.length === 1) return b.h > 1100 || box(kids[0]).h > b.h * 0.85 ? split(kids[0], depth + 1) : [el];
      const sorted = kids.map((k) => ({ k, b: box(k) })).sort((x, y) => x.b.y - y.b.y);
      let flow = sorted.filter(({ k }) => !/absolute|sticky/.test(getComputedStyle(k).position));
      // One part holds the page, the others float over it (a notice, a menu).
      const whole = flow.find((f) => f.b.h > b.h * 0.8 && flow.every((o) => o === f || o.b.h < b.h * 0.15));
      if (whole && flow.some((o) => o !== whole && o.b.y < whole.b.bottom - 60 && o.b.bottom > whole.b.y + 60)) flow = [whole];
      for (let i = 1; i < flow.length; i++) if (flow[i].b.y < flow[i - 1].b.bottom - 60) return [el];
      if (flow.length < 2) return flow.length ? split(flow[0].k, depth + 1) : [el];
      return flow.flatMap(({ k, b: kb }) => (kb.h > 1400 && depth < 14 ? split(k, depth + 1) : [k]));
    };
    const pieces = split(scroller() === document.scrollingElement ? document.body : scroller(), 0).map((el) => ({ el, ...box(el) }));
    // A heading and what it introduces belong together, also when they are separate boxes.
    const out = [];
    for (const piece of pieces) {
      const heads = [...piece.el.querySelectorAll("h1, h2"), ...(isHeading(piece.el) ? [piece.el] : [])].filter(visible);
      const last = out.at(-1);
      const lastIsIntro = last && last.bottom - last.y < 420 && last.headed && last.els.length === 1 && !last.pressable;
      const sameSection = last && piece.el.parentElement === last.els[0].parentElement && piece.el.parentElement.closest("section, article");
      if (last && piece.y - last.bottom < 260 && ((!heads.length && (sameSection || lastIsIntro)) || (lastIsIntro && !heads.length))) {
        last.els.push(piece.el);
        last.bottom = Math.max(last.bottom, piece.bottom);
        continue;
      }
      out.push({ els: [piece.el], y: piece.y, bottom: piece.bottom, headed: heads.length > 0, pressable: piece.h > 200 && Boolean(piece.el.querySelector("a, button")) });
    }
    return { list: out.filter((b) => b.bottom - b.y >= 60), footer };
  }

  const within = (block, selector) => {
    const all = block.els.flatMap((el) => [...(el.matches(selector) ? [el] : []), ...el.querySelectorAll(selector)]);
    // The last block can wrap the footer, which is measured on its own.
    return study.footerEl && block.els.some((el) => el.contains(study.footerEl)) ? all.filter((el) => !study.footerEl.contains(el)) : all;
  };

  /** Repeated siblings of one size, at least two side by side or three stacked. */
  function siblingGroups(block, minWidth = 170, minHeight = 100) {
    const groups = [];
    for (const parent of within(block, "*")) {
      if (parent.childElementCount < 2 || parent.closest("svg, nav") || parent.tagName === "TR") continue;
      const kids = [...parent.children].map((el) => ({ el, ...box(el) })).filter((k) => k.w >= minWidth && k.w <= vw * 0.75 && k.h >= minHeight && k.x < vw && k.right > 0 && k.el.checkVisibility());
      if (kids.length < 2) continue;
      groups.push({ parent, kids, columns: Math.max(...kids.map((k) => kids.filter((o) => Math.abs(o.y - k.y) < 12).length)) });
    }
    return groups;
  }
  const nearlyEqual = (list, tolerance) => {
    const m = median(list);
    return list.every((n) => Math.abs(n - m) <= m * tolerance);
  };

  function blockText(block) {
    return block.els.map(words).join(" ").slice(0, 6000);
  }
  function headingOf(block) {
    const heads = within(block, 'h1, h2, h3, [role="heading"]').filter((el) => visible(el) && words(el));
    const main = heads.find((el) => /^H[12]$/.test(el.tagName)) ?? heads[0];
    if (main) return words(main).slice(0, 160);
    const large = textItems().filter((t) => t.size >= 24 && t.text.length > 6 && block.els.some((el) => el.contains(t.el)));
    return large[0]?.text.slice(0, 160) ?? null;
  }

  function classify(block) {
    const hits = [];
    const add = (kind, el, evidence) => {
      const y = el ? box(el).y : block.y;
      if (!hits.some((h) => h.kind === kind)) hits.push({ kind, y, evidence });
    };
    const heading = headingOf(block) ?? "";
    const headAll = within(block, 'h1, h2, h3, [role="heading"]').filter(visible).map(words).join(" | ").slice(0, 1200);
    const text = blockText(block);
    const items = textItems().filter((t) => block.els.some((el) => el.contains(t.el)) && !study.footerEl?.contains(t.el));

    // Logo strip: many small marks of one height, few words.
    const drawnByMask = (el) => !el.childElementCount && !el.textContent.trim() && getComputedStyle(el).maskImage.includes("url(");
    const marks = [...within(block, "img, svg"), ...within(block, "div, span, i").filter(drawnByMask)].filter((el) => {
      if (el.parentElement?.closest("svg") || el.closest('button, [role="tab"], nav, pre')) return false;
      const r = el.getBoundingClientRect();
      return r.height >= 10 && r.height <= 90 && r.width >= 34 && r.width <= 260 && r.width / r.height >= 1.15 && el.checkVisibility();
    }).map((el) => ({ el, ...box(el) }));
    let strip = [];
    for (const m of marks) {
      const near = marks.filter((o) => Math.abs(o.y + o.h / 2 - m.y - m.h / 2) < 130);
      const between = near.length ? items.filter((t) => t.text.length > 24 && t.y > Math.min(...near.map((n) => n.y)) - 4 && t.bottom < Math.max(...near.map((n) => n.bottom)) + 4) : [];
      if (near.length > strip.length && between.length <= 2) strip = near;
    }
    // Marks on tall cards name the cards; they are no strip.
    if (strip.length) {
      let common = strip[0].el.parentElement;
      while (!strip.every((m) => common.contains(m.el))) common = common.parentElement;
      const cellOf = (el) => {
        let cell = el;
        while (cell.parentElement !== common) cell = cell.parentElement;
        return box(cell).h;
      };
      const cells = new Set(strip.map((m) => [...common.children].find((c) => c.contains(m.el))));
      if (cells.size >= strip.length * 0.6 && median(strip.map((m) => cellOf(m.el))) > 230) strip = [];
    }
    const spread = strip.length ? Math.max(...strip.map((m) => m.right)) - Math.min(...strip.map((m) => m.x)) : 0;
    if (strip.length >= 4 && spread > vw * 0.3) add("logo-strip", strip[0].el, `${strip.length} marks`);
    else {
      const claim = items.find((t) => /^(trusted|used|loved|chosen|backed) by\b|\b(power(s|ing)|trusted by) (the |teams|over|more|\d)/i.test(t.text) && t.text.length < 120);
      if (claim && marks.length >= 3) add("logo-strip", claim.el, `"${claim.text.slice(0, 50)}"`);
    }

    // Names with a small mark each, set in one quiet row: customers, or the tools a product works with.
    for (const parent of hits.length ? [] : within(block, "ul, div")) {
      const kids = [...parent.children].map((el) => ({ el, ...box(el), text: words(el) })).filter((k) => k.h >= 14 && k.h <= 64 && k.w >= 36 && k.w <= 260);
      if (kids.length < 4 || kids.length !== parent.childElementCount || kids.some((k) => Math.abs(k.y - kids[0].y) > 8 || !k.text || k.text.length > 24 || !k.el.querySelector("svg, img") || k.el.matches("a, button") || k.el.querySelector("a, button"))) continue;
      const before = items.filter((t) => t.bottom <= kids[0].y + 4 && t.y > kids[0].y - 120).map((t) => t.text).join(" ");
      add(/compatib|works? with|integrat|connect/i.test(before) ? "integrations" : "logo-strip", parent, `${kids.length} names with marks`);
      if (hits.length === 2) break;
    }

    // Stats: big numbers side by side.
    const numbers = items.filter((t) => t.size >= 26 && /^[<>~+$€£]?\s?\d[\d.,]*\s?(\+|%|x|×|k|m|b|bn|t|ms|s|hrs?|h|min|m\+|k\+|b\+|million|billion|trillion|days?|weeks?|years?|★)*\+?$/i.test(words(t.el).slice(0, 20)) && !/^\d$/.test(t.text) && !/^0\d$/.test(t.text));
    const row = numbers.filter((n) => numbers.some((o) => o !== n && Math.abs(o.y - n.y) < 40 || o !== n && Math.abs(o.x - n.x) < 20 && Math.abs(o.y - n.y) < 320));
    const prices = items.filter((t) => /(^|\s)[$€£]\s?\d/.test(t.text) && t.size >= 20);
    const priced = prices.length >= 2 && /(\/|per |a )\s?(mo\b|month|seat|user|year|yr|editor|member)/i.test(text);
    if (row.length >= 2 && !priced) add("stats", row[0].el, `${row.length} numbers`);

    if (priced || (/\b(pricing|plans)\b/i.test(heading) && prices.length >= 1)) add("pricing", prices[0]?.el, `${prices.length} prices`);

    const quotes = within(block, 'blockquote, q, [class*="testimonial" i], [class*="quote" i]').filter((el) => visible(el) && words(el).length > 40);
    const quoted = items.filter((t) => /^[“"«]/.test(words(t.el)) && words(t.el).length > 45);
    const handles = items.filter((t) => /^@\w{2,}$/.test(t.text));
    // Cards that name a person's job beside a few lines of text.
    const jobs = items.filter((t) => t.text.length < 70 && /\b(CEO|CTO|CFO|COO|CMO|founder|co-?founder|head of|director|VP|vice president|manager|controller|engineer|lead|president|partner)\b/i.test(t.text) && t.size <= 18);
    const people = jobs.length >= 3 && items.filter((t) => t.text.length > 45).length >= 3 ? jobs : [];
    if (quotes.length || quoted.length || handles.length >= 3 || people.length || /testimonial|what (our )?(customers|people|users|teams|they).{0,20}(say|think)|loved by (teams|people|developers|thousands)|wall of love|hear (it )?from|don.t (just )?take our word/i.test(headAll)) add("testimonials", (quotes[0] ?? quoted[0]?.el ?? handles[0]?.el ?? people[0]?.el), `${quotes.length + quoted.length + handles.length + people.length} quotes`);

    const linksTo = (pattern) => within(block, "a[href]").filter((a) => pattern.test(new URL(a.href, location.href).pathname) && visible(a) && (words(a) || box(a).h > 160));
    const stories = linksTo(/\/(customers?|case-?stud(y|ies)|customer-stories|success-stories|stories)\/[^/]+/i);
    // A quote that links to its story is still a testimonial.
    const quoting = hits.some((hit) => hit.kind === "testimonials") && stories.length < 4;
    if ((stories.length >= 2 && !quoting) || (stories.length && !quoting && /read (the |their |full |more )?(\w+ )?(story|case)|case stud/i.test(text)) || /case stud|customer stor|success stor/i.test(headAll)) add("case-studies", stories[0], `${stories.length} story links`);

    if (/integrat|connect(s|ed)? (with|to) |works (with|where)|plug(s)? into|(your|favou?rite|existing) (tools|stack|apps)\b/i.test(heading) || linksTo(/\/(integrations?|marketplace|apps)\/[^/]+/i).length >= 4) add("integrations", null, heading.slice(0, 60));

    const table = within(block, 'table, [role="table"], [role="grid"]').find((el) => visible(el) && !el.closest("pre") && (el.querySelector("tr")?.children.length ?? 0) >= 3 && el.querySelectorAll("tr").length >= 3 && box(el).w > 500);
    if (/\bvs\.?\b|compare[ds]?\b|comparison|the old way|before and after|how (we|\w+) (stack|compare)/i.test(heading) || (table && /\bvs\b|other|traditional|compare/i.test(words(table)))) add("comparison", table, table ? "table" : heading.slice(0, 60));

    const openers = within(block, 'details, [aria-expanded], [class*="accordion" i] button').filter((el) => visible(el) && words(el).length > 12 && !study.bar?.bar?.contains(el));
    if (/frequently asked|\bfaqs?\b|questions\b.{0,20}(answer|\?)|(common|got|have|any|your) questions/i.test(headAll) || openers.filter((el) => /\?\s*$/.test(words(el).split(/(?<=\?)/)[0])).length >= 3) add("faq", openers[0], `${openers.length} openers`);

    const posts = linksTo(/\/(blog|news|changelog|articles?|resources|insights|press|newsroom|releases|posts?|engineering)\/[^/]+/i);
    if (new Set(posts.map((a) => a.href)).size >= 2 || /\b(from (the|our) blog|latest (news|posts|articles|updates|from)|changelog|what.s (new|happening)|see the latest|recent (posts|releases)|in the news|newsroom|resources)\b/i.test(headAll)) add("blog-teaser", posts[0], `${posts.length} links`);

    const mail = within(block, 'input[type="email"], input[name*="email" i], input[placeholder*="email" i]').find(visible);
    if (mail && /newsletter|subscribe|stay (up|in)|updates|inbox/i.test(text.slice(0, 1500)) && /newsletter|subscribe|updates|inbox/i.test(words(mail.closest("section, form, div[class]")?.parentElement ?? mail.parentElement).slice(0, 800))) add("newsletter", mail, "email field");

    const code = within(block, 'pre, [class*="code-block" i], [class*="codeblock" i], [class*="shiki" i], [class*="prism" i], .monaco-editor, .cm-editor').find((el) => visible(el) && box(el).h >= 48 && box(el).w >= 200 && words(el).length > 20);
    const monoLines = items.filter((t) => /mono|courier|consol|menlo/i.test(getComputedStyle(t.el).fontFamily.split(",")[0]) && /[{}();=<>$]|\b(npm|npx|curl|import|const|def|SELECT)\b/.test(t.text));
    if (code || monoLines.length >= 5) add("code-sample", code ?? monoLines[0].el, code ? "code block" : `${monoLines.length} code lines`);

    // Controls inside a picture of the product are part of the picture.
    const real = (el) => visible(el) && !el.closest('[aria-hidden="true"], [inert], [role="img"]') && (words(el) ? parseFloat(getComputedStyle(textCarrier(el)).fontSize) >= 13 : Boolean(el.querySelector("svg, img")));
    const tabs = within(block, '[role="tab"]').filter(real);
    const switches = within(block, 'button[aria-selected], button[aria-pressed], button[data-state="active"], button[data-state="inactive"]').filter(real);
    if (tabs.length >= 2 || switches.length >= 3) add("product-tour", tabs[0] ?? switches[0], `${Math.max(tabs.length, switches.length)} tabs`);

    // Grids: cells of one size are a feature grid; painted cells of mixed sizes that tile a box are a bento grid.
    const inPicture = (el) => Boolean(el.closest('[aria-hidden="true"], [inert], [role="img"]'));
    const cells = siblingGroups(block, 170, 54).filter((g) => !inPicture(g.parent)).map((g) => ({ ...g, cells: g.kids.filter((k) => words(k.el).length > 30 && items.filter((t) => k.el.contains(t.el)).length >= 2) }));
    const covered = (k) => [...k.el.querySelectorAll("img, video, canvas, picture")].some((m) => box(m).w * box(m).h > k.w * k.h * 0.7);
    const apart = (list) => !list.some((a, i) => list.slice(i + 1).some((b) => Math.min(a.right, b.right) - Math.max(a.x, b.x) > 12 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 12));
    const tiles = [];
    for (const g of cells) {
      if (g.kids.length < 3 || g.columns < 2) continue;
      const painted = g.kids.filter((k) => {
        if (k.h < 100) return false;
        if (covered(k)) return true;
        const p = paintOf(k.el, 0.8);
        return (p.bg || p.border || p.gradient || p.shadow || p.image) && (p.radius >= 2 || p.border || p.bg);
      });
      if (painted.length < Math.max(3, g.kids.length * 0.6) || !apart(painted)) continue;
      const w = painted.map((k) => k.w);
      const hs = painted.map((k) => k.h);
      const inRow = painted.some((a) => painted.some((b) => b !== a && Math.abs(a.y - b.y) < 12 && Math.max(a.w, b.w) / Math.min(a.w, b.w) > 1.25));
      const mixed = Math.max(...w) / Math.min(...w) > 1.25 || (Math.max(...hs) / Math.min(...hs) > 1.35 && g.columns >= 2);
      const rows = new Set(painted.map((k) => Math.round(k.y / 14))).size;
      const spanW = Math.max(...painted.map((k) => k.right)) - Math.min(...painted.map((k) => k.x));
      const spanH = Math.max(...painted.map((k) => k.bottom)) - Math.min(...painted.map((k) => k.y));
      const area = painted.reduce((sum, k) => sum + k.w * k.h, 0) / (spanW * spanH);
      if (mixed && area > 0.7 && (inRow || rows >= 2) && spanH > 380 && spanW > vw * 0.45) tiles.push(g);
    }
    // A bento is often built from rows; rows of the same box whose cells do not line up count too.
    if (!tiles.length) {
      const rows = cells.filter((g) => g.columns >= 2 && g.columns === g.kids.length && g.kids.every((k) => k.h >= 180 && paintOf(k.el, 0.8).from));
      for (const a of rows) {
        const b = rows.find((o) => o !== a && o.parent.parentElement === a.parent.parentElement && Math.abs(o.kids[0].w - a.kids[0].w) > 60);
        const uneven = !nearlyEqual(a.kids.map((k) => k.w), 0.12);
        if (b && (uneven || a.kids.length !== b.kids.length || !nearlyEqual(b.kids.map((k) => k.w), 0.12))) {
          tiles.push(a);
          break;
        }
      }
    }
    if (tiles.length) add("bento-grid", tiles[0].parent, `${tiles[0].kids.length} tiles`);
    const special = hits.some((hit) => /testimonials|pricing|blog-teaser|case-studies|stats|faq|bento-grid/.test(hit.kind));
    const grid = cells.find((g) => g.cells.length >= 3 && g.columns >= 2 && g.columns <= 6 && nearlyEqual(g.cells.map((k) => k.w), 0.08) && g.cells.every((k) => words(k.el).length < 700));
    if (grid && !special) add("feature-grid", grid.parent, `${grid.cells.length} cells in ${grid.columns} columns`);

    return { heading: heading || null, hits: hits.sort((a, b) => a.y - b.y), text };
  }

  /** Text beside a picture, with the side it stands on. */
  function mediaRow(block) {
    const big = (r) => r.w >= 280 && r.h >= 180 && r.w <= vw * 0.72;
    const media = within(block, "img, video, canvas, svg, iframe, [class*='image' i], [class*='visual' i], [class*='media' i], [style*='background-image']").filter((el) => el.checkVisibility()).map((el) => ({ ...box(el), el })).filter(big);
    const heads = within(block, "h2, h3, h4").filter((el) => visible(el) && words(el)).map((el) => ({ el, ...box(el) }));
    const rows = [];
    for (const head of heads) {
      const beside = media.find((m) => m.y - 40 < head.y && m.bottom + 40 > head.bottom && !m.el.contains(head.el) && (m.x >= head.x + Math.min(head.w, 200) || m.right <= head.x + 8));
      if (beside && !rows.some((r) => Math.abs(r.y - head.y) < 180)) rows.push({ y: head.y, side: beside.x > head.x ? "right" : "left", el: head.el });
    }
    return rows;
  }

  study.sections = function sections() {
    const { list, footer } = blocks();
    study.blocks = list;
    study.footerEl = footer;
    const found = list.map(classify);

    const items = [];
    found.forEach((f, i) => {
      for (const hit of f.hits) items.push({ kind: hit.kind, top: round(hit.y), heading: f.heading, evidence: hit.evidence });
      list[i].text = f.text;
    });
    // Alternating rows run across neighbouring blocks.
    const rows = list.filter((_, i) => !found[i].hits.some((hit) => hit.kind === "bento-grid")).flatMap(mediaRow).sort((a, b) => a.y - b.y);
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].side !== rows[i - 1].side && rows[i].y - rows[i - 1].y < 1300 && rows[i].y - rows[i - 1].y > 200) {
        items.push({ kind: "alternating-rows", top: round(rows[i - 1].y), heading: words(rows[i - 1].el).slice(0, 160), evidence: "picture changes side" });
        break;
      }
    }
    // The closing call to action: the last short block before the footer (or the footer's own top) with a headline and a button.
    const isCta = (els, text) => {
      const block = { els };
      const hasButton = within(block, 'a, button, [role="button"], input[type="submit"]').some((el) => visible(el) && isButtonLike(el, groundOf(el.parentElement, true), 140));
      const large = within(block, 'h1, h2, h3, h4, p, div, span').some((el) => visible(el) && ownText(el).length > 5 && parseFloat(getComputedStyle(el).fontSize) >= 22);
      return hasButton && large && text.split(" ").length < 90;
    };
    const tail = list.slice(1).slice(-3).reverse().find((b) => b.bottom - b.y < 1100 && isCta(b.els, b.text));
    if (tail) items.push({ kind: "closing-cta", top: round(tail.y), heading: headingOf(tail), evidence: "last block before the footer" });
    else if (footer) {
      const top = [...footer.querySelectorAll("*")].find((el) => {
        const b = box(el);
        return b.w > vw * 0.4 && b.h > 80 && b.y < box(footer).y + box(footer).h * 0.5 && isCta([el], words(el)) && el.querySelectorAll("a").length <= 4;
      });
      if (top) items.push({ kind: "closing-cta", top: round(box(top).y), heading: headingOf({ els: [top] }), evidence: "inside the footer" });
    }
    const footMail = footer && [...footer.querySelectorAll('input[type="email"], input[placeholder*="email" i]')].find(visible);
    if (footMail && !items.some((i) => i.kind === "newsletter")) items.push({ kind: "newsletter", top: round(box(footMail).y), heading: null, evidence: "email field in the footer" });

    items.sort((a, b) => a.top - b.top);
    const kept = items.filter((item, i) => item.kind !== items[i - 1]?.kind);
    return { sections: kept.map((i) => i.kind), section_items: kept, section_count: list.length };
  };

  study.footer = function footer() {
    const el = footerEl();
    if (!el) return null;
    const links = [...el.querySelectorAll("a")].filter((a) => visible(a));
    const named = links.filter((a) => words(a)).map((a) => ({ a, ...box(a) }));
    // Columns: link lists that start at the same left edge with at least two links under each other.
    const lefts = [];
    for (const link of named) {
      const group = lefts.find((g) => Math.abs(g.x - link.x) < 14);
      if (group) group.links.push(link);
      else lefts.push({ x: link.x, links: [link] });
    }
    // Links that only happen to line up (languages, social icons) share no narrow box.
    const listed = (g) => g.links.some((link, i) => {
      const next = g.links[i + 1];
      if (!next || next.y - link.bottom > 40 || next.y - link.y < 8) return false;
      let common = link.a.parentElement;
      while (!common.contains(next.a)) common = common.parentElement;
      return box(common).w < vw * 0.45;
    });
    const columns = lefts.filter(listed).length;
    const bottom = box(el);
    const wide = (b) => b.w >= vw * 0.5 && b.w / b.h > 1.8 && b.y >= bottom.y;
    const glyphs = [...el.querySelectorAll("svg, img")].filter((m) => visible(m) && box(m).h >= 90 && wide(box(m)) && !(m.tagName === "IMG" && box(m).w >= vw * 0.98 && box(m).h > 380));
    const letters = textItems().filter((t) => el.contains(t.el) && t.size >= 130 && t.text.length <= 24);
    return { height: round(bottom.h), columns, links: links.length, wordmark: glyphs.length > 0 || letters.length > 0 };
  };

  // ---- cards, fields, layout -----------------------------------------------------------------
  study.cards = function cards() {
    const found = [];
    const seen = new Set();
    for (const g of siblingGroups({ els: [document.body] }, 170, 110)) {
      const cardsHere = [];
      for (const kid of g.kids) {
        if (seen.has(kid.el) || kid.w > vw * 0.62 || kid.el.closest("footer, nav, pre") || inOverlay(kid.el) || !visible(kid.el)) continue;
        const p = paintOf(kid.el, 0.8);
        const ground = groundOf(g.parent, true);
        const filled = p.gradient || (p.bg && distance(over(p.bg, ground), ground) > 5);
        const edged = p.border && p.sides >= 4;
        if (!filled && !edged && !p.shadow) continue;
        cardsHere.push({ kid, p, edged: Boolean(edged) });
      }
      const m = median(cardsHere.map((c) => c.kid.w));
      const same = cardsHere.filter((c) => Math.abs(c.kid.w - m) <= m * 0.08);
      if (same.length < 2 || same.length < g.kids.length * 0.5) continue;
      for (const c of same) {
        seen.add(c.kid.el);
        for (const inner of c.kid.el.querySelectorAll("*")) seen.add(inner);
        const r = c.kid.el.getBoundingClientRect();
        const edge = r.left + (c.edged ? c.p.border.width : 0);
        const lefts = [];
        for (const t of c.kid.el.querySelectorAll("*")) {
          if (!ownText(t) || !t.checkVisibility()) continue;
          const d = t.getBoundingClientRect().left + (parseFloat(getComputedStyle(t).paddingLeft) || 0) - edge;
          if (d >= 0 && d < r.width / 2) lefts.push(d);
        }
        found.push({ radius: c.p.radius, border: c.edged, shadow: c.p.shadow, padding: lefts.length ? Math.min(...lefts) : null, columns: g.columns });
      }
    }
    if (!found.length) return null;
    const half = (key) => found.filter((c) => c[key]).length * 2 >= found.length;
    return {
      count: found.length,
      radius: round(median(found.map((c) => c.radius)), 1),
      border: half("border"),
      shadow: half("shadow"),
      padding: round(median(found.map((c) => c.padding).filter((n) => n !== null))),
      columns: mode(found.map((c) => c.columns)),
    };
  };

  study.fields = function fields() {
    const list = [...document.querySelectorAll("input, textarea, select")].filter((el) => !/^(hidden|checkbox|radio|submit|button|range|file|image|color|reset)$/.test(el.type) && visible(el) && !inOverlay(el) && el.getBoundingClientRect().width >= 60);
    if (!list.length) return null;
    const el = list[0];
    const r = el.getBoundingClientRect();
    let p = ownPaint(getComputedStyle(el));
    let h = r.height;
    // The visible field is often a wrapper around a bare input.
    for (let node = el.parentElement, i = 0; node && i < 4 && !p.border && !p.bg; i++, node = node.parentElement) {
      const nr = node.getBoundingClientRect();
      if (nr.height > 200 || nr.width > r.width + 320) break;
      const np = ownPaint(getComputedStyle(node));
      if (np.border || np.bg) {
        p = np;
        h = nr.height;
      }
    }
    return { count: list.length, height: round(h), radius: round(Math.min(p.radius, h / 2), 1), border: Boolean(p.border), border_color: p.border ? hex(p.border.colour) : null };
  };

  study.layout = function layout() {
    const list = study.blocks ?? blocks().list;
    const widths = new Map();
    const paddings = [];
    const spans = [];
    const texts = textItems();
    const mediaEls = [...document.querySelectorAll("img, video, canvas, svg, iframe")].filter(visible).map(box).filter((b) => b.w >= 24 && b.w < vw * 0.9 && b.h >= 16);
    for (const block of list) {
      const inside = (b) => b.y >= block.y - 2 && b.bottom <= block.bottom + 2;
      const content = [...texts.filter((t) => inside(t) && block.els.some((el) => el.contains(t.el))), ...mediaEls.filter(inside)];
      if (!content.length) continue;
      const top = Math.min(...content.map((c) => c.y));
      const bottom = Math.max(...content.map((c) => c.bottom));
      spans.push({ top, bottom });
      if (block.y > 40) paddings.push(top - block.y);
      paddings.push(block.bottom - bottom);
    }
    // The content column: a centred box narrower than the window, weighed by how much of the page it holds.
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.height < 120 || r.width < 640 || r.width > vw - 16 && !parseFloat(getComputedStyle(el).paddingLeft)) continue;
      const s = getComputedStyle(el);
      if (s.position === "fixed" || s.display === "inline" || el.closest("svg, footer")) continue;
      const left = r.left + parseFloat(s.paddingLeft);
      const right = r.right - parseFloat(s.paddingRight);
      if (Math.abs(left - (vw - right)) > 6 || right - left > vw - 24 || right - left < 640 || !el.childElementCount) continue;
      const width = Math.round((right - left) / 4) * 4;
      const parent = el.parentElement?.getBoundingClientRect();
      if (parent && Math.abs(parent.width - r.width) < 2 && Math.abs(parent.height - r.height) < 2) continue;
      widths.set(width, (widths.get(width) ?? 0) + r.height);
    }
    let contentWidth = null;
    for (const [width, height] of widths) if (contentWidth === null || height > widths.get(contentWidth)) contentWidth = width;
    const gaps = [];
    for (let i = 1; i < spans.length; i++) if (spans[i].top > spans[i - 1].bottom) gaps.push(spans[i].top - spans[i - 1].bottom);
    const columns = siblingGroups({ els: [document.body] }).filter((g) => g.columns >= 2 && g.kids.length >= 2 && nearlyEqual(g.kids.map((k) => k.w), 0.1) && !g.parent.closest("footer")).map((g) => g.columns);
    return {
      content_width: contentWidth,
      section_padding: round(median(paddings.filter((p) => p >= 0))),
      grid_columns: mode(columns),
      rhythm: round(median(gaps)),
    };
  };

  // ---- palette -------------------------------------------------------------------------------
  /** Raw colours with the area each really shows: boxes painted in page order onto a coarse grid. */
  study.colours = function colours() {
    const CELL = 12;
    const height = Math.min(scroller().scrollHeight, 24000);
    const cols = Math.ceil(vw / CELL);
    const rows = Math.ceil(height / CELL);
    const names = [];
    const ids = new Map();
    const id = (name) => {
      if (!ids.has(name)) {
        ids.set(name, names.length);
        names.push(name);
      }
      return ids.get(name);
    };
    const root = groundOf(document.body, true);
    const grid = new Uint16Array(cols * rows).fill(id(hex(root)));
    const MEDIA = id("media");
    const GRADIENT = id("gradient");
    const parse = (name) => ({ r: parseInt(name.slice(1, 3), 16), g: parseInt(name.slice(3, 5), 16), b: parseInt(name.slice(5, 7), 16), a: 1 });
    const fill = (b, value, blend) => {
      const x0 = Math.max(0, Math.round(b.x / CELL));
      const x1 = Math.min(cols, Math.round(b.right / CELL));
      const y0 = Math.max(0, Math.round(b.y / CELL));
      const y1 = Math.min(rows, Math.round(b.bottom / CELL));
      const mixed = new Map();
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const at = y * cols + x;
          if (!blend) grid[at] = value;
          else if (names[grid[at]][0] === "#") {
            const under = grid[at];
            if (!mixed.has(under)) mixed.set(under, id(hex(over(blend, parse(names[under])))));
            grid[at] = mixed.get(under);
          }
        }
      }
    };
    const texts = new Map();
    const borders = new Map();
    const presses = new Map();
    const small = new Map();
    const gradients = [];
    const bump = (map, key, by) => key && map.set(key, (map.get(key) ?? 0) + by);
    const bar = study.bar?.bar;

    for (const el of document.body.querySelectorAll("*")) {
      if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || s.display === "none") continue;
      const b = box(el);
      if (b.w < 1 || b.h < 1 || b.y > height || !visible(el) || inOverlay(el)) continue;
      const tag = el.tagName;
      if (/^(IMG|VIDEO|CANVAS|IFRAME|PICTURE)$/.test(tag)) {
        if (b.w > 30 && b.h > 30 && s.opacity > 0.3) fill(b, MEDIA);
        continue;
      }
      const p = ownPaint(s);
      const text = ownText(el);
      const press = el.closest('a, button, [role="button"]');
      const clipText = s.backgroundClip === "text" || s.webkitBackgroundClip === "text";
      if (p.gradient && b.w >= 40 && b.h >= 16) {
        const stops = [...new Set((p.gradient.match(COLOUR_IN_CSS) ?? []).map((c) => colour(c)).filter((c) => c?.a > 0.3).map((c) => hex({ ...c, a: 1 })))];
        const where = clipText ? "text" : press && b.h < 90 ? "button" : b.w >= vw * 0.9 ? (b.h > height * 0.5 ? "page" : "section") : "card";
        if (stops.length >= 2) gradients.push({ el, colors: stops.slice(0, 6), where, area: b.w * b.h });
      }
      if (!clipText && b.w >= CELL && b.h >= CELL) {
        if (p.image && !p.gradient) fill(b, MEDIA);
        else if (p.gradient && b.w * b.h > 2000 && gradients.at(-1)?.area === b.w * b.h) fill(b, GRADIENT);
        else if (p.bg) p.bg.a >= 0.99 ? fill(b, id(hex({ ...p.bg, a: 1 }))) : fill(b, null, { ...p.bg, a: p.bg.a * s.opacity });
      }
      if (p.bg?.a > 0.6 && b.h < 90 && b.w < 480) bump(press ? presses : small, hex({ ...p.bg, a: 1 }), b.w * b.h);
      if (p.border && b.w > 40) bump(borders, hex(over(p.border.colour, groundOf(el, true))), (b.w + b.h) * p.border.width);
      if (text) {
        const size = parseFloat(s.fontSize);
        const c = colour(s.webkitTextFillColor || s.color);
        const ground = groundOf(el, true);
        if (c?.a > 0.05 && !clipText) {
          const area = text.length * size * size * 0.5;
          const shown = hex(over({ ...c, a: c.a * s.opacity }, ground));
          const key = `${shown}|${hex(ground)}`;
          bump(texts, key, area);
          if (press && !bar?.contains(el)) bump(presses, shown, area * 0.4);
        }
      }
    }
    const areas = new Map();
    for (const cell of grid) areas.set(cell, (areas.get(cell) ?? 0) + 1);
    const list = (map) => [...map].map(([name, area]) => ({ name, area })).sort((a, b) => b.area - a.area).slice(0, 60);
    const button = study.buttonEl?.isConnected ? paintOf(study.buttonEl) : null;
    let ofButton = button?.bg?.a > 0.6 ? [hex({ ...button.bg, a: 1 })] : (button?.gradient?.match(COLOUR_IN_CSS) ?? []).map(colour).filter((c) => c?.a > 0.5).map((c) => hex({ ...c, a: 1 }));
    if (!ofButton.length) ofButton = gradients.filter((g) => study.buttonEl?.contains(g.el)).flatMap((g) => g.colors);
    return {
      ground: hex(root),
      cells: grid.length,
      areas: [...areas].map(([cell, count]) => ({ name: names[cell], area: count / grid.length })).sort((a, b) => b.area - a.area).slice(0, 80),
      texts: list(texts),
      borders: list(borders),
      presses: list(presses),
      small: list(small),
      button: ofButton,
      gradients: gradients.sort((a, b) => b.area - a.area).slice(0, 40).map(({ colors, where }) => ({ colors, where })),
    };
  };

  Object.assign(study, { paintOf, siblingGroups, box, visible, scroller, words, ownText, median, mode, round, inOverlay, textItems });
}
