// Food search via Open Food Facts (free, no API key, CORS-enabled).
// Data © Open Food Facts contributors, licensed under ODbL.

const FIELDS = 'code,product_name,product_name_en,generic_name,brands,nutriments,serving_quantity,serving_size';
const cache = new Map();

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalize(p) {
  if (!p) return null;
  const n = p.nutriments || {};
  let kcal = toNum(n['energy-kcal_100g']);
  if (kcal === null) {
    const kj = toNum(n['energy-kj_100g'] ?? n.energy_100g);
    if (kj !== null) kcal = kj / 4.184;
  }
  if (kcal === null || kcal < 0 || kcal > 950) return null;
  const name = String(p.product_name || p.product_name_en || p.generic_name || '').trim();
  if (!name) return null;
  const brandsRaw = Array.isArray(p.brands) ? p.brands.join(',') : String(p.brands || '');
  const servingG = toNum(p.serving_quantity);
  return {
    id: String(p.code || name),
    name,
    brand: brandsRaw.split(',')[0].trim(),
    per100: {
      calories: kcal,
      protein: toNum(n.proteins_100g) || 0,
      carbs: toNum(n.carbohydrates_100g) || 0,
      fats: toNum(n.fat_100g) || 0
    },
    servingG: servingG && servingG > 0 && servingG < 2000 ? servingG : null,
    servingLabel: String(p.serving_size || '')
  };
}

async function fetchJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function searchFoods(query) {
  const q = query.trim();
  if (!q) return [];
  const key = q.toLowerCase();
  if (cache.has(key)) return cache.get(key);

  const enc = encodeURIComponent(q);
  let results = [];
  let lastError = null;

  // 1) Fast search service
  try {
    const j = await fetchJson(`https://search.openfoodfacts.org/search?q=${enc}&page_size=24&fields=${FIELDS}`, 7000);
    results = (j.hits || []).map(normalize).filter(Boolean);
  } catch (err) {
    lastError = err;
  }

  // 2) Classic search as a fallback
  if (results.length < 3) {
    try {
      const j = await fetchJson(
        `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${enc}&search_simple=1&action=process&json=1&page_size=24&fields=${FIELDS}`,
        15000
      );
      results = results.concat((j.products || []).map(normalize).filter(Boolean));
    } catch (err) {
      lastError = err;
    }
  }

  if (!results.length && lastError) throw lastError;

  const seen = new Set();
  results = results.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true))).slice(0, 20);
  cache.set(key, results);
  return results;
}

const round1 = v => Math.round(v * 10) / 10;

export function scaleFood(food, grams) {
  const f = (Number(grams) || 0) / 100;
  return {
    calories: Math.round(food.per100.calories * f),
    protein: round1(food.per100.protein * f),
    carbs: round1(food.per100.carbs * f),
    fats: round1(food.per100.fats * f)
  };
}
