// Built-in, rule-based insights. Runs entirely in the browser: nothing is sent anywhere.
// Each insight: { id, severity: 'alert'|'warn'|'tip'|'win', category, icon, title, detail, action, priority, cta? }
import { addDays, diffDays, parseDateUTC, formatShortDate } from './dates.js';
import { mealTotals, hasActivity } from './state.js';
import { currentStreak } from './milestones.js';

export const SEVERITY_RANK = { alert: 4, warn: 3, tip: 2, win: 1 };
const KCAL_PER_KG = 7700;
const KCAL_PER_STEP = 0.045;

const n0 = v => Math.round(v).toLocaleString();
const n1 = v => (Math.round(v * 10) / 10).toFixed(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const mean = arr => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const sd = arr => {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  return Math.sqrt(mean(arr.map(v => (v - m) ** 2)));
};

function dayStats(state, d) {
  const log = state.logs[d];
  const t = mealTotals(log);
  const byWindow = {};
  ((log && log.meals) || []).forEach(m => {
    byWindow[m.window] = (byWindow[m.window] || 0) + (Number(m.calories) || 0);
  });
  const workouts = (log && log.workouts) || [];
  const habits = (log && log.habits) || {};
  return {
    date: d,
    dow: parseDateUTC(d).getUTCDay(), // 0 = Sunday
    kcal: t.calories,
    protein: t.protein,
    carbs: t.carbs,
    fats: t.fats,
    logged: t.calories > 0,
    any: hasActivity(log),
    steps: (log && log.steps) || 0,
    water: (log && log.water) || 0,
    sleep: log && log.sleepHours !== null && log.sleepHours !== undefined ? Number(log.sleepHours) : null,
    weight: log && log.weight !== null && log.weight !== undefined ? Number(log.weight) : null,
    workouts: workouts.length,
    strength: workouts.filter(w => w.type === 'Strength').length,
    habits,
    habitCount: Object.values(habits).filter(Boolean).length,
    byWindow,
    meals: (log && log.meals) || []
  };
}

/** n days ending on endDate (inclusive), never before the plan start. */
function windowDays(state, endDate, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = addDays(endDate, -i);
    if (d >= state.settings.startDate) out.push(dayStats(state, d));
  }
  return out;
}

function trendAt(trendPts, date) {
  let found = null;
  for (const p of trendPts) {
    if (p.dateStr <= date) found = p;
    else break;
  }
  return found;
}

/**
 * @param ctx { state, refDate, todayStr, curve, weighIns, trendPts, hour }
 */
export function generateInsights(ctx) {
  const { state, refDate, todayStr, curve, weighIns, trendPts } = ctx;
  const hour = ctx.hour ?? new Date().getHours();
  const s = state.settings;
  const out = [];
  const add = o => out.push(o);

  const isToday = refDate === todayStr;
  const dayIdx = diffDays(s.startDate, refDate);
  const dayNum = dayIdx + 1;
  const daysLeft = s.totalDays - dayNum;
  // Today is still in progress, so multi-day averages use completed days only.
  const endComplete = isToday ? addDays(refDate, -1) : refDate;
  const hasComplete = endComplete >= s.startDate;
  const w7 = hasComplete ? windowDays(state, endComplete, 7) : [];
  const w14 = hasComplete ? windowDays(state, endComplete, 14) : [];
  const logged7 = w7.filter(d => d.logged);
  const logged14 = w14.filter(d => d.logged);
  const today = dayStats(state, refDate);
  const anyData = Object.values(state.logs).some(l => hasActivity(l));

  // ---------------- Getting started ----------------
  if (!anyData) {
    add({
      id: 'start', severity: 'tip', category: 'Getting started', icon: '👋', priority: 100,
      title: 'Start with two quick logs today',
      detail: 'Insights appear as soon as there is a few days of data. The two most useful things to log are your morning weight and your meals.',
      action: 'Weigh yourself after the bathroom, before eating, and log your first meal. Save meals you repeat as templates (☆) so tomorrow takes seconds.',
      cta: { label: 'Log weight', target: 'focus:weightInput' }
    });
    return finish(out);
  }

  // ---------------- Logging habits ----------------
  if (w7.length >= 4) {
    const missed = w7.filter(d => !d.logged).length;
    if (missed >= 2) {
      add({
        id: 'missed-days', severity: 'warn', category: 'Logging', icon: '📝', priority: 80,
        title: `${plural(missed, 'day')} without meals logged this week`,
        detail: `Only ${w7.length - missed} of the last ${w7.length} days have food logged. Unlogged days hide where calories come from, so averages and insights become less reliable.`,
        action: 'Use “Copy yesterday” or your templates to log a typical day in under 30 seconds, even if it isn’t perfect.'
      });
    }
  }
  const incomplete = logged7.filter(d => d.kcal < s.calories * 0.5);
  if (incomplete.length >= 2) {
    add({
      id: 'incomplete-days', severity: 'warn', category: 'Logging', icon: '🧩', priority: 75,
      title: `${plural(incomplete.length, 'day')} look only partly logged`,
      detail: `${incomplete.map(d => formatShortDate(d.date)).join(', ')} show under ${n0(s.calories * 0.5)} kcal. That usually means meals were missed, not that you ate that little.`,
      action: 'Log meals right after eating, or add any forgotten snacks, drinks and cooking oil for those days.'
    });
  }
  const streak = currentStreak(state, refDate > todayStr ? todayStr : refDate);
  if (streak >= 7) {
    add({
      id: 'streak', severity: 'win', category: 'Logging', icon: '🔥', priority: 35 + Math.min(20, streak),
      title: `${streak}-day logging streak`,
      detail: 'Consistent logging is one of the strongest predictors of fat-loss success.',
      action: 'Keep it going. On busy days, a rough entry beats no entry.'
    });
  }
  if (isToday && !today.logged && hour >= 13) {
    add({
      id: 'today-empty', severity: 'tip', category: 'Today', icon: '⏰', priority: 70,
      title: 'Nothing logged yet today',
      detail: `It’s past ${hour > 12 ? hour - 12 : hour} ${hour >= 12 ? 'PM' : 'AM'}. Logging from memory gets less accurate as the day goes on.`,
      action: 'Add breakfast and lunch now. A template or “Copy yesterday” makes it quick.',
      cta: { label: 'Search a food', target: 'focus:foodSearchInput' }
    });
  }

  // ---------------- Weight ----------------
  const wUpTo = weighIns.filter(p => p.dateStr <= refDate);
  const lastW = wUpTo[wUpTo.length - 1];
  const tNow = trendAt(trendPts, refDate);
  if (lastW) {
    const gap = diffDays(lastW.dateStr, refDate);
    if (gap >= 4) {
      add({
        id: 'no-weighin', severity: 'warn', category: 'Weight', icon: '⚖️', priority: 72,
        title: `No weigh-in for ${gap} days`,
        detail: `Your last weight was ${n1(lastW.weight)} kg on ${formatShortDate(lastW.dateStr)}. The trend line and goal prediction need regular weigh-ins.`,
        action: 'Weigh in tomorrow morning: after the bathroom, before food or drink, same scale.',
        cta: { label: 'Log weight', target: 'focus:weightInput' }
      });
    } else {
      const count7 = wUpTo.filter(p => p.dateStr > addDays(refDate, -7)).length;
      if (count7 > 0 && count7 < 3 && dayNum >= 7) {
        add({
          id: 'weighin-frequency', severity: 'tip', category: 'Weight', icon: '📏', priority: 45,
          title: `Only ${plural(count7, 'weigh-in')} this week`,
          detail: 'Daily weight jumps around by 0.5–1.5 kg from water and food. More weigh-ins make the trend far more accurate.',
          action: 'Aim for 4–7 morning weigh-ins a week. Only the trend matters, so single readings won’t worry you.'
        });
      }
    }
    if (isToday && !today.weight && hour < 12 && gap >= 1 && gap < 4) {
      add({
        id: 'weigh-today', severity: 'tip', category: 'Today', icon: '🌅', priority: 50,
        title: 'Morning weigh-in',
        detail: 'Morning, before eating, is the most consistent time to weigh in.',
        action: 'Log today’s weight now.',
        cta: { label: 'Log weight', target: 'focus:weightInput' }
      });
    }
  }

  if (tNow && lastW) {
    // Spike vs trend
    if (diffDays(lastW.dateStr, refDate) <= 2 && lastW.weight - tNow.trend >= 0.8) {
      add({
        id: 'spike', severity: 'tip', category: 'Weight', icon: '💧', priority: 60,
        title: `Scale jumped ${n1(lastW.weight - tNow.trend)} kg above your trend`,
        detail: 'Sudden jumps are almost always water: salty or high-carb meals, a hard workout, poor sleep or stress. It is not fat. Gaining 1 kg of fat takes about 7,700 extra kcal.',
        action: 'Don’t change anything. Drink water, keep logging, and look at the trend line, not today’s number.'
      });
    }

    // Plan comparison
    const planned = curve[Math.max(0, Math.min(curve.length - 1, dayIdx))].plannedWeight;
    const vsPlan = tNow.trend - planned;
    if (dayNum >= 5 && vsPlan <= -0.5) {
      add({
        id: 'ahead', severity: 'win', category: 'Weight', icon: '🚀', priority: 55,
        title: `${n1(-vsPlan)} kg ahead of plan`,
        detail: `Trend ${n1(tNow.trend)} kg vs. planned ${n1(planned)} kg for ${formatShortDate(refDate)}.`,
        action: 'Keep doing what you’re doing. No need to cut further. Faster isn’t better if hunger or energy suffer.'
      });
    } else if (dayNum >= 7 && vsPlan >= 1) {
      const extraPerDay = daysLeft > 0 ? Math.min(400, (vsPlan * KCAL_PER_KG) / daysLeft) : 0;
      add({
        id: 'behind', severity: 'warn', category: 'Weight', icon: '🐢', priority: 78,
        title: `${n1(vsPlan)} kg behind plan`,
        detail: `Trend ${n1(tNow.trend)} kg vs. planned ${n1(planned)} kg.${daysLeft > 0 ? ` Catching up over the remaining ${daysLeft} days needs about ${n0(extraPerDay)} kcal/day more deficit.` : ''}`,
        action: daysLeft > 0
          ? `Pick one: trim about ${n0(Math.min(extraPerDay, 250))} kcal a day (sauces, oils, drinks are easiest), or add about ${n0(Math.round(Math.min(extraPerDay, 250) / KCAL_PER_STEP / 100) * 100)} steps a day. Accepting a later goal date is also fine.`
          : 'The plan is over. Use the predicted goal date to set a realistic new end date.'
      });
    }

    // 14-day rate from the trend
    const tPast = trendAt(trendPts, addDays(refDate, -14));
    const recentW = wUpTo.filter(p => p.dateStr > addDays(refDate, -14));
    if (tPast && tPast.dateStr !== tNow.dateStr) {
      const span = diffDays(tPast.dateStr, tNow.dateStr);
      if (span >= 7) {
        const weekly = ((tNow.trend - tPast.trend) / span) * 7;
        const pct = (-weekly / tNow.trend) * 100;
        if (dayNum > 14 && pct > 1.5) {
          add({
            id: 'too-fast', severity: 'alert', category: 'Weight', icon: '⚠️', priority: 92,
            title: `Losing ${n1(-weekly)} kg/week, which is very fast`,
            detail: `That’s ${n1(pct)}% of body weight per week. Past the first two weeks, more than about 1% a week raises the risk of muscle loss, fatigue and rebound hunger.`,
            action: 'Add 150–250 kcal a day (mostly protein and carbs around workouts), keep protein high, and keep strength training.'
          });
        } else if (dayNum <= 14 && pct > 1.2) {
          add({
            id: 'early-water', severity: 'tip', category: 'Weight', icon: '🌊', priority: 40,
            title: 'A big early drop is normal',
            detail: 'Most of the first 1–2 weeks’ loss is water and stored carbs. Expect the pace to slow down after week 2.',
            action: 'Don’t judge your plan by weeks 1–2. Judge by the trend from week 3 onward.'
          });
        } else if (dayNum > 14 && pct >= 0.4 && pct <= 1.1) {
          add({
            id: 'healthy-rate', severity: 'win', category: 'Weight', icon: '✅', priority: 45,
            title: `Steady rate: ${n1(-weekly)} kg/week`,
            detail: `${n1(pct)}% of body weight a week is in the sustainable 0.5–1% range that protects muscle.`,
            action: 'This pace works. Keep protein and strength training consistent.'
          });
        }
        if (span >= 10 && recentW.length >= 4 && weekly > -0.15) {
          const onTarget14 = logged14.filter(d => d.kcal <= s.calories + 100).length;
          const goodAdherence = logged14.length >= 8 && onTarget14 / logged14.length >= 0.7;
          add({
            id: 'plateau', severity: 'warn', category: 'Weight', icon: '⏸️', priority: 85,
            title: 'Weight trend has flattened',
            detail: `Trend changed only ${weekly <= 0 ? '−' : '+'}${n1(Math.abs(weekly))} kg/week over the last ${span} days.`,
            action: goodAdherence
              ? 'Your logging looks on target, so check hidden calories first (weigh cooking oil, sauces, drinks). Then add about 2,000 steps a day, or lower calories by 100–150. A short diet break at maintenance can also help if you’ve been dieting more than 8 weeks.'
              : 'Fix consistency first: more days near your calorie target will restart progress before any plan change is needed.'
          });
        }
      }
    }

    // Close to goal / next milestone
    const toGoal = tNow.trend - Number(s.targetWeight);
    if (toGoal <= 0) {
      add({
        id: 'goal', severity: 'win', category: 'Weight', icon: '🏆', priority: 99,
        title: 'Goal weight reached!',
        detail: `Trend ${n1(tNow.trend)} kg is at or below your ${n1(s.targetWeight)} kg goal.`,
        action: 'Plan the next phase: raise calories by about 150 a week toward maintenance, and keep weighing in so you hold your weight.'
      });
    } else if (toGoal <= 1.5) {
      add({
        id: 'goal-close', severity: 'win', category: 'Weight', icon: '🎯', priority: 65,
        title: `Only ${n1(toGoal)} kg to your goal`,
        detail: 'You’re in the final stretch.',
        action: 'Stay consistent and start planning what maintenance will look like.'
      });
    } else {
      const next5 = Math.floor((tNow.trend - 0.001) / 5) * 5;
      const toNext = tNow.trend - next5;
      if (next5 > Number(s.targetWeight) && toNext <= 1) {
        add({
          id: 'next-milestone', severity: 'win', category: 'Weight', icon: '🎉', priority: 42,
          title: `${n1(toNext)} kg until you’re under ${next5} kg`,
          detail: `Trend weight is ${n1(tNow.trend)} kg.`,
          action: 'A few more consistent days will get you there.'
        });
      }
    }
  }

  // ---------------- Calories ----------------
  if (logged7.length >= 3) {
    const avg = mean(logged7.map(d => d.kcal));
    const diff = avg - s.calories;
    const complete7 = logged7.filter(d => d.kcal >= s.calories * 0.5);
    if (diff > 100) {
      const weekly = diff * 7;
      const totals = {};
      logged7.forEach(d => d.meals.forEach(m => {
        const key = m.name;
        totals[key] = totals[key] || { kcal: 0, count: 0 };
        totals[key].kcal += Number(m.calories) || 0;
        totals[key].count++;
      }));
      const top = Object.entries(totals).sort((a, b) => b[1].kcal - a[1].kcal)[0];
      add({
        id: 'over-avg', severity: 'warn', category: 'Calories', icon: '📈', priority: 82,
        title: `Averaging ${n0(diff)} kcal over target`,
        detail: `Last ${logged7.length} logged days averaged ${n0(avg)} kcal vs. ${n0(s.calories)}. That’s about ${n0(weekly)} extra kcal a week, which slows fat loss by about ${n1((weekly * 4.3) / KCAL_PER_KG)} kg a month.`,
        action: top
          ? `Start with your biggest item this week, “${top[0]}” (${top[1].count}×, ${n0(top[1].kcal)} kcal total): use a smaller portion or a lighter swap.`
          : 'Find one daily item to shrink or swap. Drinks, sauces and snacks are easiest.'
      });
    } else if (complete7.length >= 3 && mean(complete7.map(d => d.kcal)) < s.calories - 400) {
      const avgC = mean(complete7.map(d => d.kcal));
      add({
        id: 'under-eating', severity: 'alert', category: 'Calories', icon: '🪫', priority: 88,
        title: `Eating ${n0(s.calories - avgC)} kcal below target`,
        detail: `You’re averaging ${n0(avgC)} kcal. A much bigger deficit than planned usually backfires: more hunger, less energy, lost muscle and a higher chance of a binge.`,
        action: 'Add a planned protein snack (for example yogurt, whey shake or eggs) to get closer to your target. If these days are just partly logged, finish logging them.'
      });
    }
    const onTarget = logged7.filter(d => d.kcal <= s.calories + 100 && d.kcal >= s.calories - 400).length;
    if (logged7.length >= 5 && onTarget >= logged7.length - 1) {
      add({
        id: 'consistent', severity: 'win', category: 'Calories', icon: '🎯', priority: 50,
        title: `On target ${onTarget} of ${logged7.length} days`,
        detail: 'Hitting your calories consistently is what actually drives fat loss.',
        action: 'Keep the same routine next week. Consistency beats perfection.'
      });
    }
    const big = logged7.filter(d => d.kcal > s.calories + 500).sort((a, b) => b.kcal - a.kcal)[0];
    if (big) {
      add({
        id: 'big-day', severity: 'tip', category: 'Calories', icon: '🍰', priority: 48,
        title: `One big day: ${formatShortDate(big.date)} (+${n0(big.kcal - s.calories)} kcal)`,
        detail: 'A single high day barely changes your weekly progress, but trying to “make up for it” by starving often starts a cycle.',
        action: 'Go straight back to your normal plan. If it was a planned event, enjoy it guilt-free.'
      });
    }
    if (logged7.length >= 5) {
      const dev = sd(logged7.map(d => d.kcal));
      if (dev > 350) {
        add({
          id: 'variable', severity: 'tip', category: 'Calories', icon: '🎢', priority: 46,
          title: 'Calories swing a lot day to day',
          detail: `Your daily intake varies by about ±${n0(dev)} kcal. Big swings usually mean unplanned meals or very low days followed by high ones.`,
          action: 'Plan tomorrow’s meals tonight with templates, and keep a go-to high-protein snack ready for hungry moments.'
        });
      }
    }

    // Meal timing / distribution
    const totalK = logged7.reduce((a, d) => a + d.kcal, 0);
    const winSum = name => logged7.reduce((a, d) => a + (d.byWindow[name] || 0), 0);
    if (totalK > 0) {
      const dinnerShare = winSum('Dinner') / totalK;
      const snackShare = winSum('Snack') / totalK;
      if (dinnerShare > 0.45) {
        add({
          id: 'dinner-heavy', severity: 'tip', category: 'Meals', icon: '🌙', priority: 44,
          title: `Dinner is ${Math.round(dinnerShare * 100)}% of your calories`,
          detail: 'Back-loading the day often means arriving at dinner very hungry, which makes portions bigger and late cravings more likely.',
          action: 'Move 150–200 kcal (ideally protein) to breakfast or lunch, and keep dinner portions steady.'
        });
      }
      if (snackShare > 0.2) {
        add({
          id: 'snacks', severity: 'warn', category: 'Meals', icon: '🍪', priority: 62,
          title: `Snacks are ${Math.round(snackShare * 100)}% of your calories`,
          detail: `About ${n0(winSum('Snack') / logged7.length)} kcal a day comes from “Other / Snack” entries.`,
          action: 'Replace unplanned snacks with one planned high-protein snack, such as the 4:30 PM anchor. Keep tempting foods out of sight.'
        });
      }
    }
  }

  // Weekend vs weekday (needs 14 days)
  {
    const weekend = logged14.filter(d => d.dow === 0 || d.dow === 6);
    const weekday = logged14.filter(d => d.dow !== 0 && d.dow !== 6);
    if (weekend.length >= 2 && weekday.length >= 4) {
      const gap = mean(weekend.map(d => d.kcal)) - mean(weekday.map(d => d.kcal));
      if (gap >= 250) {
        add({
          id: 'weekend', severity: 'warn', category: 'Calories', icon: '🗓️', priority: 74,
          title: `Weekends average +${n0(gap)} kcal`,
          detail: `Weekend days average ${n0(mean(weekend.map(d => d.kcal)))} kcal vs. ${n0(mean(weekday.map(d => d.kcal)))} on weekdays. That can erase much of the week’s deficit.`,
          action: 'Pre-plan one weekend treat meal and log it in the morning, or keep about 100 kcal a day “in the bank” Monday–Friday.'
        });
      } else if (gap <= 100 && weekend.length >= 2) {
        add({
          id: 'weekend-ok', severity: 'win', category: 'Calories', icon: '🗓️', priority: 34,
          title: 'Weekends are under control',
          detail: 'Your weekend calories are close to your weekdays. Many people lose their progress on Saturdays and Sundays.',
          action: 'Keep the same approach.'
        });
      }
    }
  }

  // Afternoon anchor effect
  {
    const withA = logged14.filter(d => d.kcal >= s.calories * 0.5 && d.byWindow['Afternoon Anchor']);
    const withoutA = logged14.filter(d => d.kcal >= s.calories * 0.5 && !d.byWindow['Afternoon Anchor']);
    if (withA.length >= 3 && withoutA.length >= 3) {
      const gap = mean(withoutA.map(d => d.kcal)) - mean(withA.map(d => d.kcal));
      if (gap >= 150) {
        add({
          id: 'anchor', severity: 'tip', category: 'Meals', icon: '⚓', priority: 58,
          title: `Your 4:30 PM snack saves about ${n0(gap)} kcal`,
          detail: `On days with the afternoon anchor you eat ${n0(mean(withA.map(d => d.kcal)))} kcal; without it, ${n0(mean(withoutA.map(d => d.kcal)))} kcal.`,
          action: 'Make the anchor non-negotiable: set a phone reminder for 4:30 PM.'
        });
      }
    }
  }

  // ---------------- Protein & macros ----------------
  if (logged7.length >= 3) {
    const real = logged7.filter(d => d.kcal >= s.calories * 0.5);
    const base = real.length >= 3 ? real : logged7;
    const avgP = mean(base.map(d => d.protein));
    const hit = base.filter(d => d.protein >= s.protein * 0.95).length;
    if (avgP < s.protein * 0.85) {
      add({
        id: 'protein-low', severity: 'warn', category: 'Protein', icon: '🥩', priority: 79,
        title: `Protein is ${n0(s.protein - avgP)} g/day short`,
        detail: `Averaging ${n0(avgP)} g vs. ${s.protein} g. Protein protects muscle while dieting and is the most filling nutrient.`,
        action: `Add one ${s.protein - avgP > 35 ? '40' : '25'} g protein boost a day: whey shake (about 25 g), 200 g Greek yogurt or skyr (about 20 g), 150 g chicken breast (about 45 g), or a tin of tuna (about 25 g).`
      });
    } else if (base.length >= 5 && hit >= base.length - 2) {
      add({
        id: 'protein-good', severity: 'win', category: 'Protein', icon: '💪', priority: 44,
        title: `Protein target hit ${hit} of ${base.length} days`,
        detail: 'Great for keeping muscle and staying full in a deficit.',
        action: 'Keep it up. Your templates make this easy to repeat.'
      });
    }
    const avgF = mean(base.map(d => d.fats));
    if (avgF > s.fats + 15) {
      add({
        id: 'fat-high', severity: 'tip', category: 'Macros', icon: '🧈', priority: 47,
        title: `Fat is about ${n0(avgF - s.fats)} g/day over target`,
        detail: `Fat has 9 kcal per gram, so ${n0(avgF - s.fats)} g is about ${n0((avgF - s.fats) * 9)} kcal a day. Usually from oil, butter, cheese, nuts or sauces.`,
        action: 'Measure cooking oil with a spoon (1 tbsp is about 120 kcal), use spray oil, and pick lighter sauces.'
      });
    }
    const avgC = mean(base.map(d => d.carbs));
    if (avgC > s.carbs + 30) {
      add({
        id: 'carbs-high', severity: 'tip', category: 'Macros', icon: '🍞', priority: 43,
        title: `Carbs are about ${n0(avgC - s.carbs)} g/day over target`,
        detail: `Averaging ${n0(avgC)} g vs. ${s.carbs} g.`,
        action: 'Halve one carb portion a day (rice, bread, pasta) and fill the plate with vegetables instead. Keep carbs around workouts.'
      });
    }
  }

  // ---------------- Today ----------------
  if (isToday && today.logged) {
    const remK = s.calories - today.kcal;
    const remP = s.protein - today.protein;
    if (remK < 0) {
      add({
        id: 'today-over', severity: 'warn', category: 'Today', icon: '🚦', priority: 76,
        title: `${n0(-remK)} kcal over today’s target`,
        detail: 'It happens, and one day won’t change your trend.',
        action: 'Keep anything else today light (vegetables, lean protein). A 30-minute walk burns about 150 kcal. Tomorrow, go back to your normal plan rather than cutting harder.'
      });
    } else if (hour >= 15 && remP > 40) {
      const ratio = (remP * 4) / Math.max(remK, 1);
      add({
        id: 'today-protein', severity: 'tip', category: 'Today', icon: '🍗', priority: 68,
        title: `${n0(remP)} g protein left with ${n0(remK)} kcal`,
        detail: ratio > 0.6
          ? 'That needs very lean protein to fit your remaining calories.'
          : 'You have room for a normal protein-rich meal.',
        action: ratio > 0.6
          ? 'Pick very lean options: whey shake, chicken breast, white fish, egg whites, skyr or 0% Greek yogurt.'
          : 'Build the next meal around 150–200 g lean meat or fish (40–50 g protein) plus vegetables.',
        cta: { label: 'Ask AI for meal ideas', target: 'ai:meal' }
      });
    }
    if (hour >= 15 && today.water < s.water * 0.5 && w7.some(d => d.water > 0)) {
      add({
        id: 'today-water', severity: 'tip', category: 'Today', icon: '🚰', priority: 52,
        title: `Only ${n0(today.water)} ml water so far`,
        detail: `Under half of your ${n0(s.water)} ml target. Thirst is easily mistaken for hunger.`,
        action: 'Drink a 500 ml glass now and keep a bottle in sight for the rest of the day.'
      });
    }
  }

  // ---------------- Activity ----------------
  {
    const weekIdx = Math.floor(dayIdx / 7);
    const weekStart = addDays(s.startDate, weekIdx * 7);
    const dayInWeek = dayIdx - weekIdx * 7 + 1; // 1..7
    let total = 0;
    let strength = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(weekStart, i);
      if (d > refDate) break;
      const st = dayStats(state, d);
      total += st.workouts;
      strength += st.strength;
    }
    const left = 7 - dayInWeek;
    if (total >= 5) {
      add({
        id: 'workouts-done', severity: 'win', category: 'Activity', icon: '🏋️', priority: 40,
        title: `Weekly workout goal reached (${total}/5)`,
        detail: `${strength} strength and ${total - strength} cardio sessions this plan-week.`,
        action: 'Prioritise recovery: sleep and protein.'
      });
    } else if (dayInWeek >= 4 && (5 - total) > left + 1) {
      add({
        id: 'workouts-behind', severity: 'warn', category: 'Activity', icon: '🏃', priority: 60,
        title: `${total}/5 workouts with ${plural(left, 'day')} left this week`,
        detail: `Strength sessions so far: ${strength}/3. Strength training is what tells your body to keep muscle while you lose fat.`,
        action: strength < 3
          ? 'Prioritise the strength sessions. Even a 30-minute full-body workout counts. Swap cardio for brisk walks if time is short.'
          : 'Fit in a 30-minute brisk walk or Zone 2 session on the remaining days.'
      });
    }

    const stepDays = w7.filter(d => d.steps > 0);
    if (stepDays.length >= 3) {
      const avgS = mean(stepDays.map(d => d.steps));
      if (avgS < s.steps * 0.7) {
        add({
          id: 'steps-low', severity: 'warn', category: 'Activity', icon: '👟', priority: 64,
          title: `Steps average ${n0(avgS)} a day`,
          detail: `That’s ${Math.round((avgS / s.steps) * 100)}% of your ${n0(s.steps)} target. Daily movement burns more calories than most workouts.`,
          action: 'Add three 10-minute walks after meals (about 3,000 steps). They also help with blood sugar and cravings.'
        });
      } else if (avgS >= s.steps) {
        add({
          id: 'steps-good', severity: 'win', category: 'Activity', icon: '👟', priority: 38,
          title: `Averaging ${n0(avgS)} steps a day`,
          detail: 'You’re beating your step target.',
          action: 'Keep it up. This is one of the easiest ways to protect your deficit.'
        });
      }
    } else if (logged7.length >= 4 && w14.every(d => d.steps === 0)) {
      add({
        id: 'steps-untracked', severity: 'tip', category: 'Activity', icon: '📱', priority: 36,
        title: 'Steps aren’t being tracked',
        detail: 'Steps are a big, easy lever for fat loss, and they’re missing from your data.',
        action: 'Check your phone’s health app or watch each evening and enter the number (it takes 5 seconds).',
        cta: { label: 'Enter steps', target: 'focus:stepsInput' }
      });
    }
  }

  // ---------------- Sleep & habits ----------------
  {
    const sleepDays = w14.filter(d => d.sleep !== null && d.sleep > 0);
    if (sleepDays.length >= 3) {
      const avgSl = mean(sleepDays.map(d => d.sleep));
      if (avgSl < 6.5) {
        add({
          id: 'sleep-low', severity: 'warn', category: 'Sleep', icon: '😴', priority: 66,
          title: `Sleeping ${n1(avgSl)} h a night on average`,
          detail: 'Short sleep raises hunger hormones and cravings and lowers energy for training. It makes dieting much harder.',
          action: 'Protect the 9 PM work cut-off and aim to be asleep by 11 PM. Even 30 extra minutes helps.'
        });
      } else if (avgSl >= s.sleepTarget) {
        add({
          id: 'sleep-good', severity: 'win', category: 'Sleep', icon: '🛌', priority: 37,
          title: `Averaging ${n1(avgSl)} h of sleep`,
          detail: 'Good sleep makes hunger and cravings much easier to manage.',
          action: 'Keep the same evening routine.'
        });
      }
      const pairs = sleepDays.filter(d => d.kcal >= s.calories * 0.5);
      const short = pairs.filter(d => d.sleep < 7);
      const long = pairs.filter(d => d.sleep >= 7);
      if (short.length >= 3 && long.length >= 3) {
        const gap = mean(short.map(d => d.kcal)) - mean(long.map(d => d.kcal));
        if (gap >= 150) {
          add({
            id: 'sleep-hunger', severity: 'warn', category: 'Sleep', icon: '🔗', priority: 70,
            title: `Short-sleep days: +${n0(gap)} kcal eaten`,
            detail: `On days with under 7 h of sleep you averaged ${n0(mean(short.map(d => d.kcal)))} kcal, vs. ${n0(mean(long.map(d => d.kcal)))} on well-slept days.`,
            action: 'After a short night, plan a bigger high-protein breakfast and keep snacks out of reach. Better still, protect bedtime.'
          });
        }
      }
    }

    const habitDays = w7.filter(d => d.any);
    const habitsUsed = w14.some(d => d.habitCount > 0);
    if (habitDays.length >= 4 && habitsUsed) {
      const keys = [
        ['workCutoff', 'Stop work by 9 PM', 'Set a 9 PM alarm called “laptop closed”. Plan tomorrow’s top 3 tasks before shutting down.'],
        ['sleep11', 'Asleep by 11 PM', 'Start winding down at 10:15 PM: dim lights, phone charging outside the bedroom.'],
        ['noNapCaffeine', 'No late nap or caffeine', 'Switch to decaf or herbal tea after 2 PM. If you crash at 6 PM, take a 10-minute walk instead of a nap.']
      ];
      const rates = keys.map(([k, label, tip]) => ({ label, tip, rate: habitDays.filter(d => d.habits[k]).length / habitDays.length }));
      const avgRate = mean(rates.map(r => r.rate));
      const worst = rates.slice().sort((a, b) => a.rate - b.rate)[0];
      if (avgRate >= 0.8) {
        add({
          id: 'habits-good', severity: 'win', category: 'Habits', icon: '🌙', priority: 36,
          title: `Evening routine done ${Math.round(avgRate * 100)}% of the time`,
          detail: 'Your evening routine is solid, which helps recovery and prevents late cravings.',
          action: 'Keep going.'
        });
      } else if (worst.rate < 0.5) {
        add({
          id: 'habit-weak', severity: 'tip', category: 'Habits', icon: '🧭', priority: 54,
          title: `“${worst.label}” done ${Math.round(worst.rate * 100)}% of days`,
          detail: 'This is your weakest evening habit this week.',
          action: worst.tip
        });
      }
    }
  }

  // ---------------- Hydration ----------------
  {
    const tracked = w7.filter(d => d.any);
    const waterDays = tracked.filter(d => d.water > 0);
    if (waterDays.length >= 3) {
      const avgW = mean(waterDays.map(d => d.water));
      if (avgW < s.water * 0.7) {
        add({
          id: 'water-low', severity: 'tip', category: 'Hydration', icon: '💧', priority: 41,
          title: `Water averages ${n0(avgW)} ml a day`,
          detail: `That’s ${Math.round((avgW / s.water) * 100)}% of your ${n0(s.water)} ml target. Being well hydrated helps with appetite and training.`,
          action: 'Drink 500 ml with breakfast and keep a 1 L bottle at your desk: refill it twice.'
        });
      }
    }
  }

  // ---------------- Plan-level ----------------
  {
    const tPast = trendAt(trendPts, addDays(refDate, -14));
    if (tNow && tPast && logged14.length >= 10) {
      const span = diffDays(tPast.dateStr, tNow.dateStr);
      const complete = logged14.filter(d => d.kcal >= s.calories * 0.5);
      if (span >= 10 && complete.length >= 8) {
        const perDay = (tPast.trend - tNow.trend) / span; // kg lost per day
        const maint = mean(complete.map(d => d.kcal)) + perDay * KCAL_PER_KG;
        if (maint > 1200 && maint < 5000) {
          add({
            id: 'maintenance', severity: 'tip', category: 'Plan', icon: '🧮', priority: 39,
            title: `Estimated maintenance: about ${n0(Math.round(maint / 50) * 50)} kcal`,
            detail: `Based on your logged intake and trend over ${span} days, your real daily deficit is about ${n0(Math.max(0, maint - s.calories))} kcal at your ${n0(s.calories)} kcal target. This estimate is only as accurate as your logging.`,
            action: 'Use this number when you plan the phase after your diet, or if you need to adjust your target.'
          });
        }
      }
    }
    if (daysLeft >= 0 && daysLeft <= 7) {
      add({
        id: 'plan-ending', severity: 'tip', category: 'Plan', icon: '🏁', priority: 63,
        title: daysLeft === 0 ? 'Last day of your 90-day plan' : `${plural(daysLeft, 'day')} left in your plan`,
        detail: 'How you finish matters: going straight back to old eating habits is the most common cause of regain.',
        action: 'Plan a 2–4 week “reverse”: add about 150 kcal a week until your weight is stable, keep protein high and keep weighing in.'
      });
    }
  }

  return finish(out);
}

function finish(list) {
  return list.sort((a, b) => (SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]) || (b.priority - a.priority));
}
