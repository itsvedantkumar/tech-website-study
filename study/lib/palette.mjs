// Turns the raw colours measured in the page (study.colours() in in-page.mjs) into the palette facts.

const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const isHex = (name) => name[0] === "#";

export function oklab(hex) {
  const [r, g, b] = channels(hex).map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** {hex, share, l, c, h}; a grey has no hue. */
export function describe(hex, share = null) {
  const { L, a, b } = oklab(hex);
  const c = Math.hypot(a, b);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return {
    hex: hex.slice(0, 7),
    share: share === null ? null : Math.round(share * 1000) / 10,
    l: Math.round(L * 1000) / 1000,
    c: Math.round(c * 1000) / 1000,
    h: c < 0.02 ? null : Math.round((h + 360) % 360) % 360,
  };
}

const apart = (x, y) => {
  const p = oklab(x);
  const q = oklab(y);
  return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
};
const contrast = (x, y) => {
  const light = (hex) => {
    const [r, g, b] = channels(hex).map(linear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  const [p, q] = [light(x), light(y)];
  return p > q ? p / q : q / p;
};
const hueGap = (x, y) => Math.min(Math.abs(x - y), 360 - Math.abs(x - y));

/** Shades nobody can tell apart become one colour, named after the largest. */
function merge(list, threshold = 0.02) {
  const out = [];
  for (const { name, area } of [...list].sort((a, b) => b.area - a.area)) {
    const same = out.find((o) => apart(o.name, name) < threshold);
    if (same) same.area += area;
    else out.push({ name, area });
  }
  return out.sort((a, b) => b.area - a.area);
}

const CHROMATIC = 0.045;
const chromaOf = (hex) => describe(hex).c;

export function palette(raw) {
  if (!raw) return null;
  const areas = merge(raw.areas.filter((a) => isHex(a.name)));
  // The ground is what most of the page shows; a body colour hidden behind full-width sections is not it.
  const ground = areas[0] ?? { name: raw.ground, area: 0 };
  const surfaces = areas.filter((a) => a !== ground && a.area >= 0.01).slice(0, 5);

  const texts = raw.texts.map(({ name, area }) => {
    const [ink, under] = name.split("|");
    return { ink, under, area, contrast: contrast(ink, under) };
  });
  const allText = texts.reduce((sum, t) => sum + t.area, 0);
  const inks = merge(texts.map((t) => ({ name: t.ink, area: t.area })));
  const contrastOf = (hex) => {
    const own = texts.filter((t) => apart(t.ink, hex) < 0.02);
    return own.reduce((sum, t) => sum + t.contrast * t.area, 0) / own.reduce((sum, t) => sum + t.area, 0);
  };
  const strong = inks.filter((ink) => chromaOf(ink.name) < 0.09).map((ink) => ({ ...ink, contrast: contrastOf(ink.name) }));
  // Main text is the most used ink that is not a quiet one; quiet text reads clearly weaker on its own ground.
  const best = Math.max(0, ...strong.filter((s) => s.area > allText * 0.08).map((s) => s.contrast));
  const text = strong.find((s) => s.contrast >= best * 0.7) ?? strong[0] ?? inks[0] ?? null;
  // On another ground (white words on a dark band) a colour is not quieter, only elsewhere.
  const under = text && texts.filter((t) => apart(t.ink, text.name) < 0.02).sort((a, b) => b.area - a.area)[0].under;
  const beside = (hex) => texts.filter((t) => apart(t.ink, hex) < 0.02 && apart(t.under, under) < 0.1).reduce((sum, t) => sum + t.area, 0);
  const quiet = text ? (strong.find((s) => s !== text && s.contrast < text.contrast * 0.75 && beside(s.name) > allText * 0.02) ?? null) : null;

  const presses = merge(raw.presses);
  const colouredPress = presses.find((p) => chromaOf(p.name) >= CHROMATIC);
  const areaShare = (hex) => raw.areas.filter((a) => isHex(a.name) && apart(a.name, hex) < 0.02).reduce((sum, a) => sum + a.area, 0);
  const allPresses = presses.reduce((sum, p) => sum + p.area, 0);
  // Of a gradient button, its strongest colour.
  const button = [...raw.button].sort((a, b) => chromaOf(b) - chromaOf(a))[0] ?? null;
  let accent = button;
  if ((!button || chromaOf(button) < CHROMATIC) && colouredPress && colouredPress.area > allPresses * 0.15) accent = colouredPress.name;

  // Further accents: coloured ink, badges, buttons and coloured sections, each apart from the accent and from one another.
  const pageArea = raw.cells * 144;
  const coloured = merge(
    [
      ...raw.areas.filter((a) => isHex(a.name)),
      ...inks.map((t) => ({ name: t.name, area: (t.area * 0.4) / pageArea })),
      ...raw.small.map((s) => ({ name: s.name, area: (s.area * 0.1) / pageArea })),
      ...presses.map((s) => ({ name: s.name, area: (s.area * 0.1) / pageArea })),
    ].filter((a) => chromaOf(a.name) >= CHROMATIC),
    0.05,
  ).filter((a) => a.area >= 0.0002);
  const accents = coloured.filter((a) => !accent || apart(a.name, accent) >= 0.05).slice(0, 8);

  const hues = [];
  for (const { name } of [...(accent && chromaOf(accent) >= CHROMATIC ? [{ name: accent }] : []), ...coloured]) {
    const { h } = describe(name);
    if (!hues.some((other) => hueGap(other, h) < 28)) hues.push(h);
  }

  const { c, h } = describe(ground.name);
  const { a, b } = oklab(ground.name);
  const hue = h ?? ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  const temperature = c < 0.0035 ? "neutral" : hue >= 330 || hue < 125 ? "warm" : "cool";

  const gradients = [];
  for (const g of raw.gradients) {
    // A fade to the same colour, or a grey sheen, is shading rather than a gradient people notice.
    const visible = merge(g.colors.map((name) => ({ name, area: 1 })), 0.06).map((x) => x.name);
    if (visible.length < 2 || (visible.every((x) => chromaOf(x) < 0.03) && g.where !== "text")) continue;
    if (!gradients.some((o) => o.where === g.where && o.colors.join() === visible.join())) gradients.push({ colors: visible, where: g.where });
  }

  const border = merge(raw.borders)[0];
  return {
    ground: describe(ground.name, ground.area),
    surfaces: surfaces.map((s) => describe(s.name, s.area)),
    text: text ? describe(text.name, text.area / allText) : null,
    quiet_text: quiet ? describe(quiet.name, quiet.area / allText) : null,
    border: border ? describe(border.name) : null,
    accent: accent ? describe(accent, areaShare(accent)) : null,
    accents: accents.map((x) => describe(x.name, areaShare(x.name))),
    hues: hues.length,
    temperature,
    gradients: gradients.slice(0, 8),
  };
}
