// Font names, classes, sources, and what a font file says about itself.

const CLASSES = {
  mono: [/\bmono\b/i, /monospace|courier|consolas|menlo|monaco|inconsolata|\bcode\b|commit mono|operator mono|cascadia|\biosevka|hack\b|pitch\b|input mono|fragment mono|departure mono|geistmono|berkeley/i],
  handwritten: [/caveat|kalam|patrick hand|gochi|shadows into|indie flower|permanent marker|gaegu|nanum pen|reenie|homemade apple|covered by|architects daughter|virgil|excalifont|handwrit|\bscript\b|dancing script|pacifico|sacramento/i],
  serif: [/\bserif\b(?<!sans[- ]serif)(?<!sans serif)/i, /tiempos|georgia|times|garamond|playfair|lora\b|merriweather|fraunces|newsreader|source serif|instrument serif|dm serif|libre baskerville|baskerville|canela|\bgt super|\bgt sectra|\bgt alpina|editorial|ppeditorial|recoleta|cooper|copernicus|lyon\b|freight (text|display|big)|domaine|reckless|signifier|\bsaol|feature deck|feature text|\blaufey|crimson|cormorant|spectral|\bbitter\b|noe display|noe text|austin\b|heldane|ivypresto|ivyora|ogg\b|perfectly nineties|young serif|gelasio|literata|\bsouvenir|\bqueens\b|\brosarivo|\bcaslon|bodoni|didot|\bpalatino|new york|season|arizona (serif|flare|text)|roobert serif|\bexposure\b|gambarino|\bteodor\b|zodiak|stix|cardo\b|ibm plex serif|roboto slab|\bslab\b|quincy|tobias|martina|kepler|minion|charter\b|cambria|\bhoefler|sentient|erode\b|bespoke serif/i],
  display: [/\b(anton|bebas|druk|monument extended|clash display|dela gothic|bangers|lobster|righteous|unbounded|bungee|rubik mono|obviously|knockout|impact|league gothic|oswald|array|tanker|boska|khand|press start|vt323|silkscreen|pixelify|geist pixel|pp mori extended|humane|migra|nohemi|rader)\b/i],
  sans: [/\bsans\b|grotesk|grotesque|grotesq|gothic\b|neue\b/i, /inter\b|intervar|interdisplay|geist|helvetica|arial|roboto|sf pro|system-ui|\.sf|segoe|open sans|lato\b|montserrat|poppins|circular|söhne|sohne|soehne|suisse|aeonik|satoshi|general sans|manrope|figtree|outfit|urbanist|sora\b|lexend|jakarta|space grotesk|dm sans|work sans|public sans|hanken|be vietnam|red hat|ibm plex|nunito|raleway|rubik|karla|mulish|barlow|archivo|albert|onest|instrument|graphik|gilroy|proxima|avenir|futura|gotham|neue montreal|neue haas|\bnb international|\bgt (america|walsheim|planar|pressura|flexa|standard|cinetype|eesti|maru|ultra)|\babc (diatype|favorit|social|whyte|monument|oracle|repro|gravity)|diatype|favorit|whyte|\beuclid|\bsharp\b|apercu|basier|biennale|calibre|cerebri|cera\b|chillax|cabinet|gellix|\bginto|haffer|inktrap|matter\b|maison|messina|messer|moderat|mont\b|object|px grotesk|\bpolysans|poly sans|platform|\bplain\b|replica|roobert|saans|scto|tt (norms|hoves|commons|firs|interphases)|untitled|unica|uncut|universal|verdana|visby|tahoma|trebuchet|ubuntu|cantarell|noto sans|\bnoto\b|assistant|heebo|cairo|titillium|exo\b|quicksand|comfortaa|varela|overpass|oxygen|\bcabin|hind\b|mukta|dosis|kumbh|\bepilogue|\bsyne\b|\bdarker|\bgantari|\bgolos|\bwix\b|\bmdsans|\bmona\b|\bhubot|\bsofia\b|\bbrown\b|\bcentra|\bstabil|\bsupreme|\bswitzer|\bfoundry|\bbrandon|\bmuseo|\bmyriad|\bfrutiger|\bunivers\b|\bakkurat|\bakzident|\bfakt\b|\btheinhardt|\bneuzeit|\bitc avant|\bavantt|\bneurial|\bmabry|\bnotion ?inter|airbnb|figma ?sans|stripe|ramp|\bsatoshi|\bpp (mori|telegraf|fragment|pangram|radio)|\bbasel|\barizona sans|\binnovator|\bamplitude|\bsequel|\bpolar|\bspezia|\boskar|\btwk|\blausanne|\beverett|\bcontinental|\bnimbus sans|\bliberation sans|\bhaas\b/i],
};
const ORDER = ["mono", "handwritten", "serif", "display", "sans"];

/** From names people know; null for a name that says nothing. */
export function fontClass(name) {
  if (!name) return null;
  const spaced = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ");
  for (const kind of ORDER) if (CLASSES[kind].some((pattern) => pattern.test(spaced) || pattern.test(name))) return kind;
  return null;
}

const STYLE_WORDS = /[ _-]*\b(variable|var|vf|web|webfont|roman|upright|regular|book|medium|semi ?bold|demi ?bold|extra ?bold|bold|extra ?light|light|thin|black|heavy|italic|latin|subset|trial|unlicensed(?: trial)?|normal|wght|fallback|[1-9]00)\b(?=[ _-]|$)/gi;
/** "__Inter_d65c78", "Inter Variable" and "inter-var" are all Inter to a reader. */
export function cleanFamily(name) {
  if (!name) return null;
  let clean = name.replace(/["']/g, "").trim();
  if (/^(\.|system-ui|ui-sans-serif|-apple-system|BlinkMacSystemFont)/.test(clean)) return "System UI";
  clean = clean.replace(/^__(.+)_[0-9a-f]{6}$/i, "$1").replace(/^__(.+)_Fallback_[0-9a-f]{6}$/i, "$1").replace(/_/g, " ");
  const bare = clean.replace(/([a-z])(?=(?:Sans|Serif|Mono|Display|Text|Code|Pro|Inter|Grotesk|Neue|Variable|VF|Var|Web)(?![a-z]))/g, "$1 ").replace(STYLE_WORDS, "").replace(/\s+/g, " ").replace(/[- ]+$/, "").trim();
  clean = bare.length >= 2 ? bare : clean;
  if (/^[a-z]/.test(clean) && !/^(system-ui|sans-serif|serif|monospace|ui-)/.test(clean)) clean = clean.replace(/(^|[ -])([a-z])/g, (_, gap, letter) => `${gap === "-" ? " " : gap}${letter.toUpperCase()}`);
  return clean;
}
const MEANINGLESS = /^\W*$|do not|please|copyright|unnamed|untitled ?\d|^font|^[0-9a-f-]{8,}$|^\.?null|custom|^web ?font/i;
export const readableFamily = (platform, css) => cleanFamily(platform && !MEANINGLESS.test(platform) ? platform : css);

export function fontSource(url, pageHost) {
  if (url.startsWith("data:")) return "own";
  const host = new URL(url).hostname;
  if (/(^|\.)(gstatic|googleapis)\.com$/.test(host)) return "google";
  if (/(^|\.)typekit\.(net|com)$/.test(host)) return "adobe";
  if (/(^|\.)(framerusercontent|framer)\.com$/.test(host)) return "framer";
  const own = registrable(pageHost);
  if (registrable(host) === own) return "own";
  // stripecdn.com serves stripe.com; a brand of three letters proves nothing.
  const brand = own.split(".")[0];
  return brand.length >= 4 && host.includes(brand) ? "own" : "other";
}
const registrable = (host) => {
  const parts = host.split(".");
  const two = /^(co|com|org|net|gov|ac)$/.test(parts.at(-2) ?? "") && parts.at(-1).length === 2;
  return parts.slice(two ? -3 : -2).join(".");
};

/** Whether the file has a variation table; null when the format is unknown. */
export function isVariableFont(buffer) {
  if (buffer.length < 48) return null;
  const magic = buffer.toString("latin1", 0, 4);
  if (magic === "wOF2") {
    const tables = buffer.readUInt16BE(12);
    let at = 48;
    const base128 = () => {
      let value = 0;
      for (let i = 0; i < 5 && at < buffer.length; i++) {
        const byte = buffer[at++];
        value = (value << 7) | (byte & 0x7f);
        if (!(byte & 0x80)) break;
      }
      return value;
    };
    for (let i = 0; i < tables && at < buffer.length; i++) {
      const flags = buffer[at++];
      const known = flags & 0x3f;
      let tag = known;
      if (known === 0x3f) {
        tag = buffer.toString("latin1", at, at + 4);
        at += 4;
      }
      if (tag === 47 || tag === "fvar") return true;
      base128();
      const version = flags >> 6;
      // glyf (10) and loca (11) carry a transformed length unless their version is 3; every other table only when it is not 0.
      const transformed = tag === 10 || tag === 11 ? version !== 3 : version !== 0;
      if (transformed) base128();
    }
    return false;
  }
  const woff = magic === "wOFF";
  if (!woff && magic !== "OTTO" && magic !== "true" && buffer.readUInt32BE(0) !== 0x00010000) return null;
  const count = buffer.readUInt16BE(woff ? 12 : 4);
  for (let i = 0, at = woff ? 44 : 12; i < count && at + 4 <= buffer.length; i++, at += woff ? 20 : 16) {
    if (buffer.toString("latin1", at, at + 4) === "fvar") return true;
  }
  return false;
}

const ICONS = /icon|awesome|material symbols|glyph|swiper|slick|katex/i;
const weightOf = (value) => Number(value === "normal" ? 400 : value === "bold" ? 700 : value);

/** How many families and weights the page loads. A variable face counts only the weights the page uses. */
export function loadedFonts(faces, usedWeights) {
  const real = faces.filter((face) => !ICONS.test(face.family) && !/fallback/i.test(face.family));
  const weights = new Set();
  for (const face of real) {
    const range = face.weight.split(" ").map(weightOf);
    if (range.length === 2 && range[1] > range[0]) for (const w of usedWeights) w >= range[0] && w <= range[1] && weights.add(w);
    else if (range[0]) weights.add(range[0]);
  }
  const names = [...new Set(real.map((face) => cleanFamily(face.family)))];
  return { names, families: names.length, weights: weights.size, ranged: real.some((face) => face.weight.includes(" ")) };
}
