// Input validation, dietary-restriction filtering and macro math for meal discovery.

export const GOALS = ['general', 'build_muscle', 'cut_weight', 'endurance', 'maintain'];

const MEAT = ['chicken', 'beef', 'pork', 'bacon', 'ham', 'sausage', 'turkey', 'lamb', 'veal', 'duck', 'steak',
  'mince', 'jerky', 'salami', 'pepperoni', 'prosciutto', 'pancetta', 'chorizo', 'venison', 'bison', 'brisket',
  'ribs', 'meatball', 'hot dog', 'gelatin', 'lard', 'goat', 'oxtail', 'liver'];
const FISH = ['fish', 'salmon', 'tuna', 'cod', 'tilapia', 'trout', 'halibut', 'sardine', 'anchovy', 'anchovies',
  'mackerel', 'haddock', 'snapper', 'sea bass', 'mahi', 'herring', 'catfish', 'fish sauce', 'worcestershire'];
const SHELLFISH = ['shrimp', 'prawn', 'crab', 'lobster', 'scallop', 'clam', 'mussel', 'oyster', 'squid',
  'calamari', 'crawfish', 'crayfish', 'octopus', 'shellfish'];
const DAIRY = ['milk', 'cheese', 'butter', 'yogurt', 'yoghurt', 'cream', 'whey', 'casein', 'ghee', 'kefir',
  'paneer', 'ricotta', 'mozzarella', 'parmesan', 'cheddar', 'feta', 'mascarpone', 'custard'];
const EGGS = ['egg', 'mayonnaise', 'mayo', 'meringue', 'aioli'];
const GLUTEN = ['wheat', 'flour', 'bread', 'pasta', 'noodle', 'couscous', 'barley', 'rye', 'bulgur', 'seitan',
  'farro', 'semolina', 'spelt', 'breadcrumb', 'tortilla', 'pita', 'bagel', 'cracker', 'soy sauce', 'beer',
  'malt', 'orzo', 'udon', 'ramen'];
const SOY = ['soy', 'soya', 'tofu', 'tempeh', 'edamame', 'miso', 'soybean'];
const PEANUT = ['peanut', 'groundnut'];
const TREE_NUTS = ['almond', 'walnut', 'cashew', 'pecan', 'pistachio', 'hazelnut', 'macadamia', 'brazil nut',
  'pine nut', 'chestnut', 'nut butter', 'mixed nuts', 'praline', 'marzipan'];
const PORK = ['pork', 'bacon', 'ham', 'prosciutto', 'pancetta', 'lard', 'chorizo', 'salami', 'pepperoni',
  'gelatin', 'hot dog', 'ribs'];
const ALCOHOL = ['wine', 'beer', 'rum', 'vodka', 'whiskey', 'whisky', 'bourbon', 'sake', 'mirin', 'liqueur',
  'brandy', 'champagne'];

const PLANT_DAIRY = /\b(coconut|almond|oat|soy|rice|cashew|hemp|pea|plant|nut|peanut|sunflower|seed|cocoa|shea)[ -](based )?(milk|butter|cream|yogurt|yoghurt|cheese)\b/g;
const GF_OK = /\b(gluten[ -]free|rice noodles?|rice flour|corn tortillas?|almond flour|coconut flour|chickpea flour|buckwheat|tamari)\b/g;

// Each restriction: words to look for, plus an optional pattern of safe phrases to ignore first.
const SETS = {
  vegetarian: { words: [...MEAT, ...FISH, ...SHELLFISH] },
  vegan: { words: [...MEAT, ...FISH, ...SHELLFISH, ...DAIRY, ...EGGS, 'honey'], strip: PLANT_DAIRY },
  pescatarian: { words: MEAT },
  halal: { words: [...PORK, ...ALCOHOL] },
  kosher: { words: [...PORK, ...SHELLFISH] },
  gluten_free: { words: GLUTEN, strip: GF_OK },
  dairy_free: { words: DAIRY, strip: PLANT_DAIRY },
  nut_free: { words: [...TREE_NUTS, ...PEANUT] },
  peanut_free: { words: PEANUT },
  shellfish_free: { words: SHELLFISH },
  fish_free: { words: FISH },
  egg_free: { words: EGGS },
  soy_free: { words: SOY },
};
export const RESTRICTION_KEYS = Object.keys(SETS);

const rxCache = new Map();
function wordRx(w) {
  if (!rxCache.has(w)) rxCache.set(w, new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(es|s)?\\b`));
  return rxCache.get(w);
}
const clean = (s) => String(s).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
const find = (text, words) => words.find((w) => wordRx(w).test(text));

// Returns a reason string if the ingredient breaks a restriction, otherwise null.
export function ingredientProblem(name, restrictions, customTerms = []) {
  const text = clean(name);
  for (const key of restrictions) {
    const set = SETS[key];
    if (!set) continue;
    const t = set.strip ? text.replace(set.strip, ' ') : text;
    const hit = find(t, set.words);
    if (hit) return `${key}: ${hit}`;
  }
  const custom = find(text, customTerms);
  if (custom) return `avoid: ${custom}`;
  return null;
}

export function mealProblem(meal, restrictions, customTerms = []) {
  for (const ing of meal.ingredients) {
    const p = ingredientProblem(ing.name, restrictions, customTerms);
    if (p) return p;
  }
  if (restrictions.includes('kosher')) { // no mixing meat and dairy
    const names = meal.ingredients.map((i) => clean(i.name));
    const meat = names.some((n) => find(n, MEAT));
    const dairy = names.some((n) => find(n.replace(PLANT_DAIRY, ' '), DAIRY));
    if (meat && dairy) return 'kosher: meat with dairy';
  }
  return null;
}

// ---------- input ----------
const stripCtl = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

function splitList(value, maxItems, maxLen) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[\n,;]+/);
  const out = [];
  for (const p of parts) {
    const t = stripCtl(typeof p === 'string' ? p : '').slice(0, maxLen);
    if (t.length >= 2 && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= maxItems) break;
  }
  return out;
}

const num = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) ? Number(v) : NaN;

export function parseInput(body) {
  const b = body && typeof body === 'object' ? body : {};
  const p = num(b.protein), c = num(b.carbs), f = num(b.fat);
  for (const [label, v, max] of [['Protein', p, 250], ['Carbs', c, 500], ['Fat', f, 200]]) {
    if (!Number.isFinite(v) || v < 0 || v > max) return { ok: false, error: `${label} must be a number from 0 to ${max} grams.` };
  }
  const kcal = 4 * p + 4 * c + 9 * f;
  if (kcal < 150 || kcal > 2000) return { ok: false, error: 'Your target should come to between 150 and 2,000 calories per meal.' };

  const meals = Number.isInteger(Number(b.meals)) ? Number(b.meals) : 3;
  if (meals < 1 || meals > 5) return { ok: false, error: 'Choose between 1 and 5 meals.' };

  const goal = GOALS.includes(b.goal) ? b.goal : 'general';
  const restrictions = (Array.isArray(b.restrictions) ? b.restrictions : []).filter((r) => RESTRICTION_KEYS.includes(r));
  const avoidList = splitList(b.avoid, 15, 40);
  const dislikeList = splitList(b.dislikes, 15, 40);
  const avoid = avoidList.join(', ');
  const dislikes = dislikeList.join(', ');
  const MAX_INGREDIENTS = 80;
  const ingredients = splitList(b.ingredients, 1000, 60);
  if (ingredients.length < 2) return { ok: false, error: 'List at least two ingredients you have on hand.' };
  if (ingredients.length > MAX_INGREDIENTS) {
    return { ok: false, error: `You listed ${ingredients.length} ingredients. Please keep it to ${MAX_INGREDIENTS} or fewer by choosing the ones you most want to cook with.` };
  }

  const customTerms = [...avoidList, ...dislikeList].map((t) => clean(t)).filter((t) => t.length >= 3);

  return {
    ok: true,
    value: {
      target: { protein_g: Math.round(p), carbs_g: Math.round(c), fat_g: Math.round(f), calories: Math.round(kcal) },
      meals, goal, restrictions, avoid, dislikes, ingredients,
      staples_ok: b.staples !== false, customTerms,
    },
  };
}

// ---------- model output ----------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : 0));
const str = (v, max) => (typeof v === 'string' ? stripCtl(v).slice(0, max) : '');

export function normalizeMeals(raw, input) {
  const list = Array.isArray(raw?.meals) ? raw.meals : [];
  const meals = [];
  let removed = 0;
  for (const m of list) {
    const ingredients = (Array.isArray(m?.ingredients) ? m.ingredients : []).slice(0, 20).map((i) => ({
      name: str(i?.name, 80),
      amount: str(i?.amount, 30) || (Number(i?.grams) > 0 ? `${Math.round(Number(i.grams))} g` : ''),
      have: i?.have === true,
      protein: clamp(i?.protein_g, 0, 500), carbs: clamp(i?.carbs_g, 0, 500), fat: clamp(i?.fat_g, 0, 500),
    })).filter((i) => i.name);
    const name = str(m?.name, 80);
    if (!name || ingredients.length === 0) continue;

    if (mealProblem({ ingredients }, input.restrictions, input.customTerms)) { removed++; continue; }

    // Totals are summed here from the per-ingredient numbers, not taken from the model's own totals.
    const protein = Math.round(ingredients.reduce((s, i) => s + i.protein, 0));
    const carbs = Math.round(ingredients.reduce((s, i) => s + i.carbs, 0));
    const fat = Math.round(ingredients.reduce((s, i) => s + i.fat, 0));
    const calories = 4 * protein + 4 * carbs + 9 * fat;
    if (calories < 50) continue;

    const t = input.target;
    const close = (got, want) => want === 0 || Math.abs(got - want) <= Math.max(0.15 * want, 4);
    meals.push({
      name,
      summary: str(m?.summary, 200),
      time_minutes: Number.isFinite(Number(m?.time_minutes)) && Number(m.time_minutes) > 0 ? Math.min(240, Math.round(Number(m.time_minutes))) : null,
      ingredients: ingredients.map(({ name: n, amount, have }) => ({ name: n, amount, have })),
      steps: (Array.isArray(m?.steps) ? m.steps : []).map((s) => str(s, 300)).filter(Boolean).slice(0, 10),
      macros: { protein, carbs, fat, calories },
      onTarget: close(protein, t.protein_g) && close(carbs, t.carbs_g) && close(fat, t.fat_g),
    });
  }
  return { meals: meals.slice(0, input.meals), removed };
}

// ---------- saved settings (stored per account) ----------
// Keeps only known fields with sane values; anything else is dropped.
export function sanitizePrefs(body) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  for (const [key, max] of [['protein', 250], ['carbs', 500], ['fat', 200]]) {
    const v = num(b[key]);
    if (Number.isFinite(v) && v >= 0 && v <= max) out[key] = Math.round(v);
  }
  const meals = Number(b.meals);
  if (Number.isInteger(meals) && meals >= 1 && meals <= 5) out.meals = meals;
  if (GOALS.includes(b.goal)) out.goal = b.goal;
  if (typeof b.staples === 'boolean') out.staples = b.staples;
  if (Array.isArray(b.restrictions)) out.restrictions = [...new Set(b.restrictions.filter((r) => RESTRICTION_KEYS.includes(r)))];
  for (const key of ['avoid', 'dislikes']) {
    if (typeof b[key] === 'string') out[key] = b[key].replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').slice(0, 300);
  }
  return out;
}
