# State flag verification (2026-12-19)

All 50 flags in /flags/us come from the CURRENT file "File:Flag of <State>.svg" on Wikimedia Commons
(Georgia: "Flag of the State of Georgia.svg"), rendered by Wikimedia's own SVG renderer (API `iiurlwidth=960`),
then saved as WebP at height 360 with their TRUE aspect ratio (no cropping, no stretching; Ohio keeps its swallowtail
transparency). The UI shows them with `object-fit: contain`-style sizing.

- commons-info.json: the Commons file title, last-update timestamp and native size for each state at check time.
- contact-sheet.png: all 50 flags with names, reviewed by eye. Recently changed flags confirmed current:
  Minnesota (2024 star + light-blue field), Utah (2024 beehive), Mississippi (2021 magnolia).
- Re-run: query the Commons API for the 50 titles (see commons-info.json for the titles), download `thumburl`,
  resize to height 360 → WebP q88, then `python3 contact-sheet.py` from a folder holding info.json + webp/.

Fixes vs the earlier set (copied from the marble race): Ohio sat on a black box, Nebraska used a full-colour seal
(the official flag uses the gold/silver seal), New Jersey's buff was too yellow, Virginia/Pennsylvania/Georgia shades
were off, and every flag had been stretched to 3:2 (Hawaii and New York are 2:1; Maine, Idaho, North Dakota,
Connecticut and Rhode Island are much squarer).
