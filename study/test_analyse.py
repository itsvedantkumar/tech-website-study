"""Runs analyse.py on made-up sites whose numbers are known, and reads its tables back."""
import copy
import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import analyse

SCRIPT = Path(__file__).with_name("analyse.py")

ANIMATIONS = {"count": 2, "infinite": 0, "kinds": ["css-animation"], "durations": [200, 400], "easings": ["ease"],
              "properties": ["opacity"]}
FACTS = {
    "page": {"height": 5000, "builders": ["next"], "theme": "light", "cookie_banner": False},
    "type": {
        "h1": {"family": "Inter", "size": 60, "weight": 600, "line_height": 1, "letter_spacing": -1.2, "align": "left"},
        "h2": {"family": "Inter", "size": 40, "weight": 600, "line_height": 1.1, "letter_spacing": 0, "align": "left"},
        "body": {"family": "Inter", "size": 16, "line_height": 1.5},
    },
    "fonts": {
        "roles": {role: {"family": "Inter", "class": "sans"} for role in ("h1", "h2", "body", "nav", "button", "label")},
        "families": 2, "weights": 4, "sources": ["own"], "variable": True, "bytes": 90000,
        "ratio_1440": 4, "ratio_390": 2.5,
    },
    "palette": {
        "ground": {"hex": "#ffffff", "share": 0.8, "l": 1, "c": 0, "h": None},
        "text": {"hex": "#111111", "share": 0.9, "l": 0.18, "c": 0, "h": None},
        "accent": {"hex": "#2563eb", "share": 0.02, "l": 0.546, "c": 0.245, "h": 262.9},
        "surfaces": [], "accents": [], "hues": 1, "temperature": "neutral", "gradients": [],
    },
    "nav": {"height": 64, "position": "static", "floating": False, "background": "solid", "border": False,
            "shadow": False, "links": 5, "link_align": "left", "menus": 0, "buttons": 2, "announcement": False,
            "on_scroll": None},
    "button": {"kind": "filled", "border": False, "gradient": False, "pill": False, "radius": 8, "height": 40,
               "padding_x": 16, "shadow": False, "icon": True, "hover_changes": ["background-color"],
               "transition_ms": 150},
    "button2": None,
    "card": {"radius": 12, "border": True, "shadow": False, "padding": 24, "columns": 3},
    "field": None,
    "hero": {"images": 1, "videos": 0, "canvases": 0, "svgs": 2},
    "sections": ["logo-strip", "feature-grid", "closing-cta"],
    "footer": {"columns": 4, "links": 20, "wordmark": False},
    "layout": {"content_width": 1200, "section_padding": 96},
    "motion": {
        "load": ANIMATIONS, "scroll": ANIMATIONS, "transition_ms": 200, "transition_easing": "ease",
        "reveals": {"count": 3, "distance": 20, "ms": 500}, "sticky_sections": 0, "marquees": 1, "counters": None,
        "background": "none", "libraries": ["gsap"], "reduced_rule": True, "reduced_fewer": True,
    },
}


def study():
    """26 success, 4 both, 30 design, one reference and three failures: success has 30 sites, design 34."""
    rows, facts, judged = [], {}, []

    def add(domain, group, style, craft, change=None, segment="ai"):
        rows.append({"domain": domain, "url": f"https://{domain}/", "name": domain, "source": "secret-source",
                     "group": group, "segment": segment, "tags": ""})
        fact = copy.deepcopy(FACTS)
        fact["domain"] = domain
        if change:
            change(fact)
        facts[domain] = fact
        judged.append({"domain": domain, "segment": "fintech", "audience": "developers", "mode": "light",
                       "hero_visual": "type-only", "hero_layout": "split", "style": style, "second_style": "none",
                       "nav_style": "bar", "motion_character": "calm", "bool": {"gradient": group == "design"}, "craft": craft})

    for i in range(26):
        def change(f, i=i):
            f["type"]["h1"]["size"] = 40 + i
            f["nav"]["position"] = "sticky" if i < 8 else "static"
        add(f"s{i}.com", "success", "corporate-enterprise", 1, change, segment="" if i == 0 else "ai")
    for i in range(4):
        def change(f):
            f["type"]["h1"]["size"] = 80
            f["nav"]["position"] = "sticky"
        add(f"b{i}.com", "both", "bento", 2, change)
    for i in range(30):
        def change(f, i=i):
            f["nav"]["position"] = "sticky" if i < 20 else "static"
            if i >= 28:
                f["nav"] = None
            if i < 10:
                f["type"]["h1"]["family"] = f["fonts"]["roles"]["h1"]["family"] = "__Tiempos_Headline_a1b2c3"
                f["fonts"]["roles"]["h1"]["class"] = "serif"
                f["palette"]["accent"] = {"hex": "#f97316", "share": 0.02, "l": 0.705, "c": 0.213, "h": 47.6}
                f["palette"]["ground"] = {"hex": "#fdf6ec", "share": 0.8, "l": 0.976, "c": 0.015, "h": None}
                f["palette"]["temperature"] = "warm"
                f["palette"]["gradients"] = [{"colors": ["#f97316", "#ffffff"], "where": "hero"}]
        add(f"d{i}.com", "design", "editorial-serif", 4, change)

    def reference(f):
        f["type"]["h1"]["family"] = "OnlyReference"
        f["nav"]["position"] = "fixed"
    add("ref.com", "reference", "glass", 4, reference)
    for i in range(3):
        add(f"f{i}.com", "success", "calm-2d", 1)
        del facts[f"f{i}.com"]
        judged.pop()
    return rows, facts, judged


def write(data, rows, facts, judged):
    (data / "facts").mkdir(parents=True)
    with open(data / "sites.csv", "w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    for domain, fact in facts.items():
        (data / "facts" / f"{domain}.json").write_text(json.dumps(fact))
    if judged is not None:
        (data / "judged.jsonl").write_text("".join(json.dumps(row) + "\n" for row in judged))
    (data / "capture-failures.csv").write_text("domain,reason\nf0.com,timeout\nf1.com,challenge\nf2.com,status 500\n")


def run(data, *extra):
    return subprocess.run([sys.executable, SCRIPT, "--data", data, "--out", Path(data) / "out", *extra],
                          capture_output=True, text=True)


def tables(text):
    """{heading: [row, ...]}, each row a dict by column name."""
    result, heading, header = {}, None, None
    for line in text.splitlines():
        if line.startswith("#"):
            heading, header = line.lstrip("# "), None
        elif line.startswith("|") and not line.startswith("|---"):
            cells = [cell.strip() for cell in line.strip("|").split(" | ")]
            if header is None:
                header = cells
                result[heading] = []
            else:
                result[heading].append(dict(zip(header, cells, strict=True)))
        elif not line.startswith("|"):
            header = None
    return result


class Analyse(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.data = Path(cls.folder.name) / "full"
        write(cls.data, *study())
        cls.result = run(cls.data)
        assert cls.result.returncode == 0, cls.result.stderr
        cls.text = (cls.data / "out" / "tables.md").read_text()
        cls.tables = tables(cls.text)

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def row(self, heading, **match):
        found = [r for r in self.tables[heading] if all(r[k] == v for k, v in match.items())]
        self.assertEqual(len(found), 1, f"{match} in {heading}: {self.tables[heading]}")
        return found[0]

    def test_share_leaves_out_unmeasured_sites_and_counts_both_twice(self):
        row = self.row("Navbar, by group", Attribute="Position", Value="sticky")
        self.assertEqual(row["Success"], "40.0% (12 of 30)")
        self.assertEqual(row["Design"], "75.0% (24 of 32)")
        self.assertEqual(row["Difference (points)"], "+35.0")

    def test_median_and_quartiles(self):
        row = self.row("Measurements, by group", Measure="h1 size (px)")
        self.assertEqual(row["Success"], "54.5 (47.25 to 61.75), n=30")
        row = self.row("Measurements, by group", Measure="h1 letter spacing (em)")
        self.assertEqual(row["Design"], "-0.02 (-0.02 to -0.02), n=34")

    def test_absent_is_counted_and_unmeasured_is_not(self):
        rows = [r["Value"] for r in self.tables["Motion, by group"] if r["Attribute"] == "Kind at load"]
        self.assertEqual(rows, ["css-animation"])
        row = self.row("Buttons, by group", Attribute="Border")
        self.assertEqual((row["Value"], row["Success"]), ("yes", "0.0% (0 of 30)"))
        row = self.row("Measurements, by group", Measure="Button side padding (px)")
        self.assertEqual(row["Success"], "16 (16 to 16), n=30")
        row = self.row("Measurements, by group", Measure="Field height (px)")
        self.assertEqual(row["Success"], "too few, n=0")

    def test_craft_compares_three_and_up_with_under_two(self):
        row = self.row("Navbar, by craft", Attribute="Position", Value="sticky")
        self.assertEqual(row["Craft 3 and up"], "71.4% (20 of 28)")
        self.assertEqual(row["Craft under 2"], "30.8% (8 of 26)")
        self.assertEqual(row["Difference (points)"], "+40.7")

    def test_reference_is_left_out_everywhere(self):
        self.assertNotIn("OnlyReference", self.text)
        self.assertNotIn("fixed", {r["Value"] for r in self.tables["Navbar, by group"]})
        self.assertNotIn("ref.com", (self.data / "out" / "labels.csv").read_text())
        self.assertIn("60 captured sites", self.text)
        self.assertIn("3 listed sites could not be captured", self.text)

    def test_small_groups_are_marked_too_few(self):
        row = self.row("Reduced motion, by style", Attribute="CSS has a reduced-motion rule")
        self.assertEqual(row["corporate-enterprise"], "100.0% (26 of 26)")
        self.assertNotIn("bento", row)
        self.assertIn("Too few sites (under 25): bento (4)", self.text)
        row = self.row("Segment by style", Segment="fintech")
        self.assertEqual(row["n"], "1 (too few)")

    def test_segment_and_style_counts(self):
        row = self.row("Segment by style", Segment="ai")
        self.assertEqual((row["editorial-serif"], row["corporate-enterprise"], row["bento"]), ("30", "25", "4"))

    def test_fonts_are_cleaned_paired_and_ranked(self):
        top = self.tables["Top h1 fonts, by group"][0]
        self.assertEqual(top["Design"], "Inter, 70.6% (24 of 34)")
        pair = self.tables["Heading and body pairs, by group"][1]
        self.assertEqual(pair["Design"], "Tiempos Headline + Inter, 29.4% (10 of 34)")
        row = self.row("h1 font class, by style", Style="editorial-serif")
        self.assertEqual((row["serif"], row["n"]), ("33.3%", "30"))

    def test_palettes_by_group_and_segment(self):
        row = self.row("Palette, by group", Attribute="Accent hue", Value="orange")
        self.assertEqual((row["Success"], row["Design"]), ("0.0% (0 of 30)", "29.4% (10 of 34)"))
        row = self.row("Palette, by group", Attribute="Ground", Value="tinted warm")
        self.assertEqual(row["Difference (points)"], "+29.4")
        row = self.row("Palette, by segment", Attribute="Gradient used")
        self.assertEqual(row["ai"], "16.9% (10 of 59)")
        examples = [r for r in self.tables["Example palettes, by segment"] if r["Segment"] == "ai"]
        self.assertEqual(len(examples), 5)
        self.assertTrue(all(r["Site"].startswith("d") and r["Text"] == "#111111" for r in examples))
        # The only fintech site has craft 1: a segment short of well-made sites is not filled up with others.
        self.assertEqual([r["Site"] for r in self.tables["Example palettes, by segment"] if r["Segment"] == "fintech"], [])

    def test_sections_order(self):
        row = self.row("Section order", Section="closing-cta")
        self.assertEqual((row["n"], row["Median place (0 first, 100 last)"]), ("60", "100"))

    def test_labels_csv_has_no_craft_or_source(self):
        with open(self.data / "out" / "labels.csv", newline="") as file:
            rows = list(csv.DictReader(file))
        self.assertEqual(list(rows[0]), ["domain", "group", "segment", "audience", "mode", "hero_visual", "hero_layout",
                                         "nav_style", "motion_character"])
        self.assertEqual(len(rows), 60)
        self.assertEqual(next(r for r in rows if r["domain"] == "s0.com")["segment"], "fintech")

    def test_labels_csv_does_not_name_the_style_of_a_site(self):
        published = Path(__file__).parent / "data" / "labels.csv"
        for path in (self.data / "out" / "labels.csv", published):
            with self.subTest(path=path), open(path, newline="") as file:
                rows = list(csv.DictReader(file))
                self.assertTrue(rows)
                self.assertNotIn("style", rows[0])
                self.assertEqual([row["domain"] for row in rows if "corporate-enterprise" in row.values()], [])

    def test_runs_before_the_sites_are_judged(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder) / "d"
            rows, facts, _ = study()
            write(data, rows, facts, None)
            self.assertEqual(run(data).returncode, 0)
            text = (data / "out" / "tables.md").read_text()
            self.assertIn("40.0% (12 of 30)", text)
            self.assertIn("0 of them judged", text)

    def test_wrong_type_stops_with_the_site_and_key(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder) / "d"
            rows, facts, judged = study()
            facts["d3.com"]["nav"]["height"] = "64px"
            write(data, rows, facts, judged)
            result = run(data)
            self.assertEqual(result.returncode, 1)
            self.assertIn("d3.com: nav.height", result.stderr)
            self.assertNotIn("Traceback", result.stderr)

    def test_warns_when_no_site_has_a_key(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder) / "d"
            rows, facts, judged = study()
            for fact in facts.values():
                fact["nav"] = {**fact["nav"], "tall": 1} if fact["nav"] else None
                if fact["nav"]:
                    del fact["nav"]["height"]
            write(data, rows, facts, judged)
            result = run(data)
            self.assertEqual(result.returncode, 0)
            self.assertIn("nav.height", result.stderr)
            self.assertNotIn("nav.position", result.stderr)

    def test_missing_data_folder_is_a_clear_message(self):
        result = run("/nonexistent-study")
        self.assertEqual(result.returncode, 1)
        self.assertIn("sites.csv", result.stderr)
        self.assertNotIn("Traceback", result.stderr)


class CoveredPage(unittest.TestCase):
    def test_measurements_of_a_page_under_a_pop_up_are_left_out_and_its_labels_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            (data / "facts").mkdir()
            (data / "sites.csv").write_text("domain,url,name,source,group,segment,tags\na.com,https://a.com,A,x,design,ai,\n"
                                            "b.com,https://b.com,B,x,design,ai,\n")
            for domain in ("a.com", "b.com"):
                (data / "facts" / f"{domain}.json").write_text(json.dumps({"domain": domain, "nav": {"height": 64}}))
            (data / "judged.jsonl").write_text(json.dumps({"domain": "a.com", "style": "bento", "bool": {"covered": True}}) + "\n")
            covered, clear = analyse.read_study(data, None)[0]
            self.assertIsNone(analyse.fact(covered, "nav.height"))
            self.assertEqual(covered["judged"]["style"], "bento")
            self.assertEqual(analyse.fact(clear, "nav.height"), 64)


if __name__ == "__main__":
    unittest.main()
