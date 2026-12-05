# stats

Data branch for the Scryfix stats dashboard — not meant to be merged anywhere.

- `history.json` — one entry per day: open pull requests, images stored under `/reports`, repository size.
- `open-reports.json` — every open pull request and the `report.json` it carries, if any.

Both are written daily by `.github/workflows/stats-snapshot.yml` (on `main`) and read by the app from
`raw.githubusercontent.com`. They live here rather than on `main` so the daily snapshot commits stay out
of the code history.
