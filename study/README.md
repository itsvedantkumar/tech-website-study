# The study

Scripts behind [the findings](../docs/findings.md): 1,000 technology home pages listed, 867 captured and labelled. Results are in `data/`: `tables.md` holds every number, `labels.csv` the labels of each site except its style and quality mark.

## Run it

Set up once from the repo root with `npm ci` and `npx playwright install chromium`. `DATA` is a folder outside the repo: it fills with pictures of other companies' sites, which are never committed. Try each step with `--limit 10` first.

| Step | Command | What it does |
|---|---|---|
| 1 | `node study/build-list.mjs --data DATA` | Collects the sites from the sources below into `sites.csv`, one row per domain, and notes what it dropped in `left-out.csv`. Reads an optional `forbes.csv` (`name,list,url`), typed by hand. |
| 2 | `node study/capture.mjs --data DATA` | Opens each home page at 1440 and 390 px and with reduced motion. Writes pictures to `shots/`, measurements to `facts/` and failures to `capture-failures.csv`. Can be stopped and started again; `--retry-failed` tries the failures once more. |
| 3 | judging, by hand or by a model | Writes `judged.jsonl`, described below. |
| 4 | `python3 study/analyse.py --data DATA` | Joins facts and labels into `study/data/tables.md`, and writes the labels of each site, without style and craft, to `study/data/labels.csv`. Groups under 25 sites are marked "too few". |
| 5 | `node study/sheet.mjs --data DATA` | Puts the 12 best-crafted sites of each style, and the parts of pages, side by side in `sheets/`. |
| 6 | `node study/gallery.mjs --data DATA` | Writes `gallery.html`: every site as a thumbnail, with filters. |

`node study/sheet.mjs --specimens` is separate: it photographs our own sample pages in `study/specimens/` into `docs/images/styles/`.

Tests: `npm run check` from the repo root.

## Judging

Labels come from people or models reading the pictures in `shots/`; no script guesses them. Before judging, move aside the facts of every site whose picture is not the site: parked, closed, a loading screen, another company.

One JSON object per line. A later line for the same domain replaces only the answers it gives.

```json
{"domain": "example.com", "segment": "fintech", "audience": "consumers", "mode": "light", "hero_visual": "illustration", "hero_layout": "split", "style": "hand-drawn", "second_style": "none", "nav_style": "plain-bar", "motion_character": "subtle", "bool": {"social_proof": true, "price_or_free": false, "single_main_button": true, "gradient": false, "custom_art": true, "swappable": false, "covered": false}, "craft": 3}
```

- `craft`: 0 broken or cluttered, 1 plain template, 2 clean but unremarkable, 3 a distinct identity with consistent details, 4 exceptional.
- `swappable`: with another logo it could be any company's site.
- `covered`: a pop-up lay over the page. Its measurements are then left out, its labels kept.
- A segment already known from the source wins over the judged one.

Have a second reader label 40 random sites without seeing the first answers, and report how often the two agree.

## Manners

- The list builder names itself (`tech-website-study/1.0 (design research)`), sends each host one request a second, obeys `robots.txt`, stops when refused and keeps the answers it got, so a second run does not ask for them again.
- The capture visits home pages only, a few at a time. It uses a normal browser with that browser's own name. It scrolls and rests the mouse on a button. It never clicks, types, signs in or answers a cookie notice. A site that shows a challenge is recorded as failed, not worked around.
- From galleries we take addresses and tags, never their pictures.

## Sources

- Y Combinator companies, through the public `yc-oss` data
- 500 SaaS companies, from the public CompanyEnrich `datasets` repository
- Forbes Cloud 100 (2025) and AI 50 (2026): names only
- Galleries: saaslandingpage.com, Awwwards, minimal.gallery, a1.gallery, curated.design, httpster

Land-book, Saaspo, Lapa and Siteinspire ask scripts to stay out and are not used.
