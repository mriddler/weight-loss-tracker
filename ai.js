// "Ask AI": builds a compact summary of your data and opens it in your own AI app.
// Nothing is sent by this page; you review it and press send in Claude/ChatGPT/Gemini.
import { addDays, diffDays, formatHumanDate } from './dates.js';
import { mealTotals, getEndDateStr } from './state.js';

export const AI_PRESETS = {
  weekly: {
    label: 'Weekly review',
    question: 'Review my last 2 weeks. What is going well, and what are the 3 most important, specific changes I should make next week? Use my numbers.'
  },
  meal: {
    label: 'What to eat now',
    question: 'Suggest 3 simple meal or snack ideas for the rest of today that fit my remaining calories and protein. Give approximate kcal and protein for each.'
  },
  stall: {
    label: 'Why am I stuck?',
    question: 'My progress feels slow. Look at my data and tell me the most likely reasons, ranked, and exactly what to change.'
  },
  plan: {
    label: 'Adjust my plan',
    question: 'Based on my actual rate of loss and intake, should I change my calorie, macro or step targets? Estimate my maintenance calories and explain briefly.'
  },
  custom: { label: 'My own question', question: '' }
};

export const AI_PROVIDERS = {
  claude: { label: 'Claude', url: q => `https://claude.ai/new?q=${encodeURIComponent(q)}`, prefill: true },
  chatgpt: { label: 'ChatGPT', url: q => `https://chatgpt.com/?q=${encodeURIComponent(q)}`, prefill: true },
  gemini: { label: 'Gemini', url: () => 'https://gemini.google.com/app', prefill: false }
};

const MAX_URL = 7000;
const fmt = v => (Math.round(Number(v) * 10) / 10).toString();

function dayLine(state, d) {
  const log = state.logs[d];
  if (!log) return `${d} | not logged`;
  const t = mealTotals(log);
  const w = log.weight !== null && log.weight !== undefined ? `${fmt(log.weight)}kg` : '-';
  const workouts = (log.workouts || []).map(x => `${x.type} ${x.mins}m`).join('+') || '-';
  const habits = Object.values(log.habits || {}).filter(Boolean).length;
  const sleep = log.sleepHours !== null && log.sleepHours !== undefined ? `${log.sleepHours}h` : '-';
  const food = t.calories > 0 ? `${Math.round(t.calories)}kcal P${Math.round(t.protein)} C${Math.round(t.carbs)} F${Math.round(t.fats)}` : 'no food logged';
  return `${d} | ${w} | ${food} | steps ${log.steps || 0} | water ${log.water || 0}ml | sleep ${sleep} | ${workouts} | habits ${habits}/3`;
}

/**
 * Build the text that is handed to the AI app.
 * ctx: { state, refDate, todayStr, trendPts, forecast, insights, question, days, includeMeals }
 */
export function buildPrompt(ctx) {
  const { state, refDate, todayStr, trendPts, forecast, insights } = ctx;
  const s = state.settings;
  const days = ctx.days || 14;
  const includeMeals = ctx.includeMeals !== false;
  const dayNum = diffDays(s.startDate, refDate) + 1;
  const trend = trendPts.filter(p => p.dateStr <= refDate).pop();
  const lines = [];

  lines.push('You are my supportive, evidence-based nutrition and fat-loss coach. Be concise and practical, use my numbers, and give specific actions. If you need more info (age, height, sex, activity), ask me.');
  lines.push('');
  lines.push('MY PLAN');
  lines.push(`- ${s.totalDays}-day cut: ${fmt(s.startWeight)} kg → ${fmt(s.targetWeight)} kg (${s.startDate} to ${getEndDateStr()}). ${refDate === todayStr ? 'Today' : 'Selected day'} is day ${dayNum} (${formatHumanDate(refDate, true)}).`);
  lines.push(`- Daily targets: ${s.calories} kcal, protein ${s.protein} g, carbs ${s.carbs} g, fat ${s.fats} g, ${s.steps} steps, ${s.water} ml water, ${s.sleepTarget} h sleep.`);
  lines.push('- Weekly: 3 strength + 2 cardio workouts. Evening habits: stop work by 9 PM, asleep by 11 PM, no late nap/caffeine after 2 PM.');
  lines.push('');
  lines.push('PROGRESS');
  if (trend) {
    lines.push(`- Trend weight (smoothed): ${fmt(trend.trend)} kg; last weigh-in ${fmt(trend.weight)} kg on ${trend.dateStr}.`);
  } else {
    lines.push('- No weigh-ins yet.');
  }
  if (forecast && forecast.weeklyRate !== undefined) lines.push(`- Recent rate: ${forecast.weeklyRate.toFixed(2)} kg/week.`);
  if (forecast && forecast.status === 'ok') lines.push(`- Predicted goal date: ${forecast.goalDate} (${forecast.daysVsPlan >= 0 ? `${forecast.daysVsPlan} days ahead of` : `${-forecast.daysVsPlan} days behind`} plan).`);
  lines.push('');
  lines.push(`LAST ${days} DAYS (date | weight | food | steps | water | sleep | workouts | habits)`);
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(refDate, -i);
    if (d < s.startDate) continue;
    lines.push(dayLine(state, d));
  }
  if (includeMeals) {
    const meals = (state.logs[refDate] && state.logs[refDate].meals) || [];
    lines.push('');
    lines.push(`MEALS ON ${refDate}${refDate === todayStr ? ' (today, so far)' : ''}`);
    if (meals.length) {
      meals.forEach(m => lines.push(`- ${m.window}: ${m.name} — ${Math.round(m.calories)} kcal, P${fmt(m.protein)} C${fmt(m.carbs)} F${fmt(m.fats)}`));
      const t = mealTotals(state.logs[refDate]);
      lines.push(`- Remaining: ${Math.round(s.calories - t.calories)} kcal, ${Math.round(s.protein - t.protein)} g protein.`);
    } else {
      lines.push('- Nothing logged yet.');
    }
  }
  if (insights && insights.length) {
    lines.push('');
    lines.push('MY TRACKER FLAGGED');
    insights.slice(0, 6).forEach(i => lines.push(`- ${i.title}`));
  }
  lines.push('');
  lines.push(`MY QUESTION: ${ctx.question || AI_PRESETS.weekly.question}`);
  return lines.join('\n');
}

/** Shrink the prompt until the pre-filled link fits comfortably in a URL. */
export function buildPromptForUrl(ctx, provider) {
  const p = AI_PROVIDERS[provider];
  const attempts = [
    { days: 14, includeMeals: true },
    { days: 10, includeMeals: true },
    { days: 7, includeMeals: true },
    { days: 7, includeMeals: false }
  ];
  let text = '';
  for (const a of attempts) {
    text = buildPrompt({ ...ctx, ...a });
    if (!p.prefill || p.url(text).length <= MAX_URL) return { text, fits: true };
  }
  return { text, fits: false };
}

/**
 * Copy the prompt and open the AI app. Must be called directly from a click handler,
 * so the browser allows the new tab and clipboard access.
 */
export function openInAI(provider, fullText, urlText, fits) {
  const p = AI_PROVIDERS[provider];
  // Copy synchronously first: once the new tab opens, this page loses focus
  // and the async clipboard API may be refused.
  const copied = copyText(fullText);
  const url = p.prefill && fits ? p.url(urlText) : (p.prefill ? p.url('').replace(/[?&]q=$/, '') : p.url());
  window.open(url, '_blank', 'noopener');
  return copied;
}

/** Copy text; returns true if it worked. Works on iOS Safari too. */
export function copyText(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.fontSize = '16px'; // avoids zoom on iOS
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (ok) return true;
  } catch { /* fall through */ }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
      return true;
    }
  } catch { /* ignore */ }
  return false;
}
