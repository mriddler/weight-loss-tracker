# Plan B Weight Loss Tracker: Free Calorie & Macro Tracker with AI Fitness Coach Tips

**Plan A didn't work out? Welcome to Plan B: less effort, more consistency, steady progress.**

Plan B is a **free, simple weight loss tracker** that runs in your web browser on phone or computer. You can log meals, calories and macros in seconds, follow your **trend weight**, see your **predicted goal date**, and get **personalised tips and next steps**. It also has an **AI fitness coach** button that sends your progress to Claude, ChatGPT or Gemini.

There's no app to install, no account and no subscription.

👉 **Open the tracker: [mriddler.github.io/weight-loss-tracker](https://mriddler.github.io/weight-loss-tracker/)**

---

## Why use this weight loss tracker?

- **Fast to log.** Save any meal as a one-tap template, use *Copy yesterday*, or search thousands of foods with automatic calorie and macro calculation.
- **Honest progress.** A smoothed *trend weight* filters out daily water swings, so one heavy morning won't throw you off.
- **Tells you what to do next.** Built-in insights spot problems such as plateaus, weekend overeating, low protein or short sleep, and each one comes with a clear action.
- **AI coach on demand.** One tap opens Claude, ChatGPT or Gemini with a summary of your last 2 weeks, ready for a weekly review, meal ideas or plan advice.
- **Private by default.** Your data stays in your browser. Nothing is uploaded unless *you* choose to.

## Features

### Calorie, macro & food tracking
- Daily calorie counter with protein, carbs and fat targets
- Food search powered by [Open Food Facts](https://world.openfoodfacts.org/): enter grams, and calories and macros are calculated for you
- Your own meal templates (tap ☆ on any entry) and *Copy yesterday*
- Steps, water, sleep and evening-habit tracking

### Weight loss progress
- **Trend weight**: an exponentially smoothed moving average, like Happy Scale or Libra
- **Predicted goal date** from your recent rate of loss, compared with your plan
- 90-day weight chart (plan vs. trend vs. weigh-ins), 14-day trend bars, weekly averages table
- 90-day consistency heatmap and logging streaks
- **Milestones**: kg lost, "Under 100 kg", % to goal, streaks, protein and on-target days

### Insights & next steps
Around 40 on-device rules turn your logs into short, readable advice with a concrete action. Some examples:
- Weight trend has flattened (a plateau), with different advice depending on how consistent your logging is
- Losing too fast (a muscle-loss risk) or eating far below target
- Weekend calories much higher than weekdays
- Protein short by X g/day, with high-protein food ideas
- Snacks or dinner taking up too much of your daily calories
- Eating more on days after short sleep
- Steps, water, workouts and evening-habit gaps
- An estimate of your maintenance calories from your real data

### Ask AI Coach (Claude, ChatGPT, Gemini)
- Pick a question (*Weekly review*, *What to eat now*, *Why am I stuck?*, *Adjust my plan*) or write your own
- Claude and ChatGPT open with your summary already filled in. For Gemini or any other AI, the summary is copied so you can paste it
- *Preview what will be shared* shows the exact text first. Nothing is sent until you press send in the AI app

### Sync & backup
- **Optional Google Sheets sync** to a sheet in *your own* Google Drive. It keeps phone and computer in sync and gives you readable *Daily*, *Meals* and *Activities* tabs
- JSON export/import backup
- Dark mode

## Privacy

- All data is saved in your browser's local storage. There is no server, no account and no tracking.
- Google Sheets sync is optional and goes only to a sheet you own. Your sync link is stored only in your browser, never in this code.
- The AI coach never sends anything by itself. You review the summary and send it in your own AI app.

## How to use

1. Open **[the tracker](https://mriddler.github.io/weight-loss-tracker/)** on your phone or computer.
2. Open **Targets & Data** (⚙️ on phones) and set your start weight, goal weight and daily targets.
3. Each morning, log your weight. Through the day, log meals with search, templates or *Copy yesterday*.
4. Check **Insights & Next Steps**, and use **Ask AI Coach** for a weekly review.
5. Optional: set up **Google Sheets Sync** (about 2 minutes) to use it on more than one device.

## FAQ

**Is this weight loss tracker free?**
Yes. It's completely free, with no ads, sign-up or subscription.

**Does it work on iPhone and Android?**
Yes. It runs in any modern mobile browser. Add it to your home screen for one-tap access.

**Does the AI fitness coach need an API key?**
No. It opens the AI app you already use (Claude, ChatGPT or Gemini) with your summary, so it works with free or paid accounts.

**Where is my data stored?**
In your own browser, and optionally in your own Google Sheet. The developer never sees it.

**What is trend weight?**
A smoothed average of your weigh-ins. Daily weight can swing 0.5–1.5 kg from water and food. The trend shows your real fat-loss direction.

**Is this medical advice?**
No. The tracker and its tips are for general information and motivation only. Talk to a doctor or registered dietitian before major diet changes, especially if you have a health condition.

---

## For developers

A static, single-page app hosted on GitHub Pages. No build step, no framework, no server. It uses plain JavaScript ES modules, Tailwind CSS (CDN) and SVG charts.

### Files (all in the repo root)

| File | What it does |
|---|---|
| `index.html` | Page layout |
| `styles.css` | Custom styles + dark mode |
| `app.js` | Entry point: events and rendering |
| `state.js` | Data model and `localStorage` persistence |
| `dates.js` | Date helpers |
| `plan.js` | Planned curve, trend weight, goal-date forecast |
| `milestones.js` | Milestones and streaks |
| `insights.js` | Rule-based insights and next steps (runs on-device) |
| `ai.js` | Ask AI Coach: builds the summary and opens Claude / ChatGPT / Gemini |
| `food.js` | Food search (Open Food Facts) |
| `charts.js` | SVG charts and heatmap |
| `sync.js` | Optional Google Sheets sync |
| `Code.gs` | Apps Script that users paste into their own Google Sheet |

### Data

Everything is saved in the browser (`localStorage`, key `cut90_planb_v1`). For Google Sheets sync, open **Targets & Data → Google Sheets Sync** and follow the four steps.

### Run locally

ES modules don't load from `file://`, so serve the folder instead:

```bash
python3 -m http.server
```

Then open http://localhost:8000.

