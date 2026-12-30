# Tech website study

What well-made home pages of technology companies do that weak ones do not, measured on 867 real sites, with the data and the scripts.

<img src="docs/images/styles.jpg" alt="Twelve sample home pages for one made-up shared inbox, each in a different style, from dark and cinematic to hand-drawn">

One made-up product in twelve of the thirteen styles the study found. We drew these pages; no other company's screens are in this repository.

## What stood out

| | Well-made sites | Weak sites |
|---|---|---|
| Art or pictures made for the site | 88% | 29% |
| Could be any company with the logo swapped | 6% | 70% |
| Main colour is black, white or grey | 48% | 8% |
| Main colour is blue | 12% | 39% |
| Person's photo as the main picture | 21% | 39% |
| Tells a story as you scroll | 25% | 5% |

These are patterns, not causes: copying one does not make a page good. An AI model marked the quality and named the styles, and a second blind reading of 40 sites agreed on "well made or not" for 37.

[All findings, every style with examples, and how far to trust them](docs/findings.md)

## What's in it

| Part | What it holds |
|---|---|
| [docs/findings.md](docs/findings.md) | The findings in plain words |
| [study/data/tables.md](study/data/tables.md) | Every number |
| [study/data/labels.csv](study/data/labels.csv) | Field, audience, main picture and layout of each site |
| [study/specimens](study/specimens) | The sample pages, one HTML file per style |
| [study](study) | The scripts, and how to run them on your own list |

Not in it: pictures of other companies' sites, the quality mark of any single site, and a site-by-site list of styles, which could give that mark away. The findings name examples of most styles, and the tables show the colours of some well-made sites.

## Open a sample page

```sh
git clone https://github.com/itsvedantkumar/tech-website-study
open tech-website-study/study/specimens/hand-drawn.html
```

On Linux use `xdg-open`.

## License

[MIT](LICENSE). Fonts and a few pictures come from others under open licences: [credits](study/specimens/CREDITS.md).
