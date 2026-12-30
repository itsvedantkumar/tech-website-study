"""Turns the captured facts and the judged labels into data/tables.md and data/labels.csv.

    python3 study/analyse.py --data <dir> [--out <dir>] [--limit N]

A fact that is null was not measurable: the site is left out of that row, and every cell states its own n.
"""
import argparse
import csv
import json
import re
import sys
from collections import Counter
from hashlib import sha1
from pathlib import Path
from statistics import median, quantiles

MIN_GROUP = 25

# What each script fact is called in facts/<domain>.json. Kinds:
#   one   one word             yes   true or false
#   many  a list of words      some  a number, counted as "more than none"
AREAS = {
    "Page": [
        ("Theme", "page.theme", "one"),
        ("Built with", "page.builders", "many"),
        ("Cookie banner over the first screen", "page.cookie_banner", "yes"),
    ],
    "Type": [
        ("h1 alignment", "type.h1.align", "one"),
        ("h1 font class", "fonts.roles.h1.class", "one"),
        ("Body font class", "fonts.roles.body.class", "one"),
        ("Label font class", "fonts.roles.label.class", "one"),
        ("Variable font", "fonts.variable", "yes"),
    ],
    "Navbar": [
        ("Position", "nav.position", "one"),
        ("Floating", "nav.floating", "yes"),
        ("Background", "nav.background", "one"),
        ("Border", "nav.border", "yes"),
        ("Shadow", "nav.shadow", "yes"),
        ("Link alignment", "nav.link_align", "one"),
        ("Has menus", "nav.menus", "some"),
        ("Announcement bar", "nav.announcement", "yes"),
        ("After scrolling", "nav.on_scroll", "one"),
    ],
    "Buttons": [
        ("Kind", "button.kind", "one"),
        ("Border", "button.border", "yes"),
        ("Shadow", "button.shadow", "yes"),
        ("Gradient", "button.gradient", "yes"),
        ("Pill", "button.pill", "yes"),
        ("Icon or arrow", "button.icon", "yes"),
        ("Changes on hover", "button.hover_changes", "many"),
    ],
    "Cards and fields": [
        ("Card border", "card.border", "yes"),
        ("Card shadow", "card.shadow", "yes"),
        ("Field border", "field.border", "yes"),
    ],
    "First screen": [
        ("Image", "hero.images", "some"),
        ("Video", "hero.videos", "some"),
        ("Canvas", "hero.canvases", "some"),
        ("Large drawing (SVG)", "hero.svgs", "some"),
    ],
    "Sections": [("Section", "sections", "many")],
    "Footer": [("Large wordmark", "footer.wordmark", "yes")],
}
MOTION = [
    ("Moves at load", "motion.load.count", "some"),
    ("Moves after scrolling", "motion.scroll.count", "some"),
    ("Endless animation at load", "motion.load.infinite", "some"),
    ("Reveals on scroll", "motion.reveals.count", "some"),
    ("Sticky scroll section", "motion.sticky_sections", "some"),
    ("Marquee", "motion.marquees", "some"),
    ("Number counter", "motion.counters", "yes"),
    ("Moving background", "motion.background", "one"),
    ("Kind at load", "motion.load.kinds", "many"),
    ("Kind after scrolling", "motion.scroll.kinds", "many"),
    ("Animated property at load", "motion.load.properties", "many"),
    ("Easing at load", "motion.load.easings", "many"),
    ("Easing of transitions", "motion.transition_easing", "one"),
    ("Library", "motion.libraries", "many"),
]
REDUCED = [
    ("CSS has a reduced-motion rule", "motion.reduced_rule", "yes"),
    ("Really moves less when asked", "motion.reduced_fewer", "yes"),
]
NUMBERS = [
    ("h1 size (px)", "type.h1.size"),
    ("h1 weight", "type.h1.weight"),
    ("h1 letter spacing (em)", ("type.h1.letter_spacing", "type.h1.size")),
    ("h1 line height (ratio)", "type.h1.line_height"),
    ("h2 size (px)", "type.h2.size"),
    ("Body size (px)", "type.body.size"),
    ("Body line height (ratio)", "type.body.line_height"),
    ("h1 to body ratio at 1440 px", "fonts.ratio_1440"),
    ("h1 to body ratio at 390 px", "fonts.ratio_390"),
    ("Navbar height (px)", "nav.height"),
    ("Navbar links", "nav.links"),
    ("Navbar buttons", "nav.buttons"),
    ("Button radius (px)", "button.radius"),
    ("Button height (px)", "button.height"),
    ("Button side padding (px)", "button.padding_x"),
    ("Button hover time (ms)", "button.transition_ms"),
    ("Card radius (px)", "card.radius"),
    ("Card padding (px)", "card.padding"),
    ("Card columns", "card.columns"),
    ("Field height (px)", "field.height"),
    ("Field radius (px)", "field.radius"),
    ("Content width (px)", "layout.content_width"),
    ("Section padding (px)", "layout.section_padding"),
    ("Page height (px)", "page.height"),
    ("Footer columns", "footer.columns"),
    ("Footer links", "footer.links"),
    ("Transition time (ms)", "motion.transition_ms"),
]
MOTION_NUMBERS = [
    ("Animations at load", "motion.load.count"),
    ("Animation time at load (ms, each site's median)", "motion.load.durations"),
    ("Animation time after scrolling (ms, each site's median)", "motion.scroll.durations"),
    ("Transition time (ms)", "motion.transition_ms"),
    ("Reveals on the page", "motion.reveals.count"),
    ("Reveal distance (px)", "motion.reveals.distance"),
    ("Reveal time (ms)", "motion.reveals.ms"),
]
FONT_NUMBERS = [
    ("Font families loaded", "fonts.families"),
    ("Font weights loaded", "fonts.weights"),
    ("Font files, total (KB)", "fonts.bytes"),
]
H1_FONT, BODY_FONT = "type.h1.family", "type.body.family"
FONT_SOURCES = "fonts.sources"
MAIN_BUTTON, SECOND_BUTTON = "button", "button2"
COLOURS = [("Ground", "palette.ground"), ("Surface", "palette.surfaces"), ("Text", "palette.text"),
           ("Quiet text", "palette.quiet_text"), ("Border", "palette.border"), ("Accent", "palette.accent"),
           ("Further accents", "palette.accents")]
GROUND, GROUND_TONE, ACCENT = "palette.ground", "palette.temperature", "palette.accent"
HUES, GRADIENTS = "palette.hues", "palette.gradients"

JUDGED = [
    ("Mode", "mode"), ("Hero visual", "hero_visual"), ("Hero layout", "hero_layout"), ("Style", "style"),
    ("Audience", "audience"), ("Segment", "segment"), ("Navbar style", "nav_style"),
    ("Motion character", "motion_character"),
]
# Not the style: one style has no well-made site, so a site's style can give away its quality mark.
LABELS = ["domain", "group", "segment", "audience", "mode", "hero_visual", "hero_layout", "nav_style",
          "motion_character"]
# Upper end of each accent hue family in OKLCH degrees; past the last one it is pink again.
HUE_ENDS = [(10, "pink"), (40, "red"), (75, "orange"), (115, "yellow"), (165, "green"), (215, "teal"), (275, "blue"),
            (315, "violet"), (360, "pink")]


class StudyError(Exception):
    """The data cannot be used; the message says which file or site and why."""


# --- reading -----------------------------------------------------------------------------------------------------

def read_sites(data, limit):
    path = data / "sites.csv"
    if not path.is_file():
        raise StudyError(f"{path} is missing: run build-list.mjs first")
    with open(path, newline="", encoding="utf-8") as file:
        rows = list(csv.DictReader(file))
    for row in rows:
        if row.get("group") not in ("success", "design", "both", "reference"):
            raise StudyError(f"{path}: {row.get('domain')} has group {row.get('group')!r}")
    return [row for row in rows if row["group"] != "reference"][:limit]


def read_judged(data):
    """Labels by domain. A later line for the same site replaces only the answers it gives."""
    path, judged = data / "judged.jsonl", {}
    if not path.is_file():
        return judged
    with open(path, encoding="utf-8") as file:
        for number, line in enumerate(file, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                domain = row["domain"]
            except (ValueError, KeyError, TypeError) as error:
                raise StudyError(f"{path}:{number}: not a judged site ({error})") from None
            craft = row.get("craft")
            if craft is not None and not (is_number(craft) and 0 <= craft <= 4):
                raise StudyError(f"{path}:{number}: {domain} has craft {craft!r}, expected 0 to 4")
            judged.setdefault(domain, {}).update(row)
    return judged


def read_study(data, limit):
    """Captured sites, and how many listed ones have no facts."""
    judged, sites, missing = read_judged(data), [], 0
    for row in read_sites(data, limit):
        path = data / "facts" / f"{row['domain']}.json"
        if not path.is_file():
            missing += 1
            continue
        try:
            facts = json.loads(path.read_text(encoding="utf-8"))
        except ValueError as error:
            raise StudyError(f"{path}: not valid JSON ({error})") from None
        labels = judged.get(row["domain"], {})
        if (labels.get("bool") or {}).get("covered"):
            facts = {}  # a pop-up lay over the page, so the script measured the pop-up
        sites.append({"domain": row["domain"], "group": row["group"], "facts": facts, "judged": labels,
                      "segment": row["segment"] or labels.get("segment")})
    return sites, missing


# --- one site's value ----------------------------------------------------------------------------------------------

seen_keys, asked_keys = set(), set()


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def fact(site, path):
    """The value at a dotted path, or None when it or a parent is null. Remembers which keys never exist."""
    asked_keys.add(path)
    value = site["facts"]
    for key in path.split("."):
        if value is None:
            return None
        if not isinstance(value, dict):
            raise StudyError(f"{site['domain']}: {path} has no {key!r}, its parent is {value!r}")
        if key not in value:
            return None
        value = value[key]
    seen_keys.add(path)
    return value


def checked(site, path, right, expected):
    value = fact(site, path)
    if value is not None and not right(value):
        raise StudyError(f"{site['domain']}: {path} is {value!r}, expected {expected}")
    return value


def number(site, path):
    """A number; for a list its median; for a pair of paths the first divided by the second."""
    if isinstance(path, tuple):
        top, bottom = (number(site, part) for part in path)
        return None if top is None or not bottom else top / bottom
    value = checked(site, path, lambda v: is_number(v) or (isinstance(v, list) and all(map(is_number, v))), "a number")
    if isinstance(value, list):
        return median(value) if value else None
    return value / 1024 if path == "fonts.bytes" and value is not None else value


def words(path, kind):
    """A function from a site to the set of answers it gives, or None when nothing was measured."""
    def one(site):
        value = checked(site, path, lambda v: isinstance(v, str), "a word")
        return None if value is None else {value}

    def many(site):
        value = checked(site, path, lambda v: isinstance(v, list) and all(isinstance(x, str) for x in v),
                        "a list of words")
        return None if value is None else set(value)

    def yes(site):
        value = checked(site, path, lambda v: isinstance(v, bool), "true or false")
        return None if value is None else ({"yes"} if value else set())

    def some(site):
        value = checked(site, path, is_number, "a number")
        return None if value is None else ({"yes"} if value > 0 else set())

    return {"one": one, "many": many, "yes": yes, "some": some}[kind]


def attributes(specs):
    return [(label, words(path, kind)) for label, path, kind in specs]


def judged_word(key):
    def read(site):
        value = site["segment"] if key == "segment" else site["judged"].get(key)
        return {value} if value else None
    return read


def judged_yes(key):
    def read(site):
        value = (site["judged"].get("bool") or {}).get(key)
        return None if value is None else ({"yes"} if value else set())
    return read


def nav_kind(site):
    position, floating, background = (fact(site, f"nav.{key}") for key in ("position", "floating", "background"))
    if None in (position, floating, background):
        return None
    return {f"{position}, {'floating' if floating else 'full width'}, {background}"}


def second_button(site):
    if fact(site, MAIN_BUTTON) is None:
        return None
    return {"yes"} if fact(site, SECOND_BUTTON) else set()


def font(site, path):
    """The font's name without the build tool's hash and without "Variable" or "Fallback"."""
    name = checked(site, path, lambda v: isinstance(v, str), "a font name")
    if name is None:
        return None
    name = name.strip().strip("\"'")
    hashed = re.fullmatch(r"__(.+)_[0-9a-f]{6}", name)
    if hashed:
        name = hashed[1].replace("_", " ")
    name = re.sub(r"[ _-]*(fallback|variable|vf|var)$", "", name, flags=re.I)
    return name.replace("|", "/") or None


def colour(site, path):
    value = checked(site, path, lambda v: isinstance(v, dict) and isinstance(v.get("hex"), str) and all(
        is_number(v.get(k)) for k in "lc"), "a colour with hex, l and c")
    return value


def accent_hue(site):
    value = colour(site, ACCENT)
    if value is None:
        return None
    if value["c"] < 0.04 or value.get("h") is None:
        return {"black, white or grey"}
    return {next(name for end, name in HUE_ENDS if value["h"] % 360 < end)}


def ground_kind(site):
    value = colour(site, GROUND)
    if value is None:
        return None
    if value["l"] < 0.45:
        return {"dark"}
    # The hue of a pale ground is null in the facts, so its tint comes from the tone word.
    tone = checked(site, GROUND_TONE, lambda v: v in ("warm", "cool", "neutral"), "warm, cool or neutral")
    return None if tone is None else {"white or light grey" if tone == "neutral" else f"tinted {tone}"}


def hue_count(site):
    value = number(site, HUES)
    return None if value is None else {"4 or more" if value >= 4 else str(int(value))}


def has_gradient(site):
    value = checked(site, GRADIENTS, lambda v: isinstance(v, list), "a list")
    return None if value is None else ({"yes"} if value else set())


PALETTE = [("Accent hue", accent_hue), ("Ground", ground_kind), ("Distinct hues", hue_count),
           ("Gradient used", has_gradient)]


# --- tables ----------------------------------------------------------------------------------------------------------

def tidy(value):
    text = f"{value:.3f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def table(header, rows):
    if not rows:
        return "Nothing to compare: not measured, or no group is large enough.\n"
    lines = [header, ["---"] * len(header), *rows]
    return "".join("|" + "|".join(cells) + "|\n" if cells[0] == "---" else
                   "| " + " | ".join(str(cell).replace("|", "/") for cell in cells) + " |\n" for cells in lines)


def split(sites, read):
    """{answer: sites}, most sites first."""
    groups = {}
    for site in sites:
        for value in read(site) or ():
            groups.setdefault(value, []).append(site)
    return dict(sorted(groups.items(), key=lambda item: (-len(item[1]), item[0])))


def large(groups):
    """The groups big enough to compare, and a line that names the others."""
    kept = {name: sites for name, sites in groups.items() if len(sites) >= MIN_GROUP}
    small = [f"{name} ({len(sites)})" for name, sites in groups.items() if len(sites) < MIN_GROUP]
    note = f"\nToo few sites (under {MIN_GROUP}): {', '.join(small)}\n" if small else ""
    return kept, note


def share(count, total):
    return f"{100 * count / total:.1f}% ({count} of {total})" if total >= MIN_GROUP else f"too few ({count} of {total})"


def shares(attrs, groups, difference=False, limit=12):
    """One row per answer, one column per group; the difference is the second group minus the first."""
    rows = []
    for label, read in attrs:
        counts, totals = {}, {}
        for name, sites in groups.items():
            answers = [answer for answer in map(read, sites) if answer is not None]
            totals[name] = len(answers)
            counts[name] = Counter(value for answer in answers for value in answer)
        every = sum(counts.values(), Counter())
        if not any(totals.values()):
            continue
        for value, _ in sorted(every.items(), key=lambda item: (-item[1], item[0]))[:limit] or [("yes", 0)]:
            cells = [share(counts[name][value], totals[name]) for name in groups]
            if difference:
                first, second = groups
                enough = min(totals.values()) >= MIN_GROUP
                cells.append(f"{100 * (counts[second][value] / totals[second] - counts[first][value] / totals[first]):+.1f}"
                             if enough else "too few")
            rows.append([label, value, *cells])
    return table(["Attribute", "Value", *groups, *(["Difference (points)"] if difference else [])], rows)


def numbers(measures, groups):
    rows = []
    for label, path in measures:
        cells = []
        for sites in groups.values():
            values = [value for value in (number(site, path) for site in sites) if value is not None]
            if len(values) < MIN_GROUP:
                cells.append(f"too few, n={len(values)}")
                continue
            low, middle, high = quantiles(values, n=4, method="inclusive")
            cells.append(f"{tidy(middle)} ({tidy(low)} to {tidy(high)}), n={len(values)}")
        rows.append([label, *cells])
    return table(["Measure", *groups], rows)


def counts_by(first, groups, read):
    """Counts of each answer (columns) in each group (rows)."""
    answers = list(split([site for sites in groups.values() for site in sites], read))
    rows = []
    for name, sites in groups.items():
        found = Counter(value for site in sites for value in read(site) or ())
        n = sum(read(site) is not None for site in sites)
        rows.append([name, str(n) if n >= MIN_GROUP else f"{n} (too few)", *(found[answer] for answer in answers)])
    return table([first, "n", *answers], rows)


def shares_by(first, groups, read):
    """Share of each answer (columns) in each group (rows)."""
    answers = list(split([site for sites in groups.values() for site in sites], read))
    rows = []
    for name, sites in groups.items():
        measured = [answer for answer in map(read, sites) if answer is not None]
        enough = len(measured) >= MIN_GROUP
        rows.append([name, len(measured) if enough else f"{len(measured)} (too few)",
                     *(f"{100 * sum(a in answer for answer in measured) / len(measured):.1f}%" if enough else "too few"
                       for a in answers)])
    return table([first, "n", *answers], rows)


def ranking(groups, paths, limit):
    """The most used fonts, or font pairs, of each group. Spellings that differ only in spaces or case are one font."""
    columns, spellings = [], {}
    for sites in groups.values():
        found, n = Counter(), 0
        for site in sites:
            names = [font(site, path) for path in paths]
            if None in names:
                continue
            key = tuple(re.sub(r"[\W_]+", "", name).lower() or name for name in names)
            for part, name in zip(key, names):
                spellings.setdefault(part, Counter())[name] += 1
            found[key] += 1
            n += 1
        columns.append((sorted(found.items(), key=lambda item: (-item[1], item[0]))[:limit], n))

    def cell(top, n, rank):
        if rank >= len(top):
            return ""
        key, count = top[rank]
        return f"{' + '.join(spellings[part].most_common(1)[0][0] for part in key)}, {share(count, n)}"

    longest = max((len(top) for top, _ in columns), default=0)
    return table(["Rank", *groups], [[rank + 1, *(cell(top, n, rank) for top, n in columns)] for rank in range(longest)])


def section_order(sites):
    places, follows, n = {}, Counter(), 0
    for site in sites:
        names = list(dict.fromkeys(fact(site, "sections") or ()))
        if len(names) < 2:
            continue
        n += 1
        for index, name in enumerate(names):
            places.setdefault(name, []).append(100 * index / (len(names) - 1))
        follows.update(zip(names, names[1:]))
    rows = sorted(((median(found), name, len(found)) for name, found in places.items()))
    order = table(["Section", "n", "Median place (0 first, 100 last)"],
                  [[name, count if count >= MIN_GROUP else f"{count} (too few)", tidy(place)] for place, name, count in rows])
    pairs = table(["Section", "Directly followed by", "Share of sites"],
                  [[a, b, share(count, n)] for (a, b), count in sorted(follows.items(), key=lambda i: (-i[1], i[0]))[:20]])
    return order, pairs, n


def example_palettes(segments):
    def shown(value):
        if isinstance(value, dict):
            value = [value]
        return " ".join(item["hex"] for item in (value or [])[:3])

    rows = []
    for segment, sites in segments.items():
        # Well-made sites only: filling up a short segment would name sites that are not.
        known = [site for site in sites if (site["judged"].get("craft") or 0) >= 3
                 and colour(site, GROUND) and colour(site, ACCENT)]
        # Equal craft is ordered by a hash of the address, as on the sheets, so no first letter is favoured.
        for site in sorted(known, key=lambda s: (-s["judged"]["craft"], sha1(s["domain"].encode()).hexdigest()))[:5]:
            rows.append([segment, site["domain"], *(shown(fact(site, path)) for _, path in COLOURS)])
    return table(["Segment", "Site", *(label for label, _ in COLOURS)], rows)


# --- the report --------------------------------------------------------------------------------------------------------

def report(sites, missing, limit):
    group = {"Success": [s for s in sites if s["group"] in ("success", "both")],
             "Design": [s for s in sites if s["group"] in ("design", "both")]}
    scored = [s for s in sites if s["judged"].get("craft") is not None]
    craft = {"Craft under 2": [s for s in scored if s["judged"]["craft"] < 2],
             "Craft 3 and up": [s for s in scored if s["judged"]["craft"] >= 3]}
    segments, audiences, styles = (split(sites, judged_word(key)) for key in ("segment", "audience", "style"))
    big_styles, few_styles = large(styles)
    big_segments, few_segments = large(segments)
    big_audiences, few_audiences = large(audiences)
    judged = sum(bool(site["judged"]) for site in sites)
    yes_no = sorted({key for site in sites for key in site["judged"].get("bool") or {}})

    out = []

    def add(heading, body, note=""):
        out.append(f"## {heading}\n\n{body}{note}")

    out.append("# Study tables\n\nWritten by `study/analyse.py`; do not edit by hand.\n\n"
               f"{len(sites)} captured sites, {judged} of them judged; {missing} listed sites could not be captured and are left out."
               + (f" Trial run: only the first {limit} listed sites." if limit else "") + "\n\n"
               f"Success has {len(group['Success'])} sites and Design {len(group['Design'])}; a site picked by both counts in each. "
               f"Craft under 2 has {len(craft['Craft under 2'])} sites and craft 3 and up {len(craft['Craft 3 and up'])}. "
               "Each cell counts only the sites where the fact could be measured. Differences are in percentage points: "
               "design minus success, high craft minus low craft. Medians are followed by the lower and upper quartile. "
               f"Groups under {MIN_GROUP} sites are marked \"too few\".\n")

    out.append("# Who uses which style\n")
    add("Segment by style", counts_by("Segment", segments, judged_word("style")))
    add("Audience by style", counts_by("Audience", audiences, judged_word("style")))
    add("Theme by segment", shares_by("Segment", segments, words("page.theme", "one")))

    areas = {area: attributes(specs) for area, specs in AREAS.items()}
    areas["Navbar"].insert(0, ("Kind", nav_kind))
    areas["Buttons"].insert(0, ("Second button", second_button))
    areas["Motion"] = attributes(MOTION)
    areas["Reduced motion"] = attributes(REDUCED)
    areas["Palette"] = PALETTE
    areas["Judged by eye"] = [(label, judged_word(key)) for label, key in JUDGED] + [
        (key.replace("_", " ").capitalize(), judged_yes(key)) for key in yes_no]
    for title, by, columns in (("Success and design", "group", group), ("Low and high craft", "craft", craft)):
        out.append(f"# {title}\n")
        for area, attrs in areas.items():
            add(f"{area}, by {by}", shares(attrs, columns, difference=True, limit=17))
        add(f"Measurements, by {by}", numbers(NUMBERS, columns))
        add(f"Motion measurements, by {by}", numbers(MOTION_NUMBERS, columns))

    out.append("# Styles\n")
    add("Navbar, by style", shares(areas["Navbar"], big_styles), few_styles)
    add("Buttons, by style", shares(areas["Buttons"], big_styles), few_styles)
    add("Sections, by style", shares(areas["Sections"], big_styles, limit=17), few_styles)
    add("Motion, by style", shares(areas["Motion"], big_styles), few_styles)
    add("Reduced motion, by style", shares(areas["Reduced motion"], big_styles), few_styles)
    add("Judged by eye, by style", shares([a for a in areas["Judged by eye"] if a[0] != "Style"], big_styles), few_styles)
    add("Measurements, by style", numbers(NUMBERS, big_styles), few_styles)
    add("Motion measurements, by style", numbers(MOTION_NUMBERS, big_styles), few_styles)

    out.append("# Page order\n")
    order, pairs, n = section_order(sites)
    add("Section order", order, f"\nn = {n} sites with at least two sections found.\n")
    add("What follows what", pairs)

    out.append("# Fonts\n")
    pair = [H1_FONT, BODY_FONT]
    add("Top h1 fonts, by group", ranking(group, [H1_FONT], 20))
    add("Top body fonts, by group", ranking(group, [BODY_FONT], 20))
    add("Heading and body pairs, by group", ranking(group, pair, 20))
    add("Heading and body pairs, by craft", ranking(craft, pair, 20))
    add("Heading and body pairs, by style", ranking(big_styles, pair, 5), few_styles)
    for name, path in (("h1", "fonts.roles.h1.class"), ("Body", "fonts.roles.body.class")):
        add(f"{name} font class, by style", shares_by("Style", styles, words(path, "one")))
        add(f"{name} font class, by segment", shares_by("Segment", segments, words(path, "one")))
    add("Families per page and file size, by group", numbers(FONT_NUMBERS, group))
    add("Where font files come from, by group", shares([("Source", words(FONT_SOURCES, "many"))], group, difference=True))

    out.append("# Palettes\n")
    add("Palette, by segment", shares(PALETTE, big_segments), few_segments)
    add("Palette, by audience", shares(PALETTE, big_audiences), few_audiences)
    add("Palette, by style", shares(PALETTE, big_styles), few_styles)
    add("Example palettes, by segment", example_palettes(segments),
        "\nUp to five well-made sites of each segment; at most three surfaces and further accents.\n")
    return "\n".join(out)


def write_labels(path, sites):
    with open(path, "w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(LABELS)
        for site in sites:
            own = {key: site[key] for key in ("domain", "group", "segment")}
            writer.writerow([own.get(key) or site["judged"].get(key) or "" for key in LABELS])


def main():
    parser = argparse.ArgumentParser(description="Write tables.md and labels.csv from the study data.")
    parser.add_argument("--data", type=Path, required=True, help="folder with sites.csv, facts/ and judged.jsonl")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "data", help="default: study/data")
    parser.add_argument("--limit", type=int, help="only the first N listed sites")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be 1 or more")
    try:
        sites, missing = read_study(args.data, args.limit)
        if not sites:
            raise StudyError(f"{args.data / 'facts'} has no facts for the listed sites: run capture.mjs first")
        text = report(sites, missing, args.limit)
        args.out.mkdir(parents=True, exist_ok=True)
        (args.out / "tables.md").write_text(text, encoding="utf-8")
        write_labels(args.out / "labels.csv", sites)
    except (StudyError, OSError) as error:
        print(f"analyse.py: {error}", file=sys.stderr)
        return 1
    for path in sorted(asked_keys - seen_keys):
        print(f"analyse.py: no site has a value at {path}: never measured, or the key is spelled differently",
              file=sys.stderr)
    print(f"{len(sites)} sites, {missing} without facts: {args.out / 'tables.md'}, {args.out / 'labels.csv'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
