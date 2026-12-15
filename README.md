# Cut90 • 90-Day Fitness & Nutrition Tracker

A static, single-page tracker hosted on GitHub Pages. No build step, no server.

## Files (all in the repo root)

| File | What it does |
|---|---|
| `index.html` | Page layout |
| `styles.css` | Custom styles + dark mode |
| `app.js` | Entry point: events and rendering |
| `state.js` | Data model and `localStorage` persistence |
| `dates.js` | Date helpers |
| `plan.js` | Planned curve, trend weight, goal-date forecast |
| `milestones.js` | Milestones and streaks |
| `food.js` | Food search (Open Food Facts) |
| `charts.js` | SVG charts and heatmap |
| `sync.js` | Optional Google Sheets sync |
| `insights.js` | Built-in rule-based insights and next steps (runs on-device) |
| `ai.js` | “Ask AI Coach”: builds a data summary and opens Claude / ChatGPT / Gemini |
| `Code.gs` | Apps Script that users paste into their own Google Sheet |

## Data

Everything is saved in the browser (`localStorage`, key `cut90_planb_v1`).
Google Sheets sync is optional: open **Targets & Data → Google Sheets Sync**
and follow the four steps. Each person syncs to a sheet in their own Drive;
the sheet link is stored only in their browser.

## Local testing

ES modules don't load from `file://`. Serve the folder instead, e.g.
`python3 -m http.server` and open http://localhost:8000.
