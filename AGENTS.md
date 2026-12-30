# tech-website-study

A finished study of technology home pages: findings, data, sample pages and the scripts that made them.

- Set up: `npm ci && npx playwright install chromium`. Check: `npm run check` (about two minutes, needs Python 3).
- `study/data/` is written by `study/analyse.py`; never edit it by hand. Every number in `README.md` and `docs/findings.md` comes from `study/data/tables.md`.
- Never commit pictures of other companies' sites, or the quality mark of a single site. Its style can give the mark away, so `labels.csv` has no style column; only the examples in `docs/findings.md` name a site's style, and `corporate-enterprise` has none. Captures live in a `DATA` folder outside the repository.
- Pictures in `docs/images/styles/` are photographs of `study/specimens/`: `node study/sheet.mjs --specimens`.
