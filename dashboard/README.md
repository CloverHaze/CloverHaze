# CloverHaze Stats Dashboard

A static, zero-build personal GitHub analytics dashboard modelled on a dark team-stats UI with neon-terminal accents.

## Stack

- **Frontend:** Plain HTML (`index.html`), CSS (`styles.css`), vanilla JS (`app.js`), and Chart.js `4.4.1` (pinned via cdnjs)
- **Data:** Generated daily by `.github/workflows/dashboard.yml` into `data/stats.json` using the built-in `GITHUB_TOKEN`
- **Hosting:** GitHub Pages (`https://cloverhaze.github.io/CloverHaze/`)

## Customizing Colors

1. **Surface, borders, and neon accents:** Edit the CSS custom properties in `:root` at the top of `styles.css` (`--bg-surface`, `--bg-card`, `--neon-green`, `--neon-cyan`, etc.).
2. **Chart series colors:** Edit the `PALETTE` array at the top of `app.js`:
   ```js
   const PALETTE = [
     "#00ff9c",
     "#00e5ff",
     "#5aa9ff",
     "#b388ff",
     "#ff6b9d",
     "#ffc857",
   ];
   ```
3. **Heatmap intensity levels:** Update `.heat-cell.level-0` through `.heat-cell.level-4` in `styles.css`.

## Customizing Filters & Time Ranges

- **Time ranges:** Adjust `RANGE_DAYS` in `app.js` and `ranges` in `../scripts/fetch-stats.mjs` together so precomputed period-over-period deltas stay in sync.
- **Repository & language filters:** Populated dynamically from `data/stats.json`. Any public, non-fork repository returned by the GitHub GraphQL API appears automatically.

## Local Preview

Serve `dashboard/` with any static HTTP server (needed so `fetch("./data/stats.json")` works):

```bash
python3 -m http.server 8080 --directory dashboard
```
