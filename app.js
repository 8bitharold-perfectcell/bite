/* Bite — standalone calorie tracker. All data stays on this device. */
'use strict';
(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const key = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const r0 = n => Math.round(+n || 0);
const r1 = n => Math.round((+n || 0) * 10) / 10;
const APP_VERSION = '18';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmt = n => n >= 100 ? r0(n).toLocaleString() : n >= 10 ? String(r0(n)) : String(r1(n));
const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
const NUT = ['kcal','p','c','f','fib','sfat','na','k','ca','fe','mg','vd','vc','b12','fol'];
const MICRO = [
  {k:'fib',n:'Fiber',u:'g'},{k:'k',n:'Potassium',u:'mg'},{k:'ca',n:'Calcium',u:'mg'},{k:'fe',n:'Iron',u:'mg'},
  {k:'mg',n:'Magnesium',u:'mg'},{k:'vd',n:'Vitamin D',u:'mcg'},{k:'vc',n:'Vitamin C',u:'mg'},{k:'b12',n:'Vitamin B12',u:'mcg'},
  {k:'fol',n:'Folate',u:'mcg'},{k:'na',n:'Sodium',u:'mg',max:1},{k:'sfat',n:'Saturated fat',u:'g',max:1}];
const MK = MICRO.map(m => m.k);
const SOURCES = {
  fib:['beans, lentils, oats, raspberries, chia seeds, broccoli, whole-grain bread'],
  k:['potatoes, beans, bananas, yogurt, spinach, avocado, salmon','potatoes, beans, bananas, soy milk, spinach, avocado'],
  ca:['milk, yogurt, cheese, canned sardines or salmon with bones, calcium-set tofu','calcium-set tofu, fortified soy or oat milk, kale, bok choy, almonds, tahini'],
  fe:['lean beef, chicken thighs, lentils, spinach, fortified cereal. Eat with vitamin C (peppers, citrus) to absorb more','lentils, chickpeas, tofu, pumpkin seeds, fortified cereal. Eat with vitamin C (peppers, citrus) to absorb more'],
  mg:['pumpkin seeds, almonds, cashews, spinach, black beans, dark chocolate'],
  vd:['salmon, trout, sardines, eggs, fortified milk. Food alone rarely covers vitamin D, so ask your doctor whether a supplement makes sense','fortified plant milk, UV-exposed mushrooms. Food alone rarely covers vitamin D, so ask your doctor whether a supplement makes sense'],
  vc:['bell peppers, oranges, kiwi, strawberries, broccoli'],
  b12:['fish, eggs, dairy, meat, fortified cereal','fortified plant milk and nutritional yeast. Vegans generally need a B12 supplement, so check with your doctor'],
  fol:['leafy greens, lentils, asparagus, avocado, fortified grains'],
  na:['Biggest sources: restaurant meals, deli meats, soups, sauces, bread. Check labels and cook more at home'],
  sfat:['Swap butter for olive oil, fatty or processed meat for poultry, fish or beans, and full-fat dairy for lower-fat']};
const CONDS = [
  ['t2d','Type 2 diabetes or prediabetes'],['t1d','Type 1 diabetes'],['htn','High blood pressure'],
  ['chol','High cholesterol or heart disease'],['ckd','Kidney disease (not on dialysis)'],['dial','Kidney disease on dialysis'],
  ['masld','Fatty liver disease'],['pcos','PCOS'],['ibs','IBS'],['celiac','Celiac disease'],['gout','Gout'],
  ['hypo','Underactive thyroid'],['osteo','Osteoporosis or osteopenia'],['anemia','Iron-deficiency anemia'],
  ['lowd','Low vitamin D'],['lowb12','Low vitamin B12']];
const AVOID = [['dairy','Dairy / lactose'],['gluten','Gluten / wheat'],['egg','Eggs'],['nut','Peanuts and tree nuts'],['soy','Soy'],['fish','Fish'],['shellfish','Shellfish']];

// ---------------------------------------------------------------- storage
const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('bite.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bite.' + k, JSON.stringify(v)); } catch { toast('Storage is full. Copy a backup in Settings.'); } }
};
const S = {
  goals: ls.get('goals', {kcal:2200,p:140,c:230,f:75,water:8}),
  profile: ls.get('profile', null), plan: ls.get('plan', null),
  entries: ls.get('entries', []), water: ls.get('water', {}), myFoods: ls.get('myFoods', []), myRecipes: ls.get('myRecipes', []),
  favs: ls.get('favs', []), rswaps: ls.get('rswaps', {}), dismissed: ls.get('dismissed', {}),
  avoid: ls.get('avoid', []), usdaKey: ls.get('usdaKey', ''), geminiKey: ls.get('geminiKey', ''), uses: ls.get('uses', {}),
  week: ls.get('week', []), made: ls.get('made', []), nope: ls.get('nope', []), groc: {done: {}, extra: [], gone: {}, ...ls.get('groc', {})},
};
function save(...keys) { (keys.length ? keys : Object.keys(S)).forEach(k => ls.set(k, S[k])); }

// ---------------------------------------------------------------- food bank
let BANK = [], BASE_RECIPES = [], RECIPES = [], SWAPS = {}, KEYWORDS = [];
function syncRecipes() { RECIPES = [...(S.myRecipes || []), ...BASE_RECIPES]; nutrCache.clear(); featCache.clear(); }
const today = () => key(new Date());
let lastToday = today();
let day = new Date();

function unitsFrom(portions, per) {
  if (per === 'item') return portions.map(([l]) => [l.replace(/^1\s+/, ''), null]);
  const out = [], seen = new Set();
  for (const [label, g] of portions) {
    if (!g || /guideline|cubic|linear|surface|school/i.test(label)) continue;
    const m = label.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*(.*)$/);
    let amt = 1, rest = label;
    if (m) {
      const s = m[1].trim();
      if (s.includes(' ')) { const [w, fr] = s.split(/\s+/); amt = +w + fr.split('/').reduce((a, b) => a / b); }
      else amt = s.includes('/') ? s.split('/').reduce((a, b) => a / b) : +s;
      rest = m[2] || 'serving';
    }
    if (!amt) continue;
    const per1 = Math.round(g / amt * 10) / 10;
    const lbl = rest.trim();
    if (seen.has(lbl.toLowerCase())) continue;
    seen.add(lbl.toLowerCase());
    out.push([lbl, per1]);
  }
  out.push(['g', 1]); if (!seen.has('oz')) out.push(['oz', 28.35]);
  return out;
}
function bankFood(i) {
  const row = BANK[i];
  if (!row) return null;
  const per = row[1] === 'chain' ? 'item' : '100g';
  return {id: 'b' + i, name: row[0], src: row[1], cat: row[2], v: row.slice(3, 3 + NUT.length), per, units: unitsFrom(row[3 + NUT.length], per)};
}
function getFood(id) {
  if (!id) return null;
  if (id[0] === 'b') return bankFood(+id.slice(1));
  return S.myFoods.find(f => f.id === id) || null;
}
// nutrients for an amount of a unit
function calc(food, amt, ui) {
  const u = food.units[ui] || food.units[0];
  const mult = food.per === 'item' ? amt : amt * u[1] / 100;
  const o = {g: food.per === 'item' ? null : amt * u[1]};
  NUT.forEach((k, j) => o[k] = food.v[j] == null ? null : food.v[j] * mult);
  return o;
}
const gIdx = f => f.units.findIndex(u => u[0] === 'g');
const srcLabel = s => ({found:'USDA Foundation', fndds:'USDA FNDDS', sr:'USDA SR Legacy', chain:'Restaurant', brand:'Brand', label:'Product label', custom:'My food', meal:'Saved meal', off:'Open Food Facts', usda:'USDA Branded', ai:'AI estimate'}[s] || '');

// ---------------------------------------------------------------- search
let IDX = [];
const SYN = {fries:'french fries', oj:'orange juice', pb:'peanut butter', pbj:'peanut butter and jelly', 'two percent':'2%', 'one percent':'1%', mcdonalds:"mcdonald's", mcds:"mcdonald's", chickfila:'chick-fil-a', 'chick fil a':'chick-fil-a', soda:'soft drink', pop:'soft drink', coke:'cola', 'diet coke':'cola diet', 'coke zero':'cola diet', sprite:'soft drink fruit flavored', pepsi:'cola', 'diet pepsi':'cola diet', tater:'potato', yoghurt:'yogurt', donut:'doughnut', bbq:'barbecue', hamburger:'hamburger'};
const STOP = new Set(['a','an','the','of','with','and','some','my','i','had','ate','for','in','on','to','plus','little','bit','piece','pieces','from','at','size','sized','order','ordered','got','get','serving','servings','portion']);
const tokz = s => s.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9%]+/).filter(Boolean);
const GENERIC = /^(fish|soft drink|beverages|crustaceans|mollusks|cereals ready-to-eat|candies|spices|game meat|alcoholic beverage)$/i;
const DRIED = new Set(['dried','dehydrated','powder','dry','freeze','flour','frozen','canned','concentrate','unprepared','uncooked','unbaked','dough','mix','refrigerated']);
const PRODUCE = /fruit|vegetable|banana|apple|citrus|berr|melon|grape|peach|pear|tomato|lettuce|potato|onion|pepper/i;
const BRAND_ALIASES = {strips:['fingers','tenders'], tenders:['fingers','strips'], fingers:['strips','tenders'], tendies:['tenders','strips','fingers'], chunks:['bites','nuggets'], bites:['chunks','nuggets'], nuggets:['bites','chunks'], nugs:['nuggets','bites','chunks'], filets:['fillets'], fillets:['filets'], tortillas:['wraps'], tortilla:['wrap']};
function buildIndex() {
  IDX = BANK.map(r => {
    const n = r[0].toLowerCase(), parts = n.split(',');
    let t = tokz(n), seg = tokz(parts[0]).length;
    // restaurant items: match on the item name first, then the chain name
    let chainT = null;
    if (r[1] === 'chain') { const chain = tokz(parts[0]), item = tokz(parts.slice(1).join(' ')); t = [...item, ...chain]; seg = item.length; chainT = chain; }
    // branded products: brand name is the core segment (don't penalize long descriptive subtitles)
    else if (r[1] === 'brand') { seg = Math.min(2, t.length); }
    // "Fish, salmon, ..." / "Soft drink, cola": the useful word is the second one
    else if (GENERIC.test(parts[0].trim()) && parts.length > 1) { const g = tokz(parts[0]), rest = tokz(parts.slice(1).join(' ')); t = [...rest, ...g]; seg = tokz(parts[1]).length; }
    const baseLen = t.length;
    const extra = [];
    for (const w of t) if (BRAND_ALIASES[w]) BRAND_ALIASES[w].forEach(a => { if (!t.includes(a) && !extra.includes(a)) extra.push(a); });
    if (extra.length) t = [...t, ...extra];
    let bonus = 0;
    if (t.includes('raw') && PRODUCE.test(r[2] + ' ' + parts[0])) bonus += .8;
    if (t.includes('nfs') || t.includes('ns') || t.includes('plain')) bonus += .8;
    if (r[1] !== 'chain' && !(r[3 + NUT.length]?.length)) bonus -= .25;
    const odd = t.filter(w => DRIED.has(w));
    return {t, seg, len: baseLen, src: r[1], bonus, chainT, odd};
  });
}
function qTokens(q) {
  q = ' ' + q.toLowerCase() + ' ';
  for (const [a, b] of Object.entries(SYN)) q = q.replace(new RegExp('\\b' + a.replace(/ /g, '\\s+') + '\\b', 'g'), b);
  return tokz(q).filter(t => !STOP.has(t));
}
function tokMatch(qt, nt) {
  if (nt.startsWith(qt)) return true;
  if (qt.length > 3) {
    if (qt.endsWith('s') && nt.startsWith(qt.slice(0, -1))) return true;
    if (qt.endsWith('ies') && nt.startsWith(qt.slice(0, -3) + 'y')) return true;
    const b = qt.replace(/(es|s)$/, '');
    if (b.length > 2 && nt.startsWith(b)) return true;
  }
  return false;
}
const sing = w => w.replace(/(ies)$/, 'y').replace(/(sh|ch|x|z|ss|o)es$/, '$1').replace(/s$/, '');
function scoreTokens(qt, t, seg) {
  let sc = 0; const used = new Set();
  for (const q of qt) {
    let best = -1;
    for (let j = 0; j < t.length; j++) if (tokMatch(q, t[j])) { best = j; break; }
    if (best < 0) return null;
    used.add(best);
    sc += best === 0 ? 3 : best < seg ? 2 : 1;
    if (t[best] === q || t[best] + 's' === q || q + 's' === t[best] || sing(t[best]) === sing(q)) sc += 0.6; else sc -= 0.8;
  }
  // words in the core name (before the first comma) that weren't asked for
  for (let j = 0; j < Math.min(seg, t.length); j++) if (!used.has(j)) sc -= 1.2;
  return sc;
}
const SRCB = {found: 0, fndds: .6, sr: 0, brand: .4, chain: -1.2}; // FNDDS has the most complete vitamins and portions
function search(q, filter = 'all', limit = 40) {
  const qt = qTokens(q);
  const out = [];
  if (filter !== 'chain' && filter !== 'brand' && filter !== 'all-bank') {
    for (const f of S.myFoods) {
      const sc = qt.length ? scoreTokens(qt, tokz(f.name), 99) : 1;
      if (sc != null) out.push({id: f.id, sc: sc + 2 + Math.min(S.uses[f.id] || 0, 5)});
    }
  }
  if (filter === 'mine') return out.sort((a, b) => b.sc - a.sc).slice(0, limit);
  if (!qt.length && filter !== 'brand' && filter !== 'chain') return out.slice(0, limit);
  const wantChain = filter === 'chain', wantBrand = filter === 'brand';
  for (let i = 0; i < IDX.length; i++) {
    const x = IDX[i];
    if (wantChain && x.src !== 'chain') continue;
    if (wantBrand && x.src !== 'brand') continue;
    const sc = qt.length ? scoreTokens(qt, x.t, x.seg) : 1;
    if (sc == null) continue;
    const id = 'b' + i;
    const cb = x.chainT && qt.some(q => x.chainT.some(c => tokMatch(q, c))) ? 2.7 : 0;
    const oddP = x.odd.length && !x.odd.some(w => qt.some(q => tokMatch(q, w))) ? 1.2 : 0;
    out.push({id, sc: sc - x.len * 0.08 - oddP + x.bonus + cb + (SRCB[x.src] || 0) + Math.min(S.uses[id] || 0, 5) * 1.5});
  }
  out.sort((a, b) => b.sc - a.sc);
  return out.slice(0, limit);
}

// ---------------------------------------------------------------- boot
async function fetchJSON(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + ' ' + res.status);
  if (!res.body || !onBytes) return res.json();
  const rd = res.body.getReader(); const parts = []; let n = 0;
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(all));
}
async function boot() {
  try {
    const [fb, rc] = await Promise.all([
      fetchJSON('data/foods.json', n => { $('bootBar').style.width = Math.min(95, n / 2.6e6 * 95) + '%'; $('bootTxt').textContent = `Loading your food bank… ${(n / 1e6).toFixed(1)} MB`; }),
      fetchJSON('data/recipes.json')]);
    BANK = fb.foods; BASE_RECIPES = rc.recipes; syncRecipes(); S.favs = S.favs.filter(id => RECIPES.some(r => r.id === id)); SWAPS = rc.swaps; KEYWORDS = rc.keywords.map(([p, c]) => [new RegExp(p, 'i'), c]);
    buildIndex();
    $('bootBar').style.width = '100%';
    $('boot').style.opacity = 0; setTimeout(() => $('boot').hidden = true, 300);
    renderAll();
  } catch (e) {
    console.error(e);
    $('bootTxt').textContent = 'Couldn’t load the food bank. Check your connection and reopen Bite.';
  }
}

// ---------------------------------------------------------------- plan helpers
function defaultMicro(kcal) { return {fib:{v:r0(kcal/1000*14)},k:{v:3000},ca:{v:1000},fe:{v:12},mg:{v:360},vd:{v:15},vc:{v:80},b12:{v:2.4},fol:{v:400},na:{v:2300,max:1},sfat:{v:r0(kcal*.1/9),max:1}}; }
const micro = () => S.plan?.micro || defaultMicro(S.goals.kcal);
const prio = () => S.plan?.prio || [];
const conds = () => S.profile?.conds || [];
function avoidSet() {
  const a = new Set(S.avoid);
  const d = S.profile?.diet;
  if (d === 'vegan') ['meat','fish','shellfish','egg','dairy','honey'].forEach(x => a.add(x));
  if (d === 'veg') ['meat','fish','shellfish'].forEach(x => a.add(x));
  if (d === 'pesc') a.add('meat');
  if (conds().includes('celiac')) a.add('gluten');
  if (a.has('fish')) a.add('fish');
  return a;
}
// swap tags that matter for this person, most important first
function needTags() {
  const a = avoidSet(), t = [];
  if (a.has('dairy')) t.push('dairy-free');
  if (a.has('gluten')) t.push('gluten-free');
  if (a.has('egg')) t.push('egg-free');
  if (a.has('nut')) t.push('nut-free');
  if (a.has('meat')) t.push('vegetarian');
  if (a.has('dairy') && a.has('egg') && a.has('meat')) t.push('vegan');
  if (a.has('shellfish')) t.push('shellfish-free');
  const c = conds(), d = S.profile?.diet;
  if (c.includes('t2d') || c.includes('pcos') || c.includes('masld') || d === 'keto' || d === 'lowcarb') t.push('low-carb');
  if (c.includes('htn') || c.includes('ckd') || c.includes('dial') || c.includes('chol') || c.includes('osteo')) t.push('low-sodium');
  if (c.includes('chol') || c.includes('masld') || c.includes('htn')) t.push('heart', 'low-fat');
  if (S.profile?.goal === 'lose' || c.includes('t2d') || c.includes('pcos') || c.includes('osteo')) t.push('high-protein');
  if (S.profile?.goal === 'lose') t.push('low-fat');
  if (S.profile?.goal === 'gain') t.push('high-protein');
  t.push('fiber');
  return [...new Set(t)];
}

// ---------------------------------------------------------------- today
function dayEntries(k = key(day)) { return S.entries.filter(e => e.day === k); }
function totals(list) { const t = {kcal:0,p:0,c:0,f:0}; list.forEach(e => { t.kcal += +e.kcal||0; t.p += +e.p||0; t.c += +e.c||0; t.f += +e.f||0; }); return t; }
function dayLabel() { const k = key(day), t = today(), y = key(addDays(new Date(), -1)); return k === t ? 'Today' : k === y ? 'Yesterday' : day.toLocaleDateString(undefined, {weekday:'short', day:'numeric', month:'short'}); }
function streak() { let n = 0, d = new Date(); if (!S.entries.some(e => e.day === key(d))) d = addDays(d, -1); while (S.entries.some(e => e.day === key(d))) { n++; d = addDays(d, -1); } return n; }
// per nutrient: average over completed days in the last 7 where every entry has that nutrient
function microAvg() {
  const days = [];
  for (let i = 1; i <= 7; i++) { const l = dayEntries(key(addDays(new Date(), -i))); if (l.length && totals(l).kcal > S.goals.kcal * .5) days.push(l); }
  const avg = {}, n = {};
  for (const k of MK) {
    // count a day when foods with data for this nutrient make up at least 65% of its calories,
    // and scale up for the rest (restaurant items often list only a few nutrients)
    let sum = 0, cnt = 0;
    for (const l of days) {
      const tot = l.reduce((a, e) => a + (+e.kcal || 0), 0), has = l.filter(e => e.m && e.m[k] != null);
      const cov = has.reduce((a, e) => a + (+e.kcal || 0), 0);
      if (tot > 0 && cov / tot >= .65) { sum += has.reduce((a, e) => a + e.m[k], 0) * tot / cov; cnt++; }
    }
    n[k] = cnt; avg[k] = cnt ? sum / cnt : 0;
  }
  return {avg, n, days: days.length};
}
function nutStatus(k, v) { const t = micro()[k]; if (!t || t.skip) return ''; const r = v / t.v; return t.max ? (r > 1 ? 'high' : '') : (r < .7 ? 'low' : ''); }

function renderToday() {
  const list = dayEntries(), t = totals(list), g = S.goals, left = g.kcal - t.kcal;
  $('dayLbl').textContent = dayLabel();
  $('next').disabled = key(day) >= today(); $('next').style.opacity = $('next').disabled ? .35 : 1;
  $('left').textContent = Math.abs(r0(left)).toLocaleString();
  $('leftLbl').textContent = left >= 0 ? 'kcal left' : 'kcal over';
  $('arc').style.strokeDashoffset = 314.16 * (1 - Math.min(1, t.kcal / g.kcal || 0));
  $('sGoal').textContent = r0(g.kcal).toLocaleString();
  $('sEat').textContent = r0(t.kcal).toLocaleString();
  const s = streak(); $('sStreak').textContent = s + (s === 1 ? ' day' : ' days');
  $('macros').innerHTML = [['Protein','p'],['Carbs','c'],['Fat','f']].map(([n, k]) => `<div class="mac"><div class="t">${n}</div><div class="v">${r0(t[k])}<small> / ${r0(g[k])}g</small></div><div class="bar"><i style="width:${Math.min(100, t[k] / g[k] * 100 || 0)}%"></i></div></div>`).join('');
  const carbMeal = conds().some(c => c === 't1d' || c === 't2d');
  $('meals').innerHTML = MEALS.map(m => {
    const it = list.filter(e => e.meal === m), mt = totals(it);
    return `<div class="meal"><div class="mh"><h3>${m}</h3><span class="k">${r0(mt.kcal)} kcal${carbMeal ? `<br>${r0(mt.c)} g carbs` : ''}</span>${it.length ? `<button class="savebtn" data-savemeal="${m}" aria-label="Save ${m} as meal or recipe">Save</button>` : ''}<button class="add" data-add="${m}" aria-label="Add to ${m}">+</button></div>${it.length ? it.map(e => `<div class="item"><button class="edit" data-ed="${esc(e.id)}"><div class="n"><div>${esc(e.name)}</div><small>${esc(e.qty)} · P ${r0(e.p)} · C ${r0(e.c)} · F ${r0(e.f)}</small></div><span class="kc">${r0(e.kcal)}</span></button><button class="del" data-del="${esc(e.id)}" aria-label="Delete ${esc(e.name)}">×</button></div>`).join('') : '<div class="empty">Nothing yet</div>'}</div>`;
  }).join('');
  const w = S.water[key(day)] || 0, wg = g.water || 8;
  $('water').innerHTML = Array.from({length: wg}, (_, i) => `<button class="glass${i < w ? ' on' : ''}" data-w="${i}" aria-label="Glass ${i + 1}"><i></i></button>`).join('');
  $('waterLbl').textContent = `${w} of ${wg} glasses`;
  const fl = conds().includes('dial'); $('waterNote').hidden = !fl; $('waterNote').textContent = fl ? 'On dialysis, follow the fluid limit your care team gave you. Change the glass count in Settings.' : '';
  $('surveyCta').hidden = !!S.profile;
  renderWeek(); renderSavedMeals(); renderRecent(); renderNutrients(); renderPlan();
}
function renderWeek() {
  const days = Array.from({length: 7}, (_, i) => addDays(day, i - 6)), vals = days.map(d => totals(dayEntries(key(d))).kcal);
  const max = Math.max(S.goals.kcal * 1.25, ...vals, 1), logged = vals.filter(v => v > 0);
  $('week').innerHTML = `<div class="goalline" style="bottom:calc(32px + ${S.goals.kcal / max} * (100% - 46px))"></div>` + days.map((d, i) => `<button class="wk${vals[i] > S.goals.kcal ? ' over' : ''}${vals[i] === 0 ? ' emptyday' : ''}${key(d) === key(day) ? ' today' : ''}" data-day="${key(d)}" aria-label="${d.toLocaleDateString(undefined, {weekday:'long', month:'short', day:'numeric'})}: ${r0(vals[i])} kcal"><span class="barwrap"><i style="height:${vals[i] / max * 100}%"></i></span><span>${d.toLocaleDateString(undefined, {weekday:'narrow'})}</span></button>`).join('');
  $('weekAvg').textContent = logged.length ? `Avg ${r0(logged.reduce((a, b) => a + b, 0) / logged.length).toLocaleString()} kcal` : '';
}
let savedMealsList = [];
function renderSavedMeals() {
  savedMealsList = (S.myFoods || []).filter(f => f.src === 'meal');
  $('savedSec').hidden = !savedMealsList.length;
  if (!savedMealsList.length) return;
  $('savedMeals').innerHTML = savedMealsList.map((f, i) => {
    const [ui, amt] = defaultUnit(f), n = calc(f, amt, ui);
    return `<button class="chip" data-sm="${i}">${esc(f.name)}<b>${r0(n.kcal)}</b></button>`;
  }).join('');
}
let recentItems = [];
function renderRecent() {
  const seen = new Map();
  [...S.entries].sort((a, b) => (b.at || 0) - (a.at || 0)).forEach(e => { const k = e.name.toLowerCase(); if (!seen.has(k)) seen.set(k, e); });
  recentItems = [...seen.values()].slice(0, 12);
  $('recent').innerHTML = recentItems.length ? recentItems.map((e, i) => `<button class="chip" data-re="${i}">${esc(e.name)}<b>${r0(e.kcal)}</b></button>`).join('') : '<span class="empty">Foods you log show up here for one-tap logging</span>';
}
function renderNutrients() {
  const {avg, n, days} = microAvg(), mt = micro();
  $('nutSub').textContent = days ? `Average of last ${days} full day${days > 1 ? 's' : ''}` : '';
  if (!days) { $('nutrients').innerHTML = '<div class="empty">Log a full day of food and your vitamin and mineral intake shows up here.</div>'; $('alerts').innerHTML = ''; return; }
  $('nutrients').innerHTML = MICRO.filter(m => mt[m.k] && !mt[m.k].skip).map(m => {
    const t = mt[m.k], v = avg[m.k];
    if (!n[m.k]) return `<div class="nut"><span>${m.n}</span><div class="bar"><i style="width:0"></i></div><span>no data yet</span></div>`;
    return `<div class="nut ${nutStatus(m.k, v)}"><span>${m.n}${prio().includes(m.k) ? ' ★' : ''}</span><div class="bar"><i style="width:${Math.min(100, v / t.v * 100)}%"></i></div><span>${fmt(v)} / ${t.max ? 'max ' : ''}${fmt(t.v)} ${m.u}</span></div>`;
  }).join('') + (prio().length ? '<p class="note">★ A priority for you, based on your survey.</p>' : '') + '<p class="note">Restaurant items and some products only list a few nutrients, so days with them can leave gaps.</p>';
  renderAlerts(avg, n);
}
function renderAlerts(avg, n) {
  const plant = ['vegan','veg'].includes(S.profile?.diet), now = Date.now();
  const list = MICRO.filter(m => n[m.k] >= 3 && !(S.dismissed[m.k] > now)).map(m => ({m, st: nutStatus(m.k, avg[m.k]), v: avg[m.k], t: micro()[m.k], days: n[m.k]})).filter(x => x.st);
  list.sort((a, b) => (prio().includes(b.m.k) - prio().includes(a.m.k)) || (a.v / a.t.v - b.v / b.t.v));
  $('alerts').innerHTML = list.slice(0, 2).map(({m, st, v, t, days}) => {
    const src = SOURCES[m.k], tip = (plant && src[1]) || src[0], nm = /^Vitamin/.test(m.n) ? m.n : m.n.toLowerCase();
    return `<div class="alert ${st === 'high' ? 'hi' : ''}"><b>${st === 'low' ? `You're low on ${nm}` : `${m.n} is running high`}</b><p>Over your last ${days} full days you averaged ${fmt(v)} ${m.u} a day. ${st === 'low' ? 'Your target is' : 'Your limit is'} ${fmt(t.v)} ${m.u}.</p><p data-tip="${m.k}" hidden>${st === 'low' ? 'Good sources: ' : ''}${esc(tip)}.</p><div class="acts"><button data-show="${m.k}">${st === 'low' ? 'Foods that help' : 'How to cut back'}</button><button data-dis="${m.k}">Hide for a week</button></div></div>`;
  }).join('');
}
function renderPlan() {
  $('planSec').hidden = !S.plan; if (!S.plan) return;
  $('plan').innerHTML = `<ul>${S.plan.notes.map(x => `<li>${esc(x.t)}${x.why ? ` <small>${esc(x.why)}</small>` : ''}</li>`).join('')}</ul>${(S.plan.warn || []).map(w => `<p class="note" style="color:var(--warn)">${esc(w)}</p>`).join('')}<p class="note">These targets are estimates built from standard guidelines. They don't replace advice from your doctor or a registered dietitian.</p>`;
}

// ---------------------------------------------------------------- logging
let lastAdded = [];
const newId = () => 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function makeEntry(food, amt, ui, meal) {
  const n = calc(food, amt, ui), u = food.units[ui] || food.units[0];
  const qty = `${r1(amt)} ${u[0]}${n.g && u[0] !== 'g' ? ` (${r0(n.g)} g)` : ''}`;
  const m = {}; MK.forEach(k => m[k] = n[k] == null ? null : r1(n[k]));
  return {id: newId(), day: key(day), meal, name: food.name, qty, amt, ui, fid: food.id, snap: food.id[0] === 'b' ? null : {v: food.v, per: food.per, units: food.units, name: food.name},
          g: n.g ? r1(n.g) : null, kcal: r0(n.kcal), p: r1(n.p), c: r1(n.c), f: r1(n.f), m, at: Date.now()};
}
function addEntries(list, msg) {
  S.entries.push(...list); lastAdded = list;
  list.forEach(e => { if (e.fid) S.uses[e.fid] = (S.uses[e.fid] || 0) + 1; });
  save('entries', 'uses'); renderToday();
  toast(msg || `Added ${r0(totals(list).kcal)} kcal`, () => { const ids = new Set(list.map(e => e.id)); S.entries = S.entries.filter(e => !ids.has(e.id)); save('entries'); renderToday(); });
}
function entryFood(e) { return getFood(e.fid) || (e.snap ? {id: e.fid, ...e.snap} : null); }
function guessMeal() { const h = new Date().getHours(); return h < 11 ? 'Breakfast' : h < 15 ? 'Lunch' : h < 21 ? 'Dinner' : 'Snacks'; }
let tt, undoFn = null;
function toast(msg, undo) {
  $('toastTxt').textContent = msg; undoFn = undo || null; $('undoBtn').hidden = !undoFn;
  $('toast').classList.add('show'); clearTimeout(tt); tt = setTimeout(() => $('toast').classList.remove('show'), 4200);
}
$('undoBtn').onclick = () => { undoFn && undoFn(); undoFn = null; $('toast').classList.remove('show'); };

// ---------------------------------------------------------------- sheets
const stack = [];
function syncBodyLock() { document.body?.classList?.toggle('modal-open', stack.length > 0 || !$('scanner').hidden); }
function show(id) {
  const el = $(id);
  if (!stack.includes(id)) stack.push(id);
  stack.forEach((s, i) => $(s).classList.toggle('up', i === stack.length - 1 && i > 0));
  el.classList.add('on'); el.scrollTop = 0; $('scrim').classList.add('on');
  syncBodyLock();
}
function hide(id) {
  const i = stack.indexOf(id); if (i < 0) return;
  stack.splice(i, 1); $(id).classList.remove('on', 'up');
  if (id === 'shSpeak') abortRec();
  stack.forEach((s, idx) => $(s).classList.toggle('up', idx === stack.length - 1 && idx > 0));
  if (!stack.length) $('scrim').classList.remove('on');
  syncBodyLock();
}
const hideTop = () => stack.length && hide(stack[stack.length - 1]);
const hideAll = () => [...stack].forEach(hide);
$('scrim').onclick = hideTop;
document.addEventListener('click', e => { const b = e.target.closest('[data-close]'); if (b) hide(b.closest('.sheet').id); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('scanner').hidden) closeScanner(); else hideTop(); } });

// ---------------------------------------------------------------- search sheet
let srFilter = 'all', srMeal = null, srGen = 0, srOnlineT = null;
function openSearch(meal, filter = 'all') { srMeal = meal || null; $('q').value = ''; srFilter = filter; setChips(); renderSearch(); show('shSearch'); setTimeout(() => $('q').focus(), 320); }
function setChips() { document.querySelectorAll('#srFilter button').forEach(b => b.classList.toggle('on', b.dataset.f === srFilter)); }
function foodRow(f, extra = '') {
  const [ui, amt] = defaultUnit(f), u = f.units[ui], n = calc(f, amt, ui);
  const b = f.src === 'ai' ? '<span class="badge b4">AI est.</span>' : f.src === 'chain' ? '<span class="badge">Restaurant</span>' : f.src === 'brand' || f.src === 'off' || f.src === 'usda' ? '<span class="badge b3">Brand</span>' : f.src === 'meal' ? '<span class="badge b2">Saved meal</span>' : f.id[0] === 'c' ? '<span class="badge b2">Mine</span>' : '';
  return `<button class="res" data-fid="${esc(f.id)}"${extra}><div class="n"><div>${b}${esc(f.name)}</div><small>${amt} ${esc(u[0])}${u[1] && u[0] !== 'g' ? ` (${r0(u[1])} g)` : ''} · P ${r1(n.p)} · C ${r1(n.c)} · F ${r1(n.f)}</small></div><span class="kc">${r0(n.kcal)} kcal</span></button>`;
}
function renderSearch() {
  const gen = ++srGen; clearTimeout(srOnlineT);
  const q = $('q').value.trim();
  let ids;
  if (srFilter === 'recent') {
    const seen = new Set(); ids = [];
    [...S.entries].sort((a, b) => b.at - a.at).forEach(e => { if (e.fid && !seen.has(e.fid) && getFood(e.fid)) { seen.add(e.fid); ids.push(e.fid); } });
    if (q) { const qt = qTokens(q); ids = ids.filter(id => scoreTokens(qt, tokz(getFood(id).name), 99) != null); }
    ids = ids.slice(0, 40);
  } else if (!q && srFilter === 'all') {
    $('srList').innerHTML = '<p class="hint">Type a food, brand or restaurant item, like “just bare chicken”, “fairlife”, “big mac” or “greek yogurt”.</p>';
    $('offBtn').hidden = true; return;
  } else ids = search(q, srFilter).map(x => x.id);
  const localFoods = ids.map(id => getFood(id)).filter(Boolean);
  $('srList').innerHTML = localFoods.length ? localFoods.map(f => foodRow(f)).join('') : `<p class="hint" id="srEmpty">${q ? 'Searching packaged brands online…' : 'Nothing here yet.'}</p>`;
  const canOnline = q.length >= 3 && (srFilter === 'all' || srFilter === 'brand') && navigator.onLine !== false;
  $('offBtn').hidden = !q || srFilter === 'mine' || srFilter === 'recent' || srFilter === 'chain';
  if (!canOnline) {
    const emp = $('srEmpty');
    if (emp && q) emp.textContent = 'No matches in the food bank.';
    return;
  }
  const localKeys = new Set(localFoods.map(f => f.name.toLowerCase().replace(/[^a-z0-9]/g, '')));
  if (localFoods.length) $('srList').insertAdjacentHTML('beforeend', '<div class="offwrap"><p class="hint">Checking 3M+ packaged brands online…</p></div>');
  srOnlineT = setTimeout(async () => {
    try {
      const foods = (await searchBrandsOnline(q, 12)).filter(f => !localKeys.has(f.name.toLowerCase().replace(/[^a-z0-9]/g, '')));
      if (gen !== srGen) return;
      window._off = foods;
      $('srList').querySelector('.offwrap')?.remove();
      $('srEmpty')?.remove();
      if (foods.length) {
        const html = `<div class="offwrap"><p class="hint">Packaged brands online (tap to view and save):</p>${foods.map((f, i) => foodRow(f, ` data-off="${i}"`)).join('')}${localFoods.length && localFoods.length < 3 ? '<p class="hint">From the food bank:</p>' : ''}</div>`;
        $('srList').insertAdjacentHTML(localFoods.length < 3 ? 'afterbegin' : 'beforeend', html);
      } else if (!localFoods.length) {
        $('srList').innerHTML = '<p class="hint">No matches found locally or online. Tap below to create a custom food from the label.</p>';
      }
    } catch {
      if (gen !== srGen) return;
      $('srList').querySelector('.offwrap')?.remove();
      const emp = $('srEmpty');
      if (emp) emp.textContent = 'No matches in the local food bank (offline).';
    }
  }, 420);
}
let srT;
$('q').oninput = () => { clearTimeout(srT); srT = setTimeout(renderSearch, 120); };
$('srFilter').onclick = e => { const b = e.target.closest('button'); if (!b) return; srFilter = b.dataset.f; setChips(); renderSearch(); };
$('srList').onclick = e => { const b = e.target.closest('[data-fid]'); if (b) openFood(getFood(b.dataset.fid)); };
$('newFoodBtn').onclick = () => openCustom({name: $('q').value.trim()});

// manual online search trigger (useful for 2-char brands or retry)
$('offBtn').onclick = async () => {
  const q = $('q').value.trim(); if (!q) return;
  clearTimeout(srOnlineT);
  $('offBtn').disabled = true; $('offBtn').textContent = 'Searching brands online…';
  try {
    const foods = await searchBrandsOnline(q, 16);
    window._off = foods;
    $('srList').querySelector('.offwrap')?.remove();
    $('srEmpty')?.remove();
    const html = foods.length ? `<p class="hint">Packaged brands online (tap to view and save):</p>` + foods.map((f, i) => foodRow(f, ` data-off="${i}"`)).join('') + '<p class="hint">From the food bank:</p>' : '<p class="hint">Nothing found online either. You can create a custom food from the label.</p>';
    $('srList').insertAdjacentHTML('afterbegin', `<div class="offwrap">${html}</div>`);
  } catch { toast('Couldn’t reach the brand database. Are you online?'); }
  $('offBtn').disabled = false; $('offBtn').textContent = 'Search packaged brands online';
};
$('srList').addEventListener('click', e => { const b = e.target.closest('[data-off]'); if (b) { e.stopPropagation(); const f = window._off[+b.dataset.off]; openFood(f); } }, true);

// ---------------------------------------------------------------- food detail
let fd = null; // {food, editing}
function openFood(food, meal, amt, ui) {
  if (!food) return;
  fd = {food};
  $('fdName').textContent = food.name;
  $('fdSrc').textContent = srcLabel(food.src) + (food.src === 'chain' ? ' · published nutrition, check the chain for current values' : food.per === '100g' ? '' : '');
  $('fdUnit').innerHTML = food.units.map((u, i) => `<option value="${i}">${esc(u[0])}${u[1] && u[0] !== 'g' && u[0] !== 'oz' ? ` (${r0(u[1])} g)` : ''}</option>`).join('');
  const du = defaultUnit(food);
  $('fdUnit').value = String(ui ?? du[0]); $('fdAmt').value = amt ?? du[1];
  $('fdMeal').value = meal || food.meal || srMeal || guessMeal();
  $('fdDel').hidden = food.id[0] !== 'c' || !S.myFoods.some(f => f.id === food.id);
  $('fdDel').textContent = food.src === 'meal' ? 'Delete this saved meal' : 'Delete this custom food';
  updFood();
  if (food.src === 'meal' && food.items?.length) {
    $('fdSwaps').innerHTML = `<div class="swaps card"><h3>What’s in this meal</h3>${food.items.map(it => `<div class="nut"><span>${esc(it.name)}</span><span>${esc(it.qty)}</span><span>${r0(it.kcal)} kcal</span></div>`).join('')}</div>`;
  } else renderFoodSwaps(food);
  show('shFood');
}
function updFood() {
  const f = fd.food, n = calc(f, +$('fdAmt').value || 0, +$('fdUnit').value);
  $('fdMacros').innerHTML = `<div><b>${r0(n.kcal)}</b>kcal</div><div><b>${r1(n.p)}g</b>protein</div><div><b>${r1(n.c)}g</b>carbs</div><div><b>${r1(n.f)}g</b>fat</div>`;
  $('fdMicro').innerHTML = MICRO.map(m => `<div class="nut"><span>${m.n}</span><span></span><span>${n[m.k] == null ? '—' : fmt(n[m.k]) + ' ' + m.u}</span></div>`).join('') + (n.g ? `<p class="note">${r0(n.g)} g total</p>` : '');
}
$('fdAmt').oninput = updFood; $('fdUnit').onchange = updFood;
$('fdLog').onclick = () => {
  const f = fd.food, amt = +$('fdAmt').value; if (!(amt > 0)) return toast('Enter an amount');
  if (f.id[0] === 'c' && !S.myFoods.some(x => x.id === f.id)) { S.myFoods.push(f); save('myFoods'); }
  addEntries([makeEntry(f, amt, +$('fdUnit').value, $('fdMeal').value)], `Added ${f.name.split(',')[0]} to ${$('fdMeal').value}`);
  hideAll();
};
$('fdDel').onclick = () => { const wasMeal = fd.food.src === 'meal'; S.myFoods = S.myFoods.filter(f => f.id !== fd.food.id); save('myFoods'); hide('shFood'); renderToday(); renderSearch(); toast(wasMeal ? 'Saved meal deleted' : 'Custom food deleted'); };

// ---------------------------------------------------------------- smart swaps
function swapCatFor(name) { for (const [re, c] of KEYWORDS) if (re.test(name)) return c; return null; }
function swapOptions(cat, exclude) {
  const a = avoidSet(), need = needTags();
  return (SWAPS[cat] || []).map((s, i) => ({...s, i})).filter(s => !s.has.some(h => a.has(h)) && BANK[s.f] && BANK[s.f][0] !== exclude)
    .map(s => ({...s, rank: s.good.reduce((r, g) => r + (need.includes(g) ? 10 - need.indexOf(g) * .5 : 0), 0)}))
    .sort((x, y) => y.rank - x.rank);
}
function renderFoodSwaps(food) {
  const cat = swapCatFor(food.name), box = $('fdSwaps');
  if (!cat) { box.innerHTML = ''; return; }
  const opts = swapOptions(cat, food.name).slice(0, 3);
  if (!opts.length) { box.innerHTML = ''; return; }
  const [dui, damt] = defaultUnit(food), n0 = calc(food, damt, dui), g0 = n0.g;
  box.innerHTML = `<div class="swaps card"><h3>Smart swaps</h3>${opts.map(s => {
    const sf = bankFood(s.f); let cmp = '';
    if (g0) { const sn = calc(sf, g0 * s.r, gIdx(sf)); const dk = sn.kcal - n0.kcal, dp = sn.p - n0.p; cmp = `<span class="d"><span class="${dk <= 0 ? 'dn' : 'up2'}">${dk > 0 ? '+' : ''}${r0(dk)} kcal</span><br><small>${dp >= 0 ? '+' : ''}${r1(dp)} g protein</small></span>`; }
    return `<button class="swap" data-sw="${s.f}"><div class="n"><b>${esc(s.label)}</b><small>${esc(s.tip)}${s.good.length ? ' · ' + esc(s.good.filter(t => !['heart','fiber','whole-food'].includes(t)).join(', ')) : ''}</small></div>${cmp}</button>`;
  }).join('')}${g0 ? '<p class="note">Compared with ' + damt + ' ' + esc(food.units[dui][0]) + ' of what you picked.</p>' : ''}</div>`;
}
$('fdSwaps').onclick = e => { const b = e.target.closest('[data-sw]'); if (b) { hide('shFood'); setTimeout(() => openFood(bankFood(+b.dataset.sw)), 50); } };

// ---------------------------------------------------------------- custom foods
let cfOpts = {};
function openCustom(o = {}) {
  cfOpts = o;
  ['cfName','cfServ','cfG','cfK','cfP','cfC','cfF','cfFib','cfSf','cfNa','cfK2','cfCa','cfFe','cfVd','cfCode'].forEach(i => $(i).value = '');
  $('cfName').value = o.name || ''; $('cfCode').value = o.code || ''; $('cfServ').value = '1 serving';
  $('cfNote').textContent = o.code ? `Barcode ${o.code} isn’t in Open Food Facts or USDA yet. Add it once from the Nutrition Facts label and Bite will remember it.` : 'Copy the numbers from the Nutrition Facts label for one serving.';
  $('cfStatus').textContent = '';
  show('shCustom');
}
$('cfSave').onclick = () => {
  const name = $('cfName').value.trim(), k = +$('cfK').value, g = +$('cfG').value, serv = $('cfServ').value.trim() || 'serving';
  if (!name || !($('cfK').value !== '' && k >= 0)) { $('cfStatus').textContent = 'Add a name and calories.'; $('cfStatus').className = 'status err'; return; }
  const per = {kcal: k, p: +$('cfP').value || 0, c: +$('cfC').value || 0, f: +$('cfF').value || 0};
  [['fib','cfFib'],['sfat','cfSf'],['na','cfNa'],['k','cfK2'],['ca','cfCa'],['fe','cfFe'],['vd','cfVd']].forEach(([a, b]) => { if ($(b).value !== '') per[a] = +$(b).value; });
  const scale = g > 0 ? 100 / g : 1;
  const food = {id: 'c' + Date.now().toString(36), name, src: 'custom', code: $('cfCode').value.trim() || null,
    per: g > 0 ? '100g' : 'item', v: NUT.map(n => per[n] == null ? null : per[n] * scale),
    units: g > 0 ? [[serv.replace(/^1\s+/, ''), g], ['g', 1], ['oz', 28.35]] : [[serv.replace(/^1\s+/, ''), null]]};
  S.myFoods.push(food); save('myFoods'); hide('shCustom');
  openFood(food, srMeal);
};

// ---------------------------------------------------------------- barcode lookups
const OFFN = [['kcal','energy-kcal',1],['p','proteins',1],['c','carbohydrates',1],['f','fat',1],['fib','fiber',1],['sfat','saturated-fat',1],['na','sodium',1000],['k','potassium',1000],['ca','calcium',1000],['fe','iron',1000],['mg','magnesium',1000],['vd','vitamin-d',1e6],['vc','vitamin-c',1000],['b12','vitamin-b12',1e6],['fol','folates',1e6]];
function offFood(p, code, strict = false) {
  const nm = p.nutriments || {};
  let v = OFFN.map(([, k, m]) => nm[k + '_100g'] != null && nm[k + '_100g'] !== '' && Number.isFinite(+nm[k + '_100g']) ? +nm[k + '_100g'] * m : null);
  if (v[0] == null && nm['energy_100g'] != null) v[0] = +nm['energy_100g'] / 4.184;
  if (v[0] == null || v[0] < 0 || v[0] > 920) return null;
  if (strict) {
    const [kc, pr, ca, fa] = v, est = (pr || 0) * 4 + (ca || 0) * 4 + (fa || 0) * 9;
    if ((pr || 0) + (ca || 0) + (fa || 0) > 105) return null;
    if (kc > 25 && (pr != null || ca != null || fa != null) && (est <= 0 || est / kc < 0.65 || est / kc > 1.45)) return null;
  }
  const rawB = Array.isArray(p.brands) ? (p.brands[0] || '') : (p.brands || '');
  const brand = String(rawB).replace(/^[a-z]{2}:/i, '').split(',')[0].trim();
  const pname = (p.product_name || '').trim();
  if (strict && !pname) return null;
  const dup = brand && pname.toLowerCase().includes(brand.toLowerCase().split(' ')[0]);
  const name = [dup ? '' : brand, pname].filter(Boolean).join(' ').trim() || 'Product ' + code;
  if (strict && /milk|shake|core power|premier protein|drink|soda|gatorade|celsius|monster/i.test(name) && v[0] > 110) return null;
  let sq = +p.serving_quantity;
  if (sq > 0 && sq < 5 && v[0] > 40) sq = 0;
  let sl = (p.serving_size || 'serving').replace(/\s*\(.*\)/, '').replace(/^1\s+/, '').trim() || 'serving';
  if (/^\d+(\.\d+)?\s*(g|ml|oz)$/i.test(sl)) sl = 'serving';
  const units = (sq > 0 ? [[sl, sq]] : []).concat([['g', 1], ['oz', 28.35]]);
  return {id: 'c' + (code || Date.now().toString(36)), name, src: 'off', code: code || null, per: '100g', v: v.map(x => x == null ? null : Math.round(x * 100) / 100), units};
}
const USDAN = {1008:'kcal',1003:'p',1005:'c',1004:'f',1079:'fib',1258:'sfat',1093:'na',1092:'k',1087:'ca',1089:'fe',1090:'mg',1114:'vd',1162:'vc',1178:'b12',1190:'fol'};
function usdaToFood(hit, codeOverride) {
  const vals = {}; (hit.foodNutrients || []).forEach(n => { const kk = USDAN[n.nutrientId]; if (kk && vals[kk] == null) vals[kk] = n.value; });
  if (vals.kcal == null) return null;
  const sg = hit.servingSizeUnit && /^g|grm|ml/i.test(hit.servingSizeUnit) ? +hit.servingSize : 0;
  const b = (hit.brandName || hit.brandOwner || '').trim(), desc = (hit.description || '').trim();
  const dup = b && desc.toLowerCase().includes(b.toLowerCase().split(' ')[0]);
  const name = [dup ? '' : b, desc].filter(Boolean).join(' ').replace(/\b([A-Z]{2,})\b/g, w => w[0] + w.slice(1).toLowerCase());
  const code = codeOverride || hit.gtinUpc || String(hit.fdcId || Date.now().toString(36));
  return {id: 'c' + code, name, src: 'usda', code: hit.gtinUpc || null, per: '100g', v: NUT.map(n => vals[n] ?? null),
    units: (sg > 0 ? [[(hit.householdServingFullText || 'serving').toLowerCase().replace(/^1\s+/, ''), sg]] : []).concat([['g', 1], ['oz', 28.35]])};
}
async function usdaLookup(code) {
  const k = S.usdaKey || 'DEMO_KEY';
  const d = await (await fetch(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(k)}&dataType=Branded&pageSize=5&query=${encodeURIComponent(code)}`)).json();
  const strip = s => String(s || '').replace(/^0+/, '');
  const hit = (d.foods || []).find(f => strip(f.gtinUpc) === strip(code));
  return hit ? usdaToFood(hit, code) : null;
}
const brandCache = new Map();
async function searchBrandsOnline(q, limit = 10) {
  const cq = q.toLowerCase().trim();
  if (brandCache.has(cq)) return brandCache.get(cq).slice(0, limit);
  const tries = [cq];
  if (/\bfingers?\b/.test(cq)) tries.push(cq.replace(/\bfingers?\b/g, 'strips'));
  if (/\btenders?\b/.test(cq)) tries.push(cq.replace(/\btenders?\b/g, 'strips'));
  if (/\bnuggets?\b/.test(cq)) tries.push(cq.replace(/\bnuggets?\b/g, 'bites'));
  const seen = new Set(), out = [];
  const push = f => { if (!f) return; const k = f.name.toLowerCase().replace(/[^a-z0-9]/g, ''); if (!seen.has(k)) { seen.add(k); out.push(f); } };
  for (const tq of tries) {
    try {
      const r = await fetch(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(tq)}&page_size=14&fields=code,product_name,brands,serving_size,serving_quantity,nutriments`);
      if (r.ok) { const d = await r.json(); (d.hits || []).forEach(p => push(offFood(p, p.code, true))); }
    } catch {}
    if (out.length >= 4) break;
  }
  // Fallback to USDA Branded (Lucene +all tokens) when OFF had few matches or user set a personal USDA key
  if (out.length < 3 || S.usdaKey) {
    try {
      const k = S.usdaKey || 'DEMO_KEY', plusQ = qTokens(tries[0]).map(w => '+' + w).join(' ');
      if (plusQ) {
        const r = await fetch(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(k)}&dataType=Branded&pageSize=8&query=${encodeURIComponent(plusQ)}`);
        if (r.ok) { const d = await r.json(); (d.foods || []).forEach(h => push(usdaToFood(h))); }
      }
    } catch {}
  }
  // Rank online hits by how well they match the user's spoken query
  const qt = qTokens(cq);
  out.forEach(f => {
    const ft = tokz(f.name);
    const extra = []; ft.forEach(w => { if (BRAND_ALIASES[w]) extra.push(...BRAND_ALIASES[w]); });
    const allT = [...ft, ...extra];
    let hit = 0;
    qt.forEach(w => { if (allT.some(nt => tokMatch(w, nt))) hit++; });
    f._sc = hit * 3 + (f.units.length > 2 ? 1 : 0) - ft.length * 0.05;
    f._hit = hit;
  });
  out.sort((a, b) => b._sc - a._sc);
  brandCache.set(cq, out);
  return out.slice(0, limit);
}
function expandUpcE(e) {
  if (!/^\d{8}$/.test(e) || (e[0] !== '0' && e[0] !== '1')) return null;
  const ns = e[0], d = e.slice(1, 7), chk = e[7], last = d[5];
  let mfg, prod;
  if (last === '0' || last === '1' || last === '2') { mfg = d.slice(0, 2) + last + '00'; prod = '00' + d.slice(2, 5); }
  else if (last === '3') { mfg = d.slice(0, 3) + '00'; prod = '000' + d.slice(3, 5); }
  else if (last === '4') { mfg = d.slice(0, 4) + '0'; prod = '0000' + d[4]; }
  else { mfg = d.slice(0, 5); prod = '0000' + last; }
  return ns + mfg + prod + chk;
}
function fetchWithTimeout(url, ms = 6500) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  return fetch(url, ctrl ? {signal: ctrl.signal} : undefined).finally(() => clearTimeout(t));
}
const upcShardCache = new Map();
function upcKey(code) { return String(code || '').replace(/\D/g, '').replace(/^0+/, ''); }
function upcShard(k) { return (Number(k.slice(-6)) % 256).toString(16).padStart(2, '0'); }
function upcRowToFood(row, code) {
  const [name, sl, sg, kc, p, c, f, fib, sfat, na, k, ca, fe] = row;
  const v = [kc ?? null, p ?? null, c ?? null, f ?? null, fib ?? null, sfat ?? null, na ?? null, k ?? null, ca ?? null, fe ?? null, null, null, null, null, null];
  const portions = sg > 0 ? [[sl || '1 serving', sg]] : [];
  return {id: 'c' + code, name, src: 'brand', code, per: '100g', v, units: unitsFrom(portions, '100g')};
}
async function lookupLocalUpc(uniqCodes, origCode) {
  for (const c of uniqCodes) {
    const k = upcKey(c);
    if (!k) continue;
    const sh = upcShard(k);
    let bucket = upcShardCache.get(sh);
    if (bucket === undefined) {
      try {
        const r = await fetchWithTimeout(`data/upc/${sh}.json`, 5000);
        bucket = r.ok ? await r.json() : null;
      } catch { bucket = null; }
      upcShardCache.set(sh, bucket);
    }
    if (bucket && bucket[k]) return upcRowToFood(bucket[k], origCode);
  }
  return null;
}
async function lookupCode(code) {
  code = String(code || '').replace(/\D/g, '');
  if (!code) return null;
  const tries = [code];
  const upca = expandUpcE(code);
  if (upca) { tries.push(upca, '0' + upca); }
  if (code.length === 12) tries.push('0' + code);
  if (code.length === 13 && code[0] === '0') tries.push(code.slice(1));
  const uniq = [...new Set(tries)];
  const mine = S.myFoods.find(f => f.code && uniq.includes(String(f.code).replace(/\D/g, '')));
  if (mine) return mine;
  // 1. Bite's built-in sharded US grocery UPC database (Walmart, Target, Aldi, Kroger, Whole Foods, Costco, Wegmans, etc.)
  const localHit = await lookupLocalUpc(uniq, code);
  if (localHit) return localHit;
  // 2. Open Food Facts v2 API (international & newly launched items)
  for (const c of uniq) {
    try {
      const r = await fetchWithTimeout(`https://world.openfoodfacts.org/api/v2/product/${c}.json?fields=product_name,brands,serving_size,serving_quantity,nutriments`, 6500);
      if (r.ok) {
        const d = await r.json();
        if (d.status === 1 && d.product) { const f = offFood(d.product, code); if (f) return f; }
      }
    } catch { if (navigator.onLine === false) throw new Error('offline'); }
  }
  // 3. Fallback to Search-a-licious (fast & reliable when v2 product endpoint is slow/503)
  try {
    const r = await fetchWithTimeout(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(uniq[0])}&page_size=4&fields=code,product_name,brands,serving_size,serving_quantity,nutriments`, 5500);
    if (r.ok) {
      const d = await r.json();
      const hit = (d.hits || []).find(p => uniq.includes(String(p.code || '').replace(/\D/g, '')));
      if (hit) { const f = offFood(hit, code); if (f) return f; }
    }
  } catch {}
  // 4. Live USDA Branded API fallback
  for (const c of uniq.slice(0, 2)) {
    try { const f = await usdaLookup(c); if (f) return f; } catch {}
  }
  return null;
}

// ---------------------------------------------------------------- Gemini AI (photo & speech)
const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite'];
async function callGemini(parts, maxTokens = 1400) {
  const key = (S.geminiKey || '').trim();
  if (!key) throw new Error('Add your free Gemini API key in Settings first.');
  if (navigator.onLine === false) throw new Error('You’re offline. AI estimation needs an internet connection.');
  let lastErr = 'Couldn’t reach Gemini right now.';
  for (const model of GEMINI_MODELS) {
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          contents: [{parts}],
          generationConfig: {responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: maxTokens}
        })
      });
    } catch { lastErr = 'Network error reaching Gemini. Check your connection.'; continue; }
    if (res.status === 404) { lastErr = `Model ${model} unavailable.`; continue; }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      let msg = ''; try { msg = (await res.json()).error?.message || ''; } catch {}
      if (/api key|permission|unauthorized|invalid/i.test(msg) || res.status !== 400) {
        throw new Error('Invalid Gemini API key. Double-check it in Settings.');
      }
      lastErr = msg || `Gemini rejected the request (${res.status}).`; continue;
    }
    if (res.status === 429) throw new Error('Gemini free rate limit reached — wait a few seconds and try again.');
    if (!res.ok) { lastErr = `Gemini error (${res.status}).`; continue; }
    const data = await res.json();
    const raw = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (!raw) { lastErr = 'Gemini returned an empty response.'; continue; }
    const clean = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    try { return JSON.parse(clean); } catch {
      const m = clean.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      lastErr = 'Couldn’t read Gemini’s response. Try again.';
    }
  }
  throw new Error(lastErr);
}
function aiFoodObj(item) {
  const brand = String(item.brand || '').trim();
  const baseName = String(item.name || 'Meal item').trim();
  const dup = brand && baseName.toLowerCase().includes(brand.toLowerCase().split(' ')[0]);
  const name = [dup ? '' : brand, baseName].filter(Boolean).join(' ').trim();
  const amt = Math.max(0.1, +item.amount || 1);
  const g = +item.grams > 0 ? +item.grams : 0;
  const uRaw = String(item.unit || 'serving').trim().replace(/^1\s+/, '') || 'serving';
  const nutMap = {
    kcal: Math.max(0, +item.kcal || 0),
    p: Math.max(0, +item.p || 0),
    c: Math.max(0, +item.c || 0),
    f: Math.max(0, +item.f || 0),
    fib: item.fib != null && Number.isFinite(+item.fib) ? Math.max(0, +item.fib) : null,
    sfat: item.sfat != null && Number.isFinite(+item.sfat) ? Math.max(0, +item.sfat) : null,
    na: item.na != null && Number.isFinite(+item.na) ? Math.max(0, +item.na) : null
  };
  const id = 'c_ai_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  if (g > 0) {
    const scale = 100 / g;
    const v = NUT.map(k => nutMap[k] == null ? null : Math.round(nutMap[k] * scale * 100) / 100);
    const ul = uRaw.toLowerCase();
    if (ul === 'g' || ul === 'gram' || ul === 'grams') {
      return {food: {id, name, src: 'ai', per: '100g', v, units: [['g', 1], ['oz', 28.35]]}, ui: 0, amt: Math.round(g)};
    }
    if (ul === 'oz' || ul === 'ounce' || ul === 'ounces') {
      return {food: {id, name, src: 'ai', per: '100g', v, units: [['oz', 28.35], ['g', 1]]}, ui: 0, amt: r1(g / 28.35)};
    }
    const perUnit = Math.max(1, Math.round(g / amt * 10) / 10);
    return {food: {id, name, src: 'ai', per: '100g', v, units: [[uRaw, perUnit], ['g', 1], ['oz', 28.35]]}, ui: 0, amt: r1(amt)};
  }
  const scale = 1 / amt;
  const v = NUT.map(k => nutMap[k] == null ? null : Math.round(nutMap[k] * scale * 100) / 100);
  return {food: {id, name, src: 'ai', per: 'item', v, units: [[uRaw, null]]}, ui: 0, amt: r1(amt)};
}
function matchAiItem(item, fromPhoto = false) {
  const brand = String(item.brand || '').trim();
  const baseName = String(item.name || '').trim();
  const q = [brand, baseName].filter(Boolean).join(' ').trim();
  const estG = +item.grams > 0 ? +item.grams : 0;
  const parsedPart = parsePart(`${+item.amount || 1} ${item.unit || ''} ${q}`.trim());
  const hits = q ? search(q, 'all', 5) : [];
  let matched = null;
  if (hits.length) {
    const top = getFood(hits[0].id);
    if (top) {
      const topT = tokz(top.name);
      const brandOk = !brand || qTokens(brand).every(bt => topT.some(nt => tokMatch(bt, nt)));
      const strong = brand ? (brandOk && hits[0].sc >= 1.0) : (hits[0].sc >= (fromPhoto ? 2.2 : 1.2));
      if (strong) matched = top;
    }
  }
  if (matched) {
    let [ui, amt] = chooseUnit(matched, parsedPart);
    // For photo estimates, prefer the visually estimated grams if the chosen household unit differs wildly (>45%)
    if (fromPhoto && estG > 0 && matched.per === '100g') {
      const chosenG = calc(matched, amt, ui).g || 0;
      if (!chosenG || Math.abs(chosenG - estG) / estG > 0.45) {
        const gi = gIdx(matched);
        if (gi >= 0) { ui = gi; amt = Math.round(estG); }
      }
    }
    return {
      heard: String(item.heard || q || baseName),
      origWords: q || baseName,
      p: parsedPart,
      food: matched,
      ui, amt, estG,
      note: item.note || '',
      alts: hits.slice(1).map(h => h.id),
      onlineAlts: [],
      checking: false
    };
  }
  const ai = aiFoodObj(item);
  return {
    heard: String(item.heard || q || baseName),
    origWords: q || baseName,
    p: parsedPart,
    food: ai.food,
    ui: ai.ui, amt: ai.amt, estG,
    note: item.note || '',
    alts: hits.slice(0, 4).map(h => h.id),
    onlineAlts: [],
    checking: !!brand && navigator.onLine !== false
  };
}

// ---------------------------------------------------------------- live scanner
let scanStream = null, scanTimer = null, scanTrack = null, scanGen = 0, scanning = false, actx = null;
let scanTorchOn = false, scanZoomOn = false, scanZoomMax = 1, scanMfr = null, scanDet = null, scanTick = 0, lastWeakCode = '';
let scanCv = null, scanCtx = null, wasmReady = null;
const WASM_OPTS = {formats: ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'Code128', 'Code39', 'ITF'], tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 1};
function initWasmScanner() {
  if (wasmReady || !window.ZXingWASM) return wasmReady;
  wasmReady = Promise.resolve(window.ZXingWASM.prepareZXingModule({
    overrides: {locateFile: p => 'vendor/' + p},
    fireImmediately: true
  })).then(() => true).catch(() => false);
  return wasmReady;
}
async function decodeImageDataWasm(imgData, invert = false) {
  if (!window.ZXingWASM) return null;
  const ok = await initWasmScanner();
  if (!ok) return null;
  try {
    let input = imgData;
    if (invert) {
      const d = new Uint8ClampedArray(imgData.data);
      for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; }
      input = {data: d, width: imgData.width, height: imgData.height};
    }
    const hits = await window.ZXingWASM.readBarcodes(input, WASM_OPTS);
    if (hits && hits.length && hits[0].text) {
      const fmt = String(hits[0].format || '');
      const strong = /^(EAN|UPC)/i.test(fmt) && hits[0].isValid !== false;
      return {text: hits[0].text, strong};
    }
  } catch {}
  return null;
}
function beep() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 1100; g.gain.value = .15; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + .12); } catch {} }
function getZXingReader() {
  if (scanMfr || !window.ZXing) return scanMfr;
  const Z = window.ZXing, hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
    Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.EAN_8,
    Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF
  ]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  scanMfr = new Z.MultiFormatReader();
  scanMfr.setHints(hints);
  return scanMfr;
}
function getNativeDetector() {
  if (scanDet !== null) return scanDet;
  if ('BarcodeDetector' in window) {
    try { scanDet = new window.BarcodeDetector({formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf']}); }
    catch { scanDet = undefined; }
  } else scanDet = undefined;
  return scanDet;
}
// Contrast-stretched grayscale luminance buffer for fast, glare-resistant 1D barcode decoding
function canvasToGray(ctx, w, h) {
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8ClampedArray(w * h);
  let lo = 255, hi = 0;
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    const y = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    gray[i] = y;
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  const span = hi - lo;
  if (span > 18 && span < 220) {
    const scale = 255 / span;
    for (let i = 0; i < gray.length; i++) gray[i] = Math.min(255, Math.max(0, ((gray[i] - lo) * scale) | 0));
  }
  return gray;
}
function decodeGrayZXing(gray, w, h, mode = 'global') {
  const Z = window.ZXing, mfr = getZXingReader();
  if (!Z || !mfr) return null;
  const base = new Z.RGBLuminanceSource(gray, w, h);
  const src = mode === 'invert' ? new Z.InvertedLuminanceSource(base) : base;
  const bin = mode === 'hybrid' ? new Z.HybridBinarizer(src) : new Z.GlobalHistogramBinarizer(src);
  try {
    const res = mfr.decodeWithState(new Z.BinaryBitmap(bin));
    if (res) return {text: res.getText(), fmt: res.getBarcodeFormat()};
  } catch {}
  return null;
}
function rotateGray90(gray, w, h) {
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) out[x * h + (h - 1 - y)] = gray[row + x];
  }
  return out;
}
// Compute the exact video source crop matching the center .scanframe box (handles object-fit: cover on phones)
function videoRoi(v, wide = false) {
  const vw = v.videoWidth, vh = v.videoHeight;
  if (!vw || !vh) return null;
  const ew = v.clientWidth || vw, eh = v.clientHeight || vh;
  const scale = Math.max(ew / vw, eh / vh);
  const visW = ew / scale, visH = eh / scale;
  const visX = (vw - visW) / 2, visY = (vh - visH) / 2;
  const fracW = wide ? 0.94 : 0.86, fracH = wide ? 0.65 : 0.44;
  const sw = Math.max(64, Math.round(visW * fracW));
  const sh = Math.max(64, Math.round(visH * fracH));
  const sx = Math.max(0, Math.round(visX + (visW - sw) / 2));
  const sy = Math.max(0, Math.round(visY + (visH - sh) * (wide ? 0.46 : 0.42)));
  return {sx, sy, sw: Math.min(sw, vw - sx), sh: Math.min(sh, vh - sy)};
}
async function scanVideoFrame(gen) {
  if (!scanning || gen !== scanGen) return;
  const v = $('video');
  if (!v.videoWidth || !v.videoHeight || v.readyState < 2) return;
  const step = scanTick++ % 4;
  const roi = videoRoi(v, step === 2);
  if (!roi) return;
  const tw = Math.min(720, roi.sw), th = Math.max(120, Math.round(tw * roi.sh / roi.sw));
  if (!scanCv) { scanCv = document.createElement('canvas'); scanCtx = scanCv.getContext('2d', {willReadFrequently: true}); }
  if (scanCv.width !== tw || scanCv.height !== th) { scanCv.width = tw; scanCv.height = th; }
  scanCtx.drawImage(v, roi.sx, roi.sy, roi.sw, roi.sh, 0, 0, tw, th);

  let found = null;
  // 1. Primary engine: ZXing-C++ WebAssembly (decodes angled, curved, vertical, inverted, and low-contrast 1D UPC/EAN in ~10ms!)
  if (window.ZXingWASM) {
    const frame = scanCtx.getImageData(0, 0, tw, th);
    found = await decodeImageDataWasm(frame, false);
    if (!found && step === 3) found = await decodeImageDataWasm(frame, true);
  }
  // 2. Hardware native BarcodeDetector fallback
  if (!found) {
    const det = getNativeDetector();
    if (det) {
      try {
        const hits = await det.detect(scanCv);
        if (hits && hits.length && hits[0].rawValue) found = {text: hits[0].rawValue, strong: true};
      } catch {}
    }
  }
  // 3. Pure-JS ZXing fallback if WASM is still loading
  if (!found && window.ZXing) {
    const gray = canvasToGray(scanCtx, tw, th);
    const Z = window.ZXing;
    const isStrongFmt = f => f === Z.BarcodeFormat.EAN_13 || f === Z.BarcodeFormat.UPC_A || f === Z.BarcodeFormat.EAN_8 || f === Z.BarcodeFormat.UPC_E;
    let res = null;
    if (step === 0 || step === 2) res = decodeGrayZXing(gray, tw, th, 'global');
    else if (step === 1) res = decodeGrayZXing(gray, tw, th, 'hybrid');
    else {
      res = decodeGrayZXing(rotateGray90(gray, tw, th), th, tw, 'global') || decodeGrayZXing(gray, tw, th, 'invert');
    }
    if (res && res.text) found = {text: res.text, strong: isStrongFmt(res.fmt)};
  }
  if (!scanning || gen !== scanGen || !found) return;
  const clean = String(found.text).replace(/\s+/g, '');
  if (!/^[0-9A-Za-z-]{6,20}$/.test(clean)) return;
  if (!found.strong) {
    if (lastWeakCode !== clean) { lastWeakCode = clean; return; }
  }
  scanning = false;
  onCode(clean);
}
async function applyTrackOpt(opts) {
  if (!scanTrack?.applyConstraints) return false;
  try { await scanTrack.applyConstraints({advanced: [opts]}); return true; } catch { return false; }
}
async function openScanner() {
  const gen = ++scanGen;
  closeScanner(true);
  initWasmScanner();
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch {}
  $('scanner').hidden = false; syncBodyLock();
  $('scanTxt').textContent = 'Starting camera…';
  $('scanTorch').hidden = true; $('scanZoom').hidden = true;
  scanTorchOn = false; scanZoomOn = false; scanTick = 0; lastWeakCode = '';
  if (!navigator.mediaDevices?.getUserMedia) {
    $('scanTxt').textContent = 'Live camera unavailable here — tap Snap photo or Type code below.';
    return;
  }
  const tries = [
    {audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1280}, height: {ideal: 720}}},
    {audio: false, video: {facingMode: 'environment'}},
    {audio: false, video: true}
  ];
  let stream = null, lastErr = null;
  for (const c of tries) {
    try { stream = await navigator.mediaDevices.getUserMedia(c); break; } catch (e) { lastErr = e; }
  }
  if (gen !== scanGen) { if (stream) stream.getTracks().forEach(t => t.stop()); return; }
  if (!stream) {
    $('scanTxt').textContent = /Permission|NotAllowed/i.test((lastErr?.name || '') + (lastErr?.message || ''))
      ? 'Camera access is off. Enable it in Settings › Safari › Camera, or tap Snap photo.'
      : 'Couldn’t start camera — tap Snap photo or Type code below.';
    return;
  }
  scanStream = stream;
  scanTrack = stream.getVideoTracks()[0] || null;
  const v = $('video');
  v.setAttribute('playsinline', ''); v.setAttribute('autoplay', ''); v.muted = true; v.playsInline = true;
  v.srcObject = stream;
  try { await v.play(); } catch {}
  // Wait briefly for video dimensions (max 4s, never hangs forever like ZXing playVideoOnLoadAsync)
  for (let i = 0; i < 40 && gen === scanGen && !(v.videoWidth > 0); i++) await new Promise(r => setTimeout(r, 100));
  if (gen !== scanGen) return;
  // Configure continuous focus, default 1.8x zoom on multi-lens phones (fixes iPhone close-focus blur!), and torch
  const cap = scanTrack?.getCapabilities?.() || {};
  if (cap.focusMode?.includes?.('continuous')) applyTrackOpt({focusMode: 'continuous'});
  if (cap.torch) { $('scanTorch').hidden = false; $('scanTorch').classList.remove('on'); }
  if (cap.zoom && cap.zoom.max >= 1.5) {
    scanZoomMax = Math.min(2, cap.zoom.max);
    $('scanZoom').hidden = false;
    scanZoomOn = await applyTrackOpt({zoom: scanZoomMax});
    $('scanZoom').textContent = scanZoomOn ? `${r1(scanZoomMax)}×` : '1×';
    $('scanZoom').classList.toggle('on', scanZoomOn);
  }
  scanning = true;
  $('scanTxt').textContent = 'Point at a barcode (hold 6–10 inches away)';
  const loop = async () => {
    if (!scanning || gen !== scanGen) return;
    await scanVideoFrame(gen);
    if (scanning && gen === scanGen) scanTimer = setTimeout(loop, 170);
  };
  scanTimer = setTimeout(loop, 200);
}
function closeScanner(keepOpen = false) {
  scanning = false; clearTimeout(scanTimer); scanTimer = null;
  if (scanStream) { scanStream.getTracks().forEach(t => { try { t.stop(); } catch {} }); scanStream = null; }
  scanTrack = null;
  const v = $('video'); if (v) { try { v.pause(); } catch {} v.srcObject = null; }
  if (!keepOpen) { scanGen++; $('scanner').hidden = true; syncBodyLock(); }
}
async function decodeBarcodeFromFile(file) {
  if (!file) return;
  $('scanTxt').textContent = 'Reading barcode from photo…';
  scanning = false; clearTimeout(scanTimer);
  try {
    const imgData = await resizeImage(file, 1400);
    const img = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = imgData.dataUrl; });
    const cv = document.createElement('canvas'), ctx = cv.getContext('2d', {willReadFrequently: true});
    const regions = [
      [0, 0, img.width, img.height],
      [img.width * 0.1, img.height * 0.2, img.width * 0.8, img.height * 0.6],
      [img.width * 0.15, img.height * 0.3, img.width * 0.7, img.height * 0.4]
    ];
    let code = null;
    if (window.ZXingWASM) {
      for (const [x, y, w, h] of regions) {
        const tw = Math.min(1100, Math.round(w)), th = Math.max(80, Math.round(tw * h / w));
        cv.width = tw; cv.height = th;
        ctx.drawImage(img, x, y, w, h, 0, 0, tw, th);
        const frame = ctx.getImageData(0, 0, tw, th);
        const hit = await decodeImageDataWasm(frame, false) || await decodeImageDataWasm(frame, true);
        if (hit?.text) { code = hit.text; break; }
      }
    }
    if (!code) {
      const det = getNativeDetector();
      if (det) {
        try { const h = await det.detect(img); if (h?.length && h[0].rawValue) code = h[0].rawValue; } catch {}
      }
    }
    if (!code && window.ZXing) {
      for (const [x, y, w, h] of regions) {
        const tw = Math.min(1000, Math.round(w)), th = Math.max(80, Math.round(tw * h / w));
        cv.width = tw; cv.height = th;
        ctx.drawImage(img, x, y, w, h, 0, 0, tw, th);
        const gray = canvasToGray(ctx, tw, th);
        const hit = decodeGrayZXing(gray, tw, th, 'global')
          || decodeGrayZXing(gray, tw, th, 'hybrid')
          || decodeGrayZXing(rotateGray90(gray, tw, th), th, tw, 'global')
          || decodeGrayZXing(gray, tw, th, 'invert');
        if (hit?.text) { code = hit.text; break; }
      }
    }
    // Optional Gemini fallback: read the printed UPC/EAN digits directly if barcode bars were glossy/curved
    if (!code && (S.geminiKey || '').trim() && navigator.onLine !== false) {
      try {
        const r = await callGemini([
          {inline_data: {mime_type: 'image/jpeg', data: imgData.b64}},
          {text: 'Read the UPC or EAN barcode number in this photo. Return strict JSON: {"code":"digits only or empty string"}'}
        ], 64);
        const digits = String(r?.code || '').replace(/\D/g, '');
        if (digits.length >= 8 && digits.length <= 14) code = digits;
      } catch {}
    }
    if (code) return onCode(code);
    toast('Couldn’t read a barcode in that photo. Try holding steadier or tap Type code.');
    openScanner();
  } catch {
    toast('Couldn’t open that photo. Tap Type code instead.');
    openScanner();
  }
}
async function onCode(code) {
  beep(); if (navigator.vibrate) navigator.vibrate(60);
  $('scanTxt').textContent = `Found ${code}. Looking it up…`;
  closeScanner(true);
  let food = null, offline = false;
  try { food = await lookupCode(code); } catch { offline = true; }
  closeScanner();
  if (food) openFood(food);
  else if (offline) { toast('You’re offline, so the barcode can’t be looked up.'); }
  else openCustom({code});
}
$('scanClose').onclick = () => closeScanner();
$('scanTorch').onclick = async () => {
  scanTorchOn = !scanTorchOn;
  const ok = await applyTrackOpt({torch: scanTorchOn});
  if (!ok) scanTorchOn = !scanTorchOn;
  $('scanTorch').classList.toggle('on', scanTorchOn);
};
$('scanZoom').onclick = async () => {
  scanZoomOn = !scanZoomOn;
  const ok = await applyTrackOpt({zoom: scanZoomOn ? scanZoomMax : 1});
  if (!ok) scanZoomOn = !scanZoomOn;
  $('scanZoom').textContent = scanZoomOn ? `${r1(scanZoomMax)}×` : '1×';
  $('scanZoom').classList.toggle('on', scanZoomOn);
};
$('video').onclick = () => { if (scanTrack) applyTrackOpt({focusMode: 'continuous'}); };
$('scanSnap').onclick = () => { closeScanner(true); $('scanSnapIn').click(); };
$('scanSnapIn').onchange = e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) decodeBarcodeFromFile(f); else openScanner(); };
$('scanPhoto').onclick = () => { closeScanner(); openPhoto(); };
$('scanType').onclick = () => {
  closeScanner(); show('shPick'); $('pkTitle').textContent = 'Enter a barcode'; $('pkQ').value = ''; $('pkQ').placeholder = 'Enter barcode number'; $('pkQ').inputMode = 'numeric'; pkMode = 'code';
  $('pkList').innerHTML = '<button class="btn" id="pkGo">Look it up</button>';
  setTimeout(() => $('pkQ').focus(), 300);
};

// ---------------------------------------------------------------- speech
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let rec = null, live = false, heard = '', silence = null, spItems = [], watchdog = null, spErr = false, manualStop = false, spT = null, lastParsed = '';
// iPhone Home Screen apps expose webkitSpeechRecognition, but iOS WebKit silently drops its audio after onstart.
// Go straight to native keyboard dictation on iOS standalone PWAs, and remember failures for 3 days elsewhere.
const srBroken = () => { const t = ls.get('srBroken', 0); return t && Date.now() - t < 3 * 864e5; };
function abortRec() {
  clearTimeout(silence); clearTimeout(watchdog); clearTimeout(spT);
  const r = rec; rec = null; live = false; manualStop = false;
  $('micBig').classList.remove('live');
  if (r) { try { r.abort(); } catch {} }
}
function stopRec() {
  clearTimeout(silence); clearTimeout(watchdog); manualStop = true;
  if (rec && live) { try { rec.stop(); } catch {} }
}
function clearSpeakResults() {
  spItems = []; lastParsed = '';
  $('spResults').innerHTML = ''; $('spLog').hidden = true; $('spMeal').hidden = true; $('spMealL').hidden = true;
  $('spClear').hidden = !$('spText').value.trim();
}
function keyboardMode(msg) {
  abortRec(); $('micBig').hidden = true; $('micBig').classList.add('off');
  $('said').textContent = msg || 'Tap the box below, then tap the 🎤 on your keyboard (or type).';
  $('spHint').hidden = false;
  $('spRetry').hidden = !SR || (IOS && STANDALONE);
  // Desktop benefits from autofocus; on iOS let the user tap the box directly so the keyboard & dictation mic bind reliably
  if (!IOS) setTimeout(() => { if (stack.includes('shSpeak')) $('spText').focus(); }, 320);
}
function openSpeak(meal) {
  abortRec(); $('spText').value = ''; clearSpeakResults(); heard = '';
  $('spMeal').value = meal || guessMeal(); $('spRetry').hidden = true; $('spHint').hidden = false;
  $('micBig').hidden = false; $('micBig').classList.remove('off');
  show('shSpeak');
  if (!SR || (IOS && STANDALONE)) keyboardMode(IOS ? 'Tap the box below, then tap the 🎤 on your keyboard to dictate.' : 'Type what you ate below, or use your keyboard’s dictation mic.');
  else if (srBroken()) keyboardMode();
  else startRec();
}
function srFailed(msg) {
  ls.set('srBroken', Date.now());
  keyboardMode(msg || 'Live mic didn’t receive audio. Tap the box below and use the 🎤 on your keyboard instead.');
}
function startRec() {
  abortRec(); spErr = false; manualStop = false;
  $('micBig').hidden = false; $('micBig').classList.remove('off'); $('spRetry').hidden = true;
  try {
    const r = new SR(); rec = r;
    r.lang = navigator.language || 'en-US'; r.interimResults = true; r.maxAlternatives = 1;
    r.continuous = !IOS; // continuous mode is unreliable on iPhone; one phrase at a time ends cleanly when you pause
    let started = false, gotSpeech = false;
    const markSpeech = () => { if (rec !== r) return; started = true; gotSpeech = true; clearTimeout(watchdog); ls.set('srBroken', 0); };
    // Do NOT clear watchdog on onstart: iOS WebKit often fires onstart while silently dropping all audio!
    r.onstart = () => { if (rec !== r) return; started = true; };
    r.onspeechstart = markSpeech;
    r.onresult = e => {
      if (rec !== r) return;
      markSpeech(); let interim = '', finalTxt = '';
      for (let i = 0; i < e.results.length; i++) { const res = e.results[i]; if (res.isFinal) finalTxt += res[0].transcript + ' '; else interim += res[0].transcript; }
      const txt = (finalTxt + interim).replace(/\s+/g, ' ').trim();
      if (txt) {
        heard = txt; $('said').textContent = heard; $('spText').value = heard; $('spClear').hidden = false;
      }
      clearTimeout(silence); silence = setTimeout(() => stopRec(), IOS ? 2500 : 2200);
    };
    r.onerror = e => {
      if (rec !== r) return;
      live = false; $('micBig').classList.remove('live'); clearTimeout(watchdog); clearTimeout(silence);
      if (e.error === 'aborted') { if (!manualStop && !gotSpeech && !heard) srFailed(); return; }
      if (e.error === 'no-speech' && heard) return; // let onend parse what was already heard
      spErr = true;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') srFailed('Microphone access is off. Tap the box below and use the 🎤 on your keyboard instead.');
      else if (e.error === 'no-speech') {
        if (IOS && !gotSpeech) srFailed();
        else $('said').textContent = 'Didn’t catch that. Tap the mic to try again, or dictate in the box below.';
      }
      else if (e.error === 'audio-capture') srFailed('Another app is using the mic. Tap the box below and use your keyboard 🎤 instead.');
      else if (e.error === 'network') $('said').textContent = 'Live mic needs internet. Tap the box below to type or use offline keyboard dictation.';
      else srFailed();
    };
    r.onend = () => {
      if (rec !== r) return;
      live = false; $('micBig').classList.remove('live'); clearTimeout(silence); clearTimeout(watchdog);
      if (heard) { $('said').textContent = '“' + heard + '”'; $('spText').value = heard; $('spClear').hidden = false; lastParsed = heard; parseAndShow(heard); }
      else if (!spErr) {
        if (!manualStop && !gotSpeech) srFailed();
        else if (manualStop) $('said').textContent = 'Nothing was heard. Tap the mic again, or dictate in the box below.';
        else $('said').textContent = 'Didn’t catch that. Tap the mic to try again, or dictate in the box below.';
      }
    };
    r.start(); live = true; $('micBig').classList.add('live'); $('said').textContent = 'Listening… (or tap the box below)';
    // Watchdog stays active until actual speech/results arrive (onstart alone is not enough on iOS)
    watchdog = setTimeout(() => { if (rec !== r || gotSpeech || heard) return; abortRec(); srFailed(); }, IOS ? 4500 : 6000);
  } catch { srFailed(); }
}
$('micBig').onclick = () => {
  if (live) return stopRec();
  if (!SR || (IOS && STANDALONE) || srBroken()) return keyboardMode();
  heard = ''; $('spText').value = ''; clearSpeakResults(); startRec();
};
$('spRetry').onclick = () => { ls.set('srBroken', 0); $('spRetry').hidden = true; $('spHint').hidden = false; heard = ''; $('spText').value = ''; clearSpeakResults(); startRec(); };
// Keyboard dictation & typing: never block on composition events (iOS dictation often omits compositionend)
function runSpText(blur) {
  clearTimeout(spT);
  const t = $('spText').value.trim();
  $('spClear').hidden = !t;
  if (!t) { clearSpeakResults(); $('said').textContent = $('micBig').hidden ? 'Tap the box below, then tap the 🎤 on your keyboard (or type).' : 'Tap the mic or type in the box below.'; return; }
  $('said').textContent = '“' + t + '”';
  if (blur) $('spText').blur();
  lastParsed = t;
  parseAndShow(t);
}
$('spText').addEventListener('focus', () => { if (live) abortRec(); });
$('spText').addEventListener('input', () => {
  clearTimeout(spT);
  const t = $('spText').value.trim();
  $('spClear').hidden = !t;
  if (!t) { clearSpeakResults(); $('said').textContent = $('micBig').hidden ? 'Tap the box below, then tap the 🎤 on your keyboard (or type).' : 'Tap the mic or type in the box below.'; return; }
  $('said').textContent = 'Finding foods…';
  spT = setTimeout(() => { const cur = $('spText').value.trim(); if (cur.length > 1) runSpText(false); }, 1000);
});
$('spText').addEventListener('change', () => { const t = $('spText').value.trim(); if (t.length > 1 && t !== lastParsed) runSpText(false); });
$('spText').addEventListener('blur', () => { const t = $('spText').value.trim(); if (t.length > 1 && t !== lastParsed) runSpText(false); });
$('spText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runSpText(true); } });
$('spParse').onclick = () => runSpText(true);
$('spClear').onclick = () => { $('spText').value = ''; clearSpeakResults(); $('said').textContent = $('micBig').hidden ? 'Tap the box below, then tap the 🎤 on your keyboard (or type).' : 'Tap the mic or type in the box below.'; $('spText').focus(); };

// --- local parser: "two scrambled eggs and a cup of oatmeal" -> foods with amounts
const NUMW = {a:1,an:1,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,half:.5,quarter:.25,third:1/3,couple:2,few:3,dozen:12,single:1,double:2};
const UNITS = [
  [/^(g|gram|grams)$/, 'g', 1], [/^(kg|kilo|kilos|kilograms?)$/, 'g', 1000], [/^(oz|ounce|ounces)$/, 'oz', 28.35], [/^(lb|lbs|pound|pounds)$/, 'g', 453.6],
  [/^(ml|milliliters?)$/, 'g', 1], [/^(cups?)$/, 'cup'], [/^(tbsp|tablespoons?|tbs|spoonfuls?)$/, 'tbsp'], [/^(tsp|teaspoons?)$/, 'tsp'],
  [/^(slices?)$/, 'slice'], [/^(pieces?|pcs?|nuggets?|bites?|chunks?)$/, 'piece'], [/^(bowls?)$/, 'cup', 0, 1.5], [/^(cans?)$/, 'can'], [/^(scoops?)$/, 'scoop'],
  [/^(servings?|portions?)$/, 'serving'], [/^(bars?)$/, 'bar'], [/^(handfuls?)$/, 'g', 30], [/^(glass|glasses)$/, 'cup', 0, 1], [/^(mugs?)$/, 'cup', 0, 1.25],
  [/^(bottles?)$/, 'bottle'], [/^(bags?)$/, 'bag'], [/^(containers?|tubs?)$/, 'container'], [/^(pouch|pouches)$/, 'pouch'], [/^(pints?)$/, 'cup', 0, 2],
  [/^(links?)$/, 'link'], [/^(wings?)$/, 'wing'], [/^(thighs?)$/, 'thigh'], [/^(drumsticks?)$/, 'drumstick'], [/^(cloves?)$/, 'clove'],
  [/^(fillets?|filets?)$/, 'fillet'], [/^(patty|patties)$/, 'patty'], [/^(strips?|tenders?|fingers?)$/, 'strip'], [/^(sticks?)$/, 'stick'], [/^(breasts?)$/, 'breast'], [/^(packets?|packs?)$/, 'packet']];
const UNIT_RE = {
  tbsp: /\b(tbsp|tablespoon)/i, tsp: /\b(tsp|teaspoon)/i, cup: /\bcups?\b/i, slice: /\bslices?\b/i,
  strip: /\b(strips?|tenders?|fingers?)\b/i, piece: /\b(pieces?|nuggets?|bites?|chunks?)\b/i,
  can: /\bcans?\b/i, bottle: /\bbottles?\b/i, container: /\bcontainers?\b/i,
  bag: /\bbags?\b/i, pouch: /\bpouch/i, bar: /\bbars?\b/i, scoop: /\bscoops?\b/i,
  fillet: /\b(fillets?|filets?)\b/i, patty: /\bpatt(y|ies)\b/i, stick: /\bsticks?\b/i, breast: /\bbreasts?\b/i,
  packet: /\bpackets?\b/i, link: /\blinks?\b/i, wing: /\bwings?\b/i, thigh: /\bthighs?\b/i,
  drumstick: /\bdrumsticks?\b/i, clove: /\bcloves?\b/i, serving: /\bservings?\b/i,
};
const SIZES = /^(small|medium|large|extra|jumbo|regular|big)$/;
const FALLBACK_G = {cup: 200, tbsp: 15, tsp: 5, slice: 30, strip: 30, piece: 40, can: 340, bottle: 355, container: 170, bag: 30, pouch: 85, scoop: 30, serving: 100, bar: 45, fillet: 140, patty: 110, stick: 10, breast: 170, packet: 30, link: 35, wing: 35, thigh: 115, drumstick: 95, clove: 3};
const PROTECT = ['mac and cheese','macaroni and cheese','peanut butter and jelly','salt and pepper','sweet and sour','rice and beans','fish and chips','half and half','bacon egg and cheese','bacon, egg and cheese','ham and cheese','chips and salsa','biscuits and gravy','pork and beans','spaghetti and meatballs','chicken and rice','franks and beans','cookies and cream','beans and rice','steak and eggs'];
const SPOKEN_FIX = [
  [/\bjust\s+bear\b/g, 'just bare'],
  [/\bfair\s+life\b/g, 'fairlife'],
  [/\bchick\s+filet\b|\bchick\s+fil\s+a\b|\bchick\s+fill\s+a\b/g, 'chick-fil-a'],
  [/\boil\s+coast\b|\boy\s+cose\b|\boykos\b/g, 'oikos'],
  [/\bshow\s+bonnie\b|\bcho\s+bonnie\b/g, 'chobani'],
  [/\bfoggy\b(?=\s+(?:greek|yogurt|total|0%|2%|5%))/g, 'fage'],
  [/\bdaves?\s+killer\b/g, "dave's killer"],
  [/\btrader\s+joes?\b/g, "trader joe's"],
  [/\bboars?\s+head\b/g, "boar's head"],
  [/\bsweet\s+baby\s+rays?\b/g, "sweet baby ray's"],
  [/\bg\s+hues\b|\bg\s+huge\b/g, 'g hughes'],
  [/\bpb\s+2\b|\bpb\s+two\b/g, 'pb2'],
  [/\bcheez\s+its?\b|\bcheese\s+its?\b/g, 'cheez-it'],
  [/\bkirk\s+land\b/g, 'kirkland'],
  [/\bwegman'?s\b/g, 'wegmans'],
  [/\breal\s+good\b/g, 'realgood'],
  [/\bkodiak\s+cakes?\b/g, 'kodiak'],
  [/\bcoca\s+cola\b/g, 'coca-cola'],
  [/\bmcdonalds\b/g, "mcdonald's"],
  [/\bcooked\s+(?:in|with)\s+/g, ', '],
  [/\bmade\s+with\s+/g, ', '],
  [/\bserved\s+with\s+/g, ', '],
  [/\bwashed\s+down\s+with\s+/g, ', '],
  [/\ba\s+side\s+of\s+/g, ', '],
  [/\bon\s+the\s+side\b/g, ' '],
  [/\bheaping\s+/g, ''],
  [/\b(over\s+easy|sunny\s+side\s+up|medium\s+rare|well\s+done)\b/g, ' ']
];
function normSpoken(s) {
  const numVal = w => /^\d+(\.\d+)?$/.test(w) ? +w : (NUMW[w] ?? null);
  SPOKEN_FIX.forEach(([re, rep]) => { s = s.replace(re, rep); });
  // spoken percent milk: "two percent milk" -> "2% milk"
  s = s.replace(/\b(one|two|1|2)\s+percent\b/g, (_, n) => (n === 'one' || n === '1' ? '1%' : '2%'));
  s = s.replace(/\bfluid\s+ounces?\b|\bfl\.?\s*oz\b/g, 'oz');
  // compound spoken numbers: "two hundred fifty" -> "250", "twenty five" -> "25"
  s = s.replace(/\b(a|an|one|two|three|four|five|six|seven|eight|nine)\s+hundred(?:\s+(?:and\s+)?(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety))?(?:\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen))?\b/g,
    (_, h, tens, ones) => String((NUMW[h] || 1) * 100 + (tens ? NUMW[tens] : 0) + (ones ? NUMW[ones] : 0)));
  s = s.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+(one|two|three|four|five|six|seven|eight|nine)\b/g,
    (_, tens, ones) => String(NUMW[tens] + NUMW[ones]));
  // "a cup and a half of pasta" -> "1.5 cup of pasta" (must run before splitting on "and")
  const uWords = 'cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|slices?|pieces?|strips?|tenders?|fingers?|bowls?|cans?|glasses?|mugs?|scoops?|bars?|bottles?';
  s = s.replace(new RegExp(`\\b(a|an|one|two|three|four|\\d+)\\s+(${uWords})\\s+and\\s+(?:a|one)\\s+(half|quarter|third)\\b`, 'g'),
    (_, n, u, fr) => `${(numVal(n) || 1) + NUMW[fr]} ${u}`);
  // "one and a half", "2 and a quarter", "two and three quarters"
  s = s.replace(/\b(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+and\s+(?:a|one)\s+(half|quarter|third)\b/g,
    (_, n, fr) => String((numVal(n) || 1) + NUMW[fr]));
  s = s.replace(/\b(one|two|three|four|five|\d+)\s+and\s+three\s+quarters?\b/g,
    (_, n) => String((numVal(n) || 1) + 0.75));
  s = s.replace(/\bthree\s+quarters?\b/g, '0.75');
  s = s.replace(/\btwo\s+thirds?\b/g, '0.67');
  return s;
}
const GLUED_RE = /^(\d+(?:\.\d+)?)(g|grams?|kg|oz|ounces?|lbs?|ml|cups?|tbsp|tsp)$/;
const isUnitTok = w => UNITS.some(([re]) => re.test(w));
const isNumTok = w => /^\d+(?:\.\d+)?$/.test(w) || /^\d+\/\d+$/.test(w) || (w in NUMW && w !== 'a' && w !== 'an' && w !== 'single' && w !== 'double');
const isFoodTok = w => !!w && w !== '&' && w !== 'of' && w !== 'a' && w !== 'an' && w !== 'the' && w !== 'some' && !isNumTok(w) && !GLUED_RE.test(w) && !SIZES.test(w) && !isUnitTok(w);
function isProtectedQty(words, i) {
  const w = words[i], prev = words[i - 1] || '', next = words[i + 1] || '';
  if (/%/.test(w)) return true;
  if (w === 'a' && next === 'la') return true;
  if (w === 'quarter' && /^pounder/.test(next)) return true;
  if (w === '21' && next === 'whole') return true;
  if ((w === '5' || w === 'five') && next === 'guys') return true;
  if ((w === '7' || w === 'seven') && next === 'up') return true;
  if (w === '100' && /^(calorie|cal|percent)/.test(next)) return true;
  if ((w === '1000' || w === 'thousand') && next === 'island') return true;
  if (/^(15|20|25|26|30|32|40|42)g$/.test(w) && /^(power|elite|fairlife|premier|protein|oikos|pro|muscle|quest|core|shake|bar|yogurt)$/.test(prev)) return true;
  if (/^(of|in|on|at|to|for|per|or|a|an|the|my|some|about|around|&)$/.test(prev)) return true;
  if (isNumTok(prev) || prev === 'half' || prev === 'quarter' || prev === 'third' || prev === 'couple' || prev === 'few' || prev === 'dozen') return true;
  return false;
}
function splitOnQuantities(chunk) {
  const words = chunk.split(/\s+/).filter(Boolean);
  if (words.length < 3) return [chunk];
  const hasFoodAfter = idx => {
    let k = idx;
    // Skip leading quantity/unit/size/of tokens for the candidate next item
    for (let s = 0; s < 3 && k < words.length; s++) {
      if (isNumTok(words[k]) || words[k] === 'a' || words[k] === 'an' || words[k] === 'of') k++;
      else break;
    }
    if (k < words.length && GLUED_RE.test(words[k])) k++;
    if (k < words.length && SIZES.test(words[k])) k++;
    if (k < words.length && isUnitTok(words[k])) k++;
    if (k < words.length && words[k] === 'of') k++;
    if (k < words.length && SIZES.test(words[k])) k++;
    for (; k < words.length; k++) if (isFoodTok(words[k])) return true;
    return false;
  };
  const out = []; let cur = [], curHasFood = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const startsQty = isNumTok(w) || GLUED_RE.test(w) || w === 'a' || w === 'an';
    if (i > 0 && curHasFood && startsQty && !isProtectedQty(words, i) && hasFoodAfter(i)) {
      out.push(cur.join(' '));
      cur = [w]; curHasFood = false;
    } else {
      cur.push(w);
      if (isFoodTok(w)) curHasFood = true;
    }
  }
  if (cur.length) out.push(cur.join(' '));
  return out;
}
function splitFoods(t) {
  let s = ' ' + t.toLowerCase().replace(/[“”"?!]/g, ' ') + ' ';
  let meal = null;
  const mm = s.match(/\bfor (breakfast|lunch|dinner|a snack|snack)\b/); if (mm) meal = mm[1].includes('snack') ? 'Snacks' : mm[1][0].toUpperCase() + mm[1].slice(1);
  s = s.replace(/\b(for (breakfast|lunch|dinner|a snack|snack)|this morning|tonight|today|earlier|i(?:'m| am) having|i (?:just )?(?:had|ate|drank|finished|grabbed|picked up)|i've had|we had|ended up having|just (?:had|ate)|after that|and then|then|also|like|about|around|approximately|roughly|maybe|um+|uh+)\b/g, ' ');
  PROTECT.forEach(p => { s = s.replace(new RegExp('\\b' + p.replace(/,/g, ',?') + '\\b', 'g'), p.replace(/,/g, '').replace(/ and /g, ' & ')); });
  s = normSpoken(s);
  const raw = s.split(/,|;|\.(?=\s|$)|\band\b|\bplus\b|\bwith\b|\balong with\b|\btopped with\b|\n/)
    .map(x => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const parts = [];
  for (const ch of raw) {
    for (const sub of splitOnQuantities(ch)) {
      const clean = sub.replace(/&/g, 'and').replace(/\s+/g, ' ').trim();
      if (clean && !/^(and|with|a|an|some|\d+(?:\.\d+)?|one|two|three|four|five)$/.test(clean)) parts.push(clean);
    }
  }
  return {meal, parts};
}
function parsePart(txt) {
  const w = txt.split(/\s+/).filter(Boolean); let amt = null, amtWord = null, unit = null, uMult = 1, gramsPer = 0, size = null;
  let i = 0;
  const num = s => { if (/^\d+(\.\d+)?$/.test(s)) return +s; if (/^\d+\/\d+$/.test(s)) { const [a, b] = s.split('/'); return b > 0 ? a / b : null; } if (GLUED_RE.test(s)) return null; return NUMW[s] ?? null; };
  // leading amount like "2", "1 1/2", "a half", "half a", "two"
  for (; i < w.length && i < 3; i++) {
    const n = num(w[i]);
    if (n == null) { if (w[i] === 'of' && amt != null) continue; break; }
    if (amt == null) { amt = n; amtWord = w[i]; }
    else if (n < 1) amt = (amtWord === 'a' || amtWord === 'an') ? n : amt + n;
    else amt = (w[i] === 'a' || w[i] === 'an') ? amt : amt * n;
    if (w[i] !== 'a' && w[i] !== 'an') amtWord = w[i];
  }
  const glued = w[i] && w[i].match(GLUED_RE); if (glued) { amt = +glued[1]; w[i] = glued[2]; }
  if (w[i] && SIZES.test(w[i])) { size = w[i]; i++; }
  if (w[i]) for (const [re, u, g, mult] of UNITS) if (re.test(w[i])) { unit = u; gramsPer = g || 0; uMult = mult || 1; i++; break; }
  if (w[i] === 'of') i++;
  if (!size && w[i] && SIZES.test(w[i])) { size = w[i]; i++; }
  let tail = w.slice(i);
  // trailing portion like "chicken breast 6 oz" or "white rice 1 cup" or "chicken 150g"
  if (amt == null && !unit && tail.length >= 2) {
    const last = tail[tail.length - 1], prev = tail[tail.length - 2];
    const gM = last.match(GLUED_RE);
    const isProtSpec = gM && /^(15|20|25|26|30|32|40|42)$/.test(gM[1]) && gM[2] === 'g' && /^(power|elite|fairlife|premier|protein|oikos|pro|muscle|quest|core|shake|bar|yogurt)$/.test(prev);
    if (gM && !isProtSpec) {
      for (const [re, u, g, mult] of UNITS) if (re.test(gM[2])) { amt = +gM[1]; unit = u; gramsPer = g || 0; uMult = mult || 1; tail = tail.slice(0, -1); break; }
    } else if (tail.length >= 3) {
      const pn = num(prev);
      if (pn != null && prev !== 'a' && prev !== 'an') {
        for (const [re, u, g, mult] of UNITS) if (re.test(last)) { amt = pn; unit = u; gramsPer = g || 0; uMult = mult || 1; tail = tail.slice(0, -2); break; }
      }
    }
  }
  const rest = tail.join(' ').trim();
  return {amt: amt ?? 1, unit, gramsPer, uMult, size, words: rest || txt};
}
// Fallback for unpunctuated food lists without numbers/articles (e.g. "eggs bacon toast" or "chicken breast white rice broccoli")
function splitRunOnFoods(wordsStr) {
  const words = wordsStr.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 12) return null;
  const validSeg = (seg) => {
    const qt = qTokens(seg);
    if (!qt.length) return false;
    const h = search(seg, 'all', 2);
    if (!h.length) return false;
    const top = getFood(h[0].id);
    if (!top) return false;
    const isGen = top.src === 'found' || top.src === 'fndds' || top.src === 'sr';
    if (qt.length === 1) return isGen && h[0].sc >= 1.2;
    if (isGen) {
      if (h[0].sc < 1.0) return false;
      // Reject composite dishes that add unasked-for core words (e.g. "eggs bacon" matching "Egg burrito, with bacon")
      const core = tokz(top.name.split(',')[0]).filter(w => !/^(raw|cooked|baked|grilled|fried|roasted|steamed|plain|ns|nfs|whole|fresh|lean|fat|free|low|reduced)$/.test(w));
      return !core.length || core.every(cw => qt.some(q => tokMatch(q, cw)));
    }
    // For brands/restaurants, require >=3 words or >=60% name coverage so a bare brand name never splits from its product
    const fToks = tokz(top.name).length || 1;
    return h[0].sc >= 1.2 && (qt.length >= 3 || qt.length / fToks >= 0.6);
  };
  const out = []; let i = 0;
  while (i < words.length) {
    let found = 0;
    const maxLen = Math.min(5, words.length - i);
    for (let len = maxLen; len >= 1; len--) {
      if (len === words.length) continue;
      if (validSeg(words.slice(i, i + len).join(' '))) { found = len; break; }
    }
    if (!found) return null;
    out.push(words.slice(i, i + found).join(' '));
    i += found;
    if (out.length > 6) return null;
  }
  return out.length >= 2 ? out : null;
}
// pick the portion closest to one normal serving (about 200 kcal), preferring
// units named after the food ("1 banana") and everyday sizes
function defaultUnit(food) {
  if (food.per === 'item') return [0, 1];
  const U = food.units, kc = food.v[0] || 0, names = tokz(food.name.split(',')[0]).map(sing);
  const onlyMetric = U.every(u => u[0] === 'g' || u[0] === 'oz');
  const target = kc > 650 ? 60 : 200; // butter, oil, mayo: a pat or spoon, not a cup
  let best = -1, bs = Infinity;
  U.forEach((u, i) => {
    if (!u[1] || u[0] === 'g' || (onlyMetric && u[0] === 'oz')) return;
    const k = kc * u[1] / 100, ut = tokz(u[0].split('(')[0]).map(sing).filter(w => !/^\d/.test(w));
    let sc = Math.abs(Math.log(Math.max(k, 5) / target));
    if (ut.length && ut.every(w => names.includes(w) || /^(each|whole|any|size|nfs)$/.test(w))) sc -= 1; // "1 banana", "1 McDonald's Big Mac"
    if (/^(medium|regular|small\/regular|serving|can|container|piece|sandwich|item|each)\b/i.test(u[0])) sc -= .3;
    if (/\b(large|extra|family|whole|loaf|package|box|bag|pie)\b|pizza \(/i.test(u[0])) sc += .5;
    if (kc < 15 && /^cup/i.test(u[0])) sc = -.5; // vegetables, drinks: a cup is normal
    if (sc < bs) { bs = sc; best = i; }
  });
  return best >= 0 ? [best, 1] : [U.findIndex(u => u[0] === 'g'), 100];
}
function chooseUnit(food, p) {
  // returns [unitIndex, amount]
  const U = food.units;
  if (food.per === 'item') return [0, p.amt];
  const gi = U.findIndex(u => u[0] === 'g');
  if (p.unit === 'g') return [gi, p.amt * p.gramsPer];
  if (p.unit === 'oz') { const oi = U.findIndex(u => u[0] === 'oz'); return oi >= 0 ? [oi, p.amt] : [gi, p.amt * 28.35]; }
  const has = re => U.findIndex(u => re.test(u[0]));
  if (p.unit) {
    // of the portions named like the unit, take the plain one ("slice", not "slice, crust not eaten")
    const plain = re => { let b = -1, bs = 1e9; U.forEach((u, i) => {
      if (!u[1] || !re.test(u[0])) return;
      let sc = u[0].length / 10;
      if (/not eaten|without|crust|thin|mini|small|large|thick|extra|snack|cocktail|party|half/i.test(u[0])) sc += 100;
      if (/\b(medium|regular|standard)\b/i.test(u[0])) sc -= 50;
      if (sc < bs) { bs = sc; b = i; } }); return b; };
    const uRe = UNIT_RE[p.unit] || new RegExp('\\b' + p.unit, 'i');
    let ix = plain(uRe);
    if (ix < 0 && (p.unit === 'slice' || p.unit === 'strip')) ix = has(/\b(piece|strip|tender|finger)\b/i);
    if (ix >= 0) return [ix, p.amt * p.uMult];
    return [gi, p.amt * p.uMult * (FALLBACK_G[p.unit] || 100)];
  }
  if (p.size) { const ix = has(new RegExp('\\b' + (p.size === 'big' ? 'large' : p.size === 'regular' ? 'medium' : p.size), 'i')); if (ix >= 0) return [ix, p.amt]; }
  // "2 eggs", "4 just bare chicken fingers": a unit named after the food itself (or brand alias)
  const said = qTokens(p.words).map(sing);
  const saidEx = [...said];
  said.forEach(w => { if (BRAND_ALIASES[w]) BRAND_ALIASES[w].forEach(a => saidEx.push(sing(a))); });
  const own = U.findIndex(u => u[1] && tokz(u[0]).some(t => saidEx.includes(sing(t))));
  if (own >= 0) return [own, p.amt];
  // a bare count ("two scrambled eggs") means items, not cups: prefer a countable portion
  const VOL = /^(cup|tbsp|tsp|tablespoon|teaspoon|fl|oz|g|ml|quart|pint|liter|guideline)\b/i;
  const order = [/^(medium|regular)\b/i, /^large\b/i, /^(whole|each|item|fruit|piece|small)\b/i];
  for (const re of order) { const i = U.findIndex(u => u[1] && re.test(u[0])); if (i >= 0) return [i, p.amt]; }
  const cnt = U.findIndex(u => u[1] && !VOL.test(u[0]) && !/slice|ring|leaf|wedge|strip|serving/i.test(u[0]));
  if (cnt >= 0 && p.amt >= 1) return [cnt, p.amt];
  const [ix, a] = defaultUnit(food);
  return U[ix][0] === 'g' ? [ix, p.amt * a] : [ix, p.amt];
}
let spGen = 0, spAiState = '';
function parseAndShow(text) {
  const gen = ++spGen;
  const {meal, parts} = splitFoods(text);
  if (meal) $('spMeal').value = meal;
  const useAi = !!(S.geminiKey && navigator.onLine !== false && text.trim().length >= 4);
  spAiState = useAi ? 'loading' : '';
  const expanded = [];
  for (const part of parts) {
    const p0 = parsePart(part);
    const h0 = search(p0.words, 'all', 1);
    const top0 = h0.length ? getFood(h0[0].id) : null;
    const qtLen = qTokens(p0.words).length;
    const weakWhole = !top0 || (top0.src !== 'brand' && top0.src !== 'chain' && qtLen >= 3 && tokz(top0.name).length >= qtLen * 3 && h0[0].sc < 6);
    if (weakWhole) {
      const sub = splitRunOnFoods(p0.words);
      if (sub) {
        const subAvg = sub.reduce((a, s) => a + (search(s, 'all', 1)[0]?.sc || 0), 0) / sub.length;
        if (!top0 || subAvg > h0[0].sc + 1.2) {
          const prefix = part.slice(0, Math.max(0, part.toLowerCase().indexOf(p0.words.toLowerCase()))).trim();
          sub.forEach((s, idx) => expanded.push(idx === 0 && prefix ? `${prefix} ${s}` : s));
          continue;
        }
      }
    }
    expanded.push(part);
  }
  spItems = expanded.map(part => {
    const p = parsePart(part);
    const origWords = p.words;
    let hits = search(p.words, 'all', 6);
    if (p.unit === 'can') {
      const ch = search('canned ' + p.words, 'all', 6);
      if (ch.length && (!hits.length || !getFood(hits[0].id).units.some(u => /\bcan\b/i.test(u[0])))) hits = ch;
    }
    if (p.size) { const h2 = search(p.size + ' ' + p.words, 'all', 6); if (h2.length && (!hits.length || h2[0].sc > hits[0].sc)) { hits = h2; p.words = p.size + ' ' + p.words; p.size = null; } }
    const exactLocal = hits.length > 0;
    // nothing matched: drop blocking words (single drop, then tail-2 words for brand + food phrases)
    for (let tries = 0; !hits.length && tries < 2; tries++) {
      const w = qTokens(p.words); if (w.length < 2) break;
      let bestH = [], bestW = p.words;
      w.forEach((_, j) => { const ww = w.filter((__, k) => k !== j).join(' '), h = search(ww, 'all', 6); if (h.length && (!bestH.length || h[0].sc > bestH[0].sc)) { bestH = h; bestW = ww; } });
      if (bestH.length) { hits = bestH; p.words = bestW; break; }
      if (w.length > 2) { p.words = w.slice(1).join(' '); hits = search(p.words, 'all', 6); } else break;
    }
    const food = hits.length ? getFood(hits[0].id) : null;
    const needOnline = !exactLocal && qTokens(origWords).length >= 2 && navigator.onLine !== false;
    const it = {heard: part, p, origWords, food, alts: hits.slice(1).map(h => h.id), onlineAlts: [], checking: needOnline};
    if (food) [it.ui, it.amt] = chooseUnit(food, p);
    return it;
  });
  renderSpeak();
  const checkOnlineFor = (items) => {
    items.forEach(it => {
      if (!it.checking) return;
      searchBrandsOnline(it.origWords, 8).then(online => {
        if (gen !== spGen || !spItems.includes(it)) return;
        it.checking = false;
        it.onlineAlts = online;
        const qt = qTokens(it.origWords);
        const best = online[0];
        const firstHit = best && tokz(best.name).some(nt => tokMatch(qt[0], nt));
        if (best && firstHit && best._hit >= Math.ceil(qt.length * 0.6)) {
          it.food = best;
          [it.ui, it.amt] = chooseUnit(best, it.p);
        }
        renderSpeak();
      }).catch(() => { if (gen === spGen) { it.checking = false; renderSpeak(); } });
    });
  };
  checkOnlineFor(spItems);
  // Optional Gemini AI speech parser: understands conversational meals, misheard brand names, and realistic nutrition
  if (useAi) {
    const prompt = `Parse this spoken/typed meal log into individual foods with accurate US nutrition estimates. Fix obvious voice-dictation typos in brand names (e.g. "just bear" -> "Just Bare", "fair life" -> "Fairlife", "oil coast" -> "Oikos"). Return strict JSON:
{"meal":"Breakfast"|"Lunch"|"Dinner"|"Snacks"|null,"items":[{"heard":"short phrase","brand":"brand name or empty string","name":"specific food name","amount":number,"unit":"natural unit like strip, cup, egg, bottle, tbsp, oz, g, serving","grams":estimated_total_grams_number,"kcal":total_calories,"p":protein_g,"c":carbs_g,"f":fat_g,"fib":fiber_g,"sfat":sat_fat_g,"na":sodium_mg}]}
User said: ${JSON.stringify(text)}`;
    callGemini([{text: prompt}], 1200).then(res => {
      if (gen !== spGen) return;
      if (res && Array.isArray(res.items) && res.items.length) {
        if (!meal && res.meal && MEALS.includes(res.meal)) $('spMeal').value = res.meal;
        spItems = res.items.map(it => matchAiItem(it, false));
        spAiState = 'done';
        renderSpeak();
        checkOnlineFor(spItems);
      } else {
        spAiState = '';
        renderSpeak();
      }
    }).catch(() => {
      if (gen !== spGen) return;
      spAiState = '';
      renderSpeak();
    });
  }
}
function renderSpeak() {
  const aiBadge = spAiState === 'loading' ? ' <span class="badge b4">Refining with AI…</span>' : spAiState === 'done' ? ' <span class="badge b4">AI parsed</span>' : '';
  $('spResults').innerHTML = spItems.length ? `<h3>Here’s what I found${aiBadge}</h3>` + spItems.map((it, i) => {
    const chk = it.checking ? ' <span class="badge b2">Checking brands…</span>' : '';
    const br = !it.food ? '' : it.food.src === 'ai' ? '<span class="badge b4">AI est.</span>' : (it.food.src === 'brand' || it.food.src === 'off' || it.food.src === 'usda') ? '<span class="badge b3">Brand</span>' : '';
    if (!it.food) return `<div class="spr miss" data-i="${i}"><div class="top2"><div><div class="heard">“${esc(it.heard)}”${chk}</div><div class="fname">${it.checking ? 'Searching brands…' : 'No match found'}</div></div><button class="chg" data-chg="${i}">Search</button><button class="rm" data-rm="${i}" aria-label="Remove">×</button></div></div>`;
    const n = calc(it.food, it.amt, it.ui);
    return `<div class="spr" data-i="${i}"><div class="top2"><div><div class="heard">“${esc(it.heard)}”${chk}</div><div class="fname">${br}${esc(it.food.name)}</div></div><button class="chg" data-chg="${i}">Change</button><button class="rm" data-rm="${i}" aria-label="Remove">×</button></div>
      <div class="ctl"><input type="number" inputmode="decimal" step="any" value="${r1(it.amt)}" data-amt="${i}" aria-label="Amount"><select data-u="${i}" aria-label="Unit">${it.food.units.map((u, j) => `<option value="${j}"${j === it.ui ? ' selected' : ''}>${esc(u[0])}${u[1] && u[0] !== 'g' && u[0] !== 'oz' ? ` (${r0(u[1])} g)` : ''}</option>`).join('')}</select><span class="kc" id="spk${i}">${r0(n.kcal)} kcal</span></div></div>`;
  }).join('') : '';
  const ok = spItems.some(x => x.food);
  $('spLog').hidden = !ok; $('spMeal').hidden = !ok; $('spMealL').hidden = !ok;
  if (ok) { const t = spItems.filter(x => x.food).reduce((a, x) => a + calc(x.food, x.amt, x.ui).kcal, 0); $('spLog').textContent = `Log these (${r0(t)} kcal)`; }
}
$('spResults').addEventListener('input', e => {
  const i = e.target.dataset.amt ?? e.target.dataset.u; if (i == null) return;
  const it = spItems[+i]; if (e.target.dataset.amt != null) it.amt = +e.target.value || 0; else it.ui = +e.target.value;
  $('spk' + i).textContent = r0(calc(it.food, it.amt, it.ui).kcal) + ' kcal';
  const t = spItems.filter(x => x.food).reduce((a, x) => a + calc(x.food, x.amt, x.ui).kcal, 0); $('spLog').textContent = `Log these (${r0(t)} kcal)`;
});
$('spResults').addEventListener('change', e => { if (e.target.dataset.u != null) { const it = spItems[+e.target.dataset.u]; it.ui = +e.target.value; renderSpeak(); } });
$('spResults').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.rm != null) { spItems.splice(+b.dataset.rm, 1); renderSpeak(); }
  if (b.dataset.chg != null) openPick(+b.dataset.chg, 'speak');
});
$('spLog').onclick = () => {
  const meal = $('spMeal').value, chosen = spItems.filter(x => x.food && x.amt > 0);
  if (!chosen.length) return;
  // Save any online branded foods into My foods so future voice/search lookups work instantly offline
  let savedNew = false;
  chosen.forEach(x => {
    const f = x.food;
    if (f.id[0] === 'c' && f.src !== 'ai' && !S.myFoods.some(m => m.id === f.id)) {
      const { _sc, _hit, ...clean } = f;
      S.myFoods.push(clean); savedNew = true;
    }
  });
  if (savedNew) save('myFoods');
  const list = chosen.map(x => makeEntry(x.food, x.amt, x.ui, meal));
  addEntries(list, `Added ${list.length} item${list.length > 1 ? 's' : ''} to ${meal}`); hideAll();
};

// pick a different match (shared by Speak, Photo AI, and barcode entry)
let pkIdx = -1, pkMode = 'speak', pkOnline = [];
function openPick(i, mode = 'speak') {
  pkIdx = i; pkMode = mode;
  const list = mode === 'photo' ? phItems : spItems;
  const it = list[i];
  pkOnline = it.onlineAlts || [];
  $('pkTitle').textContent = 'Choose the right food'; $('pkQ').placeholder = 'Search foods or brands'; $('pkQ').inputMode = 'search'; $('pkQ').value = it.origWords || (it.p && it.p.words) || (it.food && it.food.name) || ''; renderPick(); show('shPick');
}
function renderPick() {
  if (pkMode === 'code') { $('pkOffBtn').hidden = true; return; }
  const q = $('pkQ').value.trim();
  const ids = search(q, 'all', 30).map(x => x.id);
  const onHtml = pkOnline.length ? '<p class="hint">Packaged brands online:</p>' + pkOnline.map((f, i) => foodRow(f, ` data-pkon="${i}"`)).join('') + (ids.length ? '<p class="hint">From the food bank:</p>' : '') : '';
  $('pkList').innerHTML = onHtml + (ids.map(id => foodRow(getFood(id))).join('') || (!pkOnline.length ? '<p class="hint">No matches in the local food bank. Tap below to search packaged brands online.</p>' : ''));
  $('pkOffBtn').hidden = !q;
}
$('pkOffBtn').onclick = async () => {
  const q = $('pkQ').value.trim(); if (!q) return;
  $('pkOffBtn').disabled = true; $('pkOffBtn').textContent = 'Searching brands online…';
  try {
    pkOnline = await searchBrandsOnline(q, 12);
    if (!pkOnline.length) toast('No online brand matches found.');
    renderPick();
  } catch { toast('Couldn’t reach the brand database. Are you online?'); }
  $('pkOffBtn').disabled = false; $('pkOffBtn').textContent = 'Search packaged brands online';
};
async function submitBarcode() {
  const code = $('pkQ').value.replace(/\D/g, ''); if (code.length < 8) return toast('Enter the full barcode number');
  $('pkList').innerHTML = '<p class="hint">Looking it up…</p>';
  let food = null; try { food = await lookupCode(code); } catch { $('pkList').innerHTML = '<button class="btn" id="pkGo">Look it up</button>'; return toast('You’re offline.'); }
  hide('shPick'); if (food) openFood(food); else openCustom({code});
}
$('pkQ').oninput = () => { pkOnline = []; clearTimeout(srT); srT = setTimeout(renderPick, 120); };
$('pkQ').addEventListener('keydown', e => { if (e.key === 'Enter' && pkMode === 'code') { e.preventDefault(); submitBarcode(); } });
function applyPickedFood(food) {
  const list = pkMode === 'photo' ? phItems : spItems;
  const it = list[pkIdx];
  if (!it || !food) return;
  it.food = food;
  if (it.p) [it.ui, it.amt] = chooseUnit(food, it.p);
  else if (it.estG > 0 && food.per === '100g') { const gi = gIdx(food); it.ui = gi >= 0 ? gi : 0; it.amt = gi >= 0 ? Math.round(it.estG) : 1; }
  else [it.ui, it.amt] = defaultUnit(food);
  hide('shPick');
  if (pkMode === 'photo') renderPhoto(); else renderSpeak();
}
$('pkList').onclick = async e => {
  if (e.target.id === 'pkGo') return submitBarcode();
  const ob = e.target.closest('[data-pkon]');
  if (ob) return applyPickedFood(pkOnline[+ob.dataset.pkon]);
  const b = e.target.closest('[data-fid]'); if (!b) return;
  applyPickedFood(getFood(b.dataset.fid));
};

// ---------------------------------------------------------------- photo AI meal estimator
let phItems = [], phImgData = null, phGen = 0;
function syncPhotoGate() {
  const has = !!(S.geminiKey || '').trim();
  $('phSetup').hidden = has;
  $('phMain').hidden = !has;
}
function openPhoto(meal) {
  $('phMeal').value = meal || guessMeal();
  syncPhotoGate();
  if (!phImgData) {
    $('phWrap').hidden = true; $('phStatus').textContent = ''; $('phSummary').hidden = true;
    $('phResults').innerHTML = ''; $('phLog').hidden = true; $('phMeal').hidden = true; $('phMealL').hidden = true;
  }
  show('shPhoto');
}
$('phKeySave').onclick = () => {
  const k = $('phKeyIn').value.trim();
  if (!k) return toast('Paste your Gemini API key first');
  S.geminiKey = k; save('geminiKey');
  $('geminiKey').value = k; $('phKeyIn').value = '';
  syncPhotoGate();
  toast('Gemini key saved — snap a meal photo!');
};
function resizeImage(file, maxDim = 1024) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Couldn’t read that image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        const dataUrl = cv.toDataURL('image/jpeg', 0.82);
        resolve({dataUrl, b64: dataUrl.split(',')[1]});
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
async function handlePhotoFile(file) {
  if (!file) return;
  $('phStatus').className = 'status'; $('phStatus').textContent = 'Preparing photo…';
  try {
    phImgData = await resizeImage(file, 1024);
    $('phImg').src = phImgData.dataUrl;
    $('phWrap').hidden = false;
    await estimatePhoto();
  } catch (e) {
    $('phStatus').className = 'status err';
    $('phStatus').textContent = e.message || 'Couldn’t process that photo.';
  }
}
$('phCamBtn').onclick = () => $('phCam').click();
$('phLibBtn').onclick = () => $('phLib').click();
$('phCam').onchange = e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handlePhotoFile(f); };
$('phLib').onchange = e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handlePhotoFile(f); };
$('phReEst').onclick = () => estimatePhoto();

async function estimatePhoto() {
  if (!phImgData) return;
  const gen = ++phGen;
  const hint = $('phHintIn').value.trim();
  $('phStatus').className = 'status';
  $('phStatus').textContent = 'Estimating foods & portions with AI…';
  $('phSummary').hidden = true;
  $('phReEst').disabled = true;
  const prompt = `You are a registered dietitian estimating the exact food items and eaten portion sizes visible in this meal photo.
Use visual scale cues (plate size, utensils, cups, bowls, packaging, thickness/depth) to estimate realistic weights in grams AND natural household units. Account for visible oils, butter, dressings, cheese, or sauces.
${hint ? 'The user added this note about the meal (trust any brand names or hidden ingredients mentioned): ' + JSON.stringify(hint) : ''}
Return strict JSON only:
{"summary":"One short sentence summarizing the plate and portion size assumptions","meal":"Breakfast"|"Lunch"|"Dinner"|"Snacks"|null,"items":[{"name":"specific food name","brand":"brand name if visible or mentioned, else empty string","amount":number,"unit":"natural unit like piece, strip, cup, tbsp, slice, oz, g, serving","grams":estimated_total_grams_number,"kcal":total_calories_for_portion,"p":protein_g,"c":carbs_g,"f":fat_g,"fib":fiber_g,"sfat":sat_fat_g,"na":sodium_mg,"note":"brief portion cue e.g. about 1 palm-sized fillet"}]}`;
  try {
    const res = await callGemini([{inline_data: {mime_type: 'image/jpeg', data: phImgData.b64}}, {text: prompt}], 1600);
    if (gen !== phGen) return;
    const list = Array.isArray(res?.items) ? res.items : [];
    if (!list.length) {
      $('phStatus').className = 'status err';
      $('phStatus').textContent = 'No foods detected in this photo. Try a clearer shot or add a note.';
      phItems = []; renderPhoto();
      $('phReEst').disabled = false; return;
    }
    if (res.meal && MEALS.includes(res.meal)) $('phMeal').value = res.meal;
    phItems = list.map(it => matchAiItem(it, true));
    $('phStatus').textContent = '';
    if (res.summary) { $('phSummary').textContent = res.summary; $('phSummary').hidden = false; }
    renderPhoto();
    // If any item mentioned a brand not found in our local food bank, check online branded DB to upgrade accuracy
    phItems.forEach(it => {
      if (!it.checking) return;
      searchBrandsOnline(it.origWords, 6).then(online => {
        if (gen !== phGen || !phItems.includes(it)) return;
        it.checking = false; it.onlineAlts = online;
        const qt = qTokens(it.origWords), best = online[0];
        const firstHit = best && tokz(best.name).some(nt => tokMatch(qt[0], nt));
        if (best && firstHit && best._hit >= Math.ceil(qt.length * 0.6)) {
          it.food = best;
          if (it.estG > 0 && best.per === '100g') { const gi = gIdx(best); it.ui = gi >= 0 ? gi : 0; it.amt = gi >= 0 ? Math.round(it.estG) : 1; }
          else [it.ui, it.amt] = chooseUnit(best, it.p);
        }
        renderPhoto();
      }).catch(() => { if (gen === phGen) { it.checking = false; renderPhoto(); } });
    });
  } catch (e) {
    if (gen !== phGen) return;
    $('phStatus').className = 'status err';
    $('phStatus').textContent = e.message || 'Couldn’t estimate this photo.';
  }
  $('phReEst').disabled = false;
}
function renderPhoto() {
  $('phResults').innerHTML = phItems.length ? '<h3>Estimated plate (adjust any amount)</h3>' + phItems.map((it, i) => {
    const chk = it.checking ? ' <span class="badge b2">Checking brands…</span>' : '';
    const br = !it.food ? '' : it.food.src === 'ai' ? '<span class="badge b4">AI est.</span>' : (it.food.src === 'brand' || it.food.src === 'off' || it.food.src === 'usda') ? '<span class="badge b3">Brand</span>' : '';
    const n = calc(it.food, it.amt, it.ui);
    return `<div class="spr" data-i="${i}"><div class="top2"><div><div class="fname">${br}${esc(it.food.name)}${chk}</div><div class="heard">${it.note ? esc(it.note) + ' · ' : ''}P ${r1(n.p)}g · C ${r1(n.c)}g · F ${r1(n.f)}g</div></div><button class="chg" data-chg="${i}">Change</button><button class="rm" data-rm="${i}" aria-label="Remove">×</button></div>
      <div class="ctl"><input type="number" inputmode="decimal" step="any" value="${r1(it.amt)}" data-amt="${i}" aria-label="Amount"><select data-u="${i}" aria-label="Unit">${it.food.units.map((u, j) => `<option value="${j}"${j === it.ui ? ' selected' : ''}>${esc(u[0])}${u[1] && u[0] !== 'g' && u[0] !== 'oz' ? ` (${r0(u[1])} g)` : ''}</option>`).join('')}</select><span class="kc" id="phk${i}">${r0(n.kcal)} kcal</span></div></div>`;
  }).join('') : '';
  const ok = phItems.some(x => x.food);
  $('phLog').hidden = !ok; $('phMeal').hidden = !ok; $('phMealL').hidden = !ok;
  if (ok) {
    const t = phItems.filter(x => x.food).reduce((a, x) => a + calc(x.food, x.amt, x.ui).kcal, 0);
    $('phLog').textContent = `Log these (${r0(t)} kcal)`;
  }
}
$('phResults').addEventListener('input', e => {
  const i = e.target.dataset.amt ?? e.target.dataset.u; if (i == null) return;
  const it = phItems[+i]; if (e.target.dataset.amt != null) it.amt = +e.target.value || 0; else it.ui = +e.target.value;
  const n = calc(it.food, it.amt, it.ui);
  $('phk' + i).textContent = r0(n.kcal) + ' kcal';
  const t = phItems.filter(x => x.food).reduce((a, x) => a + calc(x.food, x.amt, x.ui).kcal, 0);
  $('phLog').textContent = `Log these (${r0(t)} kcal)`;
});
$('phResults').addEventListener('change', e => { if (e.target.dataset.u != null) { const it = phItems[+e.target.dataset.u]; it.ui = +e.target.value; renderPhoto(); } });
$('phResults').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.rm != null) { phItems.splice(+b.dataset.rm, 1); renderPhoto(); }
  if (b.dataset.chg != null) openPick(+b.dataset.chg, 'photo');
});
$('phLog').onclick = () => {
  const meal = $('phMeal').value, chosen = phItems.filter(x => x.food && x.amt > 0);
  if (!chosen.length) return;
  let savedNew = false;
  chosen.forEach(x => {
    const f = x.food;
    if (f.id[0] === 'c' && f.src !== 'ai' && !S.myFoods.some(m => m.id === f.id)) {
      const { _sc, _hit, ...clean } = f;
      S.myFoods.push(clean); savedNew = true;
    }
  });
  if (savedNew) save('myFoods');
  const list = chosen.map(x => makeEntry(x.food, x.amt, x.ui, meal));
  addEntries(list, `Added ${list.length} item${list.length > 1 ? 's' : ''} to ${meal}`);
  phItems = []; phImgData = null; $('phHintIn').value = '';
  hideAll();
};

// ---------------------------------------------------------------- save logged meal as common food or recipe
let smEntries = [], smMealName = 'Breakfast';
function entryNutArray(e) {
  return NUT.map(k => k === 'kcal' ? (+e.kcal || 0) : k === 'p' ? (+e.p || 0) : k === 'c' ? (+e.c || 0) : k === 'f' ? (+e.f || 0) : (e.m && e.m[k] != null ? +e.m[k] : null));
}
function openSaveMeal(meal) {
  smMealName = meal;
  smEntries = dayEntries().filter(e => e.meal === meal);
  if (!smEntries.length) return toast('Log at least one food first');
  $('smTitle').textContent = `Save ${meal}`;
  setRadio('smType', 'food');
  $('smName').value = '';
  $('smName').placeholder = meal === 'Breakfast' ? 'e.g. Go-to breakfast' : meal === 'Snacks' ? 'e.g. Post-workout snack' : 'e.g. Chicken & rice bowl';
  $('smServ').value = '1';
  $('smCat').value = meal === 'Breakfast' ? 'breakfast' : meal === 'Snacks' ? 'side' : 'main';
  $('smSteps').value = '';
  $('smStatus').textContent = '';
  $('smItems').innerHTML = smEntries.map((e, i) => `<label><input type="checkbox" data-smi="${i}" checked><span class="smn">${esc(e.name)}<small>${esc(e.qty)}</small></span><span class="smk">${r0(e.kcal)} kcal</span></label>`).join('');
  syncSaveMealUI();
  updSaveMealMacros();
  show('shSaveMeal');
  setTimeout(() => $('smName').focus(), 320);
}
function syncSaveMealUI() {
  const isRec = radio('smType') === 'recipe';
  $('smCatWrap').hidden = !isRec;
  $('smStepsWrap').hidden = !isRec;
  $('smDesc').textContent = isRec
    ? 'Saves to Recipes with ingredients, servings, nutrition & grocery list support.'
    : 'Quick-log in 1 tap from Today, Search › My foods, or Speak.';
  $('smSave').textContent = isRec ? 'Save to My recipes' : 'Save as common food';
}
function selectedSmEntries() {
  const checks = [...$('smItems').querySelectorAll('input[data-smi]')];
  if (!checks.length) return smEntries;
  return checks.filter(c => c.checked).map(c => smEntries[+c.dataset.smi]).filter(Boolean);
}
function updSaveMealMacros() {
  const chosen = selectedSmEntries(), sv = Math.max(0.25, +$('smServ').value || 1);
  const t = totals(chosen);
  $('smMacros').innerHTML = `<div><b>${r0(t.kcal / sv)}</b>kcal${sv !== 1 ? '/sv' : ''}</div><div><b>${r1(t.p / sv)}g</b>protein</div><div><b>${r1(t.c / sv)}g</b>carbs</div><div><b>${r1(t.f / sv)}g</b>fat</div>`;
}
document.querySelectorAll('input[name=smType]').forEach(el => el.onchange = syncSaveMealUI);
$('smServ').oninput = updSaveMealMacros;
$('smItems').onchange = updSaveMealMacros;
$('smSave').onclick = () => {
  const name = $('smName').value.trim();
  const chosen = selectedSmEntries();
  const sv = +$('smServ').value;
  if (!name) { $('smStatus').className = 'status err'; $('smStatus').textContent = 'Give this meal a name.'; return; }
  if (!chosen.length) { $('smStatus').className = 'status err'; $('smStatus').textContent = 'Keep at least one food checked.'; return; }
  if (!(sv > 0)) { $('smStatus').className = 'status err'; $('smStatus').textContent = 'Servings must be greater than 0.'; return; }
  const isRec = radio('smType') === 'recipe';
  // Sum all 15 nutrients across selected items
  const sum = NUT.map(() => 0), hasData = NUT.map(() => false);
  let totG = 0, allHaveG = true;
  chosen.forEach(e => {
    const nv = entryNutArray(e);
    nv.forEach((val, j) => { if (val != null) { sum[j] += val; hasData[j] = true; } });
    if (e.g > 0) totG += +e.g; else allHaveG = false;
  });
  const perSv = sum.map((v, j) => hasData[j] ? v / sv : null);
  if (!isRec) {
    // Save as a reusable common food / saved meal in S.myFoods
    const perG = allHaveG && totG > 0;
    const servG = perG ? r1(totG / sv) : null;
    const scale = perG ? 100 / servG : 1;
    const food = {
      id: 'c_meal_' + Date.now().toString(36),
      name,
      src: 'meal',
      meal: smMealName,
      per: perG ? '100g' : 'item',
      v: perSv.map(x => x == null ? null : Math.round(x * scale * 100) / 100),
      units: perG ? [['serving', servG], ['g', 1], ['oz', 28.35]] : [['serving', null]],
      items: chosen.map(e => ({name: e.name, qty: e.qty, kcal: r0(e.kcal)}))
    };
    S.myFoods.unshift(food);
    save('myFoods');
    renderToday();
    hide('shSaveMeal');
    toast(`Saved “${name}” to Saved meals & My foods`);
  } else {
    // Save as a full recipe in S.myRecipes
    const steps = $('smSteps').value.split('\n').map(s => s.trim()).filter(Boolean);
    const ing = chosen.map(e => {
      const bankIdx = e.fid && e.fid[0] === 'b' ? +e.fid.slice(1) : null;
      const useBank = bankIdx != null && BANK[bankIdx] && e.g > 0;
      return {
        f: useBank ? bankIdx : null,
        g: e.g > 0 ? r1(e.g) : 0,
        t: `${e.qty} ${e.name}`.trim(),
        n: e.name.split(',')[0].trim(),
        qty: e.qty,
        cat: useBank ? (swapCatFor(e.name) || '') : '',
        has: [],
        nut: useBank ? null : entryNutArray(e).map(x => x == null ? 0 : Math.round(x * 100) / 100)
      };
    });
    const kc = perSv[0] || 0, pr = perSv[1] || 0, cb = perSv[2] || 0, fib = perSv[4] || 0, sf = perSv[5] || 0, na = perSv[6] || 0;
    const tags = [];
    if ((kc > 0 && pr * 4 / kc >= 0.28) || pr >= 25) tags.push('high-protein');
    if (cb - fib <= 25) tags.push('low-carb');
    if (kc <= 400) tags.push('under-400');
    if (hasData[6] && na <= 500) tags.push('low-sodium');
    if (fib >= 7) tags.push('high-fiber');
    if (kc > 0 && sf * 9 / kc <= 0.08 && (!hasData[6] || na <= 600)) tags.push('heart-healthy');
    const recObj = {
      id: 'u' + Date.now().toString(36),
      name,
      meal: $('smCat').value || 'main',
      cat: 'My Recipe',
      area: 'Saved meal',
      servings: sv,
      img: '',
      custom: 1,
      tags,
      diets: [],
      steps,
      ing
    };
    S.myRecipes = [recObj, ...(S.myRecipes || [])];
    syncRecipes();
    save('myRecipes');
    hide('shSaveMeal');
    if (page === 'recipes') setTab(rTab);
    toast(`Saved “${name}” to My recipes`);
  }
};

// ---------------------------------------------------------------- edit entry
let editing = null;
function openEdit(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  const food = entryFood(e); editing = {e, food};
  $('edTitle').textContent = e.name; $('edMeal').value = e.meal;
  if (food && e.amt != null) {
    $('edUnit').innerHTML = food.units.map((u, i) => `<option value="${i}">${esc(u[0])}${u[1] && u[0] !== 'g' && u[0] !== 'oz' ? ` (${r0(u[1])} g)` : ''}</option>`).join('');
    $('edUnit').value = String(e.ui || 0); $('edAmt').value = r1(e.amt); $('edUnit').disabled = false;
  } else { $('edUnit').innerHTML = '<option>kcal</option>'; $('edUnit').disabled = true; $('edAmt').value = e.kcal; }
  updEdit(); show('shEdit');
}
function updEdit() {
  const {e, food} = editing, amt = +$('edAmt').value || 0;
  if (food && e.amt != null) { const n = calc(food, amt, +$('edUnit').value); $('edOut').textContent = `${r0(n.kcal)} kcal · P ${r1(n.p)} · C ${r1(n.c)} · F ${r1(n.f)} g`; }
  else { const r = e.kcal ? amt / e.kcal : 0; $('edOut').textContent = `P ${r1(e.p * r)} · C ${r1(e.c * r)} · F ${r1(e.f * r)} g`; }
}
$('edAmt').oninput = updEdit; $('edUnit').onchange = updEdit;
$('edSave').onclick = () => {
  const {e, food} = editing, amt = +$('edAmt').value; if (!(amt >= 0)) return;
  let ne;
  if (food && e.amt != null) { ne = makeEntry(food, amt, +$('edUnit').value, $('edMeal').value); ne.id = e.id; ne.day = e.day; ne.at = e.at; if (e.recipe) { ne.recipe = e.recipe; ne.name = e.name; } }
  else { const r = e.kcal ? amt / e.kcal : 0; ne = {...e, kcal: r0(amt), p: r1(e.p * r), c: r1(e.c * r), f: r1(e.f * r), meal: $('edMeal').value, m: Object.fromEntries(Object.entries(e.m || {}).map(([k, v]) => [k, v == null ? null : r1(v * r)]))}; }
  S.entries = S.entries.map(x => x.id === e.id ? ne : x); save('entries'); renderToday(); hide('shEdit'); toast('Updated');
};

// ---------------------------------------------------------------- recipes
let rMeal = 'all', rTag = null, rc = null, rcPort = 1;
const MEALCOL = {
  breakfast: 'linear-gradient(135deg,#ffe27a,#ffb84d)',
  main: 'linear-gradient(135deg,#ff9e7d,#ff6b4a)',
  side: 'linear-gradient(135deg,#9ae6a8,#5ec47c)',
  dessert: 'linear-gradient(135deg,#dbb8ff,#b682ff)',
  Seafood: 'linear-gradient(135deg,#7de2e6,#49b6cc)',
  Salad: 'linear-gradient(135deg,#a3e681,#65c15f)',
  Soup: 'linear-gradient(135deg,#ffba7a,#f27f50)',
  Pasta: 'linear-gradient(135deg,#ffd080,#ff8959)',
  Vegan: 'linear-gradient(135deg,#9de09d,#5cb874)',
  Vegetarian: 'linear-gradient(135deg,#b4e380,#7ac255)',
};
const RICON = {
  breakfast: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  Seafood: '<path d="M2 12s4-6 11-6c4 0 7 3 9 6-2 3-5 6-9 6-7 0-11-6-11-6Z"/><path d="M2 12 1 8m1 4-1 4"/><circle cx="16.5" cy="11" r=".8" fill="currentColor"/>',
  Soup: '<path d="M4 12h16a7 7 0 0 1-14 0Z"/><path d="M7 19h10M9 8c0-1.5 1-2 1-3.5M14 8c0-1.5 1-2 1-3.5"/>',
  Salad: '<path d="M12 20c5 0 8-4 8-10H4c0 6 3 10 8 10Z"/><path d="M8 10c0-3 2-5 4-6 2 1 4 3 4 6"/><path d="M12 4v6"/>',
  Pasta: '<path d="M4 13h16a7 7 0 0 1-14 0Z"/><path d="M7 5v8M10 5v8M13 5v8M17 5c1 2 1 6 0 8"/>',
  dessert: '<path d="M12 4c2 0 3 1.5 3 3H9c0-1.5 1-3 3-3Z"/><path d="M5 11h14l-1.5 8h-11L5 11Z"/><path d="M4 11c0-2 2-4 8-4s8 2 8 4"/>',
  side: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
  main: '<path d="M4 15h16M5 15a7 7 0 0 1 14 0M12 6v2M9 19h6"/>',
};
const rIcon = r => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${RICON[r.cat] || RICON[r.meal] || RICON.main}</svg>`;
const MEALLBL = {breakfast: 'Breakfast', main: 'Main', side: 'Side or starter', dessert: 'Dessert'};
const art = (r, size = 'small') => {
  const bg = MEALCOL[r.cat] || MEALCOL[r.meal] || MEALCOL.main;
  const src = r.img ? (r.img.includes('themealdb.com') ? `${r.img}/${size}` : r.img) : '';
  return `<div class="rart" style="background:${bg}">${rIcon(r)}${src ? `<img loading="lazy" src="${esc(src)}" alt="" onerror="this.remove()">` : ''}</div>`;
};
const serves = r => `serves ${r.est ? 'about ' : ''}${r.servings}`;
const TAGLBL = {'high-protein':'High protein','low-carb':'Low carb','under-400':'Under 400 kcal','low-sodium':'Low sodium','high-fiber':'High fiber','heart-healthy':'Heart healthy','vegan':'Vegan','vegetarian':'Vegetarian','gluten-free':'Gluten free','dairy-free':'Dairy free'};
const nutrCache = new Map();
function recipeNutr(r) {
  const sw = S.rswaps[r.id] || {}, ck = r.id + '|' + JSON.stringify(sw);
  if (nutrCache.has(ck)) return nutrCache.get(ck);
  const tot = Object.fromEntries(NUT.map(k => [k, 0]));
  r.ing.forEach((ing, i) => {
    let fi = ing.f, g = ing.g;
    if (sw[i] != null && SWAPS[ing.cat]?.[sw[i]]) { const s = SWAPS[ing.cat][sw[i]]; fi = s.f; g = ing.g * s.r; }
    const row = fi != null ? BANK[fi] : null;
    if (row && g > 0) NUT.forEach((k, j) => tot[k] += (row[3 + j] || 0) * g / 100);
    else if (ing.nut) NUT.forEach((k, j) => tot[k] += (ing.nut[j] || 0));
  });
  const res = Object.fromEntries(NUT.map(k => [k, tot[k] / r.servings]));
  nutrCache.set(ck, res);
  return res;
}
function conflicts(r) {
  const a = avoidSet(), sw = S.rswaps[r.id] || {};
  return r.ing.map((ing, i) => {
    if (sw[i] != null) { const s = SWAPS[ing.cat]?.[sw[i]]; return s && s.has.some(h => a.has(h)) ? i : -1; }
    return ing.has.some(h => a.has(h) || (h === 'oats' && a.has('gluten'))) ? i : -1;
  }).filter(i => i >= 0);
}
function fixable(r) { return conflicts(r).every(i => swapOptions(r.ing[i].cat).length); }
function goalScore(r) {
  const n = recipeNutr(r), g = S.goals, c = conds(), d = S.profile?.diet, goal = S.profile?.goal || 'keep';
  const share = {breakfast: .25, main: .35, side: .15, dessert: .12}[r.meal] || .3, budget = g.kcal * share;
  const pd = n.p * 4 / Math.max(n.kcal, 1); let s = pd * 10, why = [];
  if (pd >= .3) why.push('high protein');
  s -= Math.abs(n.kcal - budget) / budget * 3;
  if (goal === 'lose' && n.kcal <= budget) { s += 1.5; why.push('fits your calorie budget'); }
  if (goal === 'gain' && n.kcal >= budget * .9) s += 1;
  if (c.includes('t2d') || c.includes('pcos') || c.includes('masld') || d === 'keto' || d === 'lowcarb') {
    const net = n.c - n.fib, lim = d === 'keto' ? 10 : (c.includes('t2d') || d === 'lowcarb') ? 25 : 30;
    s -= Math.max(0, net - lim) / 7; if (net <= 25) why.push('low carb');
  }
  const na = micro().na.v; if (c.includes('htn') || c.includes('ckd') || c.includes('dial') || c.includes('chol') || c.includes('osteo')) { s -= Math.max(0, n.na - na / 3) / 150; if (n.na <= na / 4) why.push('low sodium'); }
  if (c.includes('chol') || c.includes('masld')) { if (r.tags.includes('heart-healthy')) { s += 2; why.push('heart healthy'); } else s -= n.sfat / 3; }
  if (prio().includes('fib') && n.fib >= 8) { s += 1; why.push('high fiber'); }
  const cf = conflicts(r).length; s -= cf * 4;
  return {s, why, n, cf};
}
function renderRecipes() {
  const a = avoidSet();
  $('rSub').textContent = S.profile ? `Matched to your goals${a.size ? ' and foods you avoid' : ''}` : 'Take the survey on Today for picks matched to you';
  const scored = RECIPES.map(r => ({r, ...goalScore(r)}));
  let picks = scored.filter(x => fixable(x.r) && x.r.meal !== 'dessert').sort((x, y) => y.s - x.s);
  const clean = picks.filter(x => !x.cf); if (clean.length >= 6) picks = clean; // prefer recipes that already fit your diet
  const meal = new Date().getHours() < 11 ? 'breakfast' : 'main';
  const top = [...picks.filter(x => x.r.meal === meal).slice(0, 3), ...picks.filter(x => x.r.meal !== meal)].slice(0, 6);
  $('rPickWhy').textContent = S.profile ? (S.profile.goal === 'lose' ? 'For fat loss' : S.profile.goal === 'gain' ? 'For muscle gain' : 'For maintenance') : '';
  $('rPicks').innerHTML = top.map(x => rCard(x, true)).join('');
  const mealTabs = [['all','All']];
  if (S.myRecipes?.length) mealTabs.push(['mine', '★ Mine']);
  mealTabs.push(['fav','♥ Favorites'],['breakfast','Breakfast'],['main','Mains'],['side','Sides & starters'],['dessert','Desserts']);
  if (rMeal === 'mine' && !S.myRecipes?.length) rMeal = 'all';
  $('rMeal').innerHTML = mealTabs.map(([k, l]) => `<button data-m="${k}" class="${rMeal === k ? 'on' : ''}">${l}</button>`).join('');
  $('rTags').innerHTML = ['high-protein','low-carb','under-400','high-fiber','low-sodium','heart-healthy','vegan','vegetarian','gluten-free','dairy-free'].map(t => `<button data-t="${t}" class="${rTag === t ? 'on' : ''}">${TAGLBL[t]}</button>`).join('');
  const q = $('rSearch').value.trim().toLowerCase();
  let list = scored.filter(x => (rMeal === 'all' || (rMeal === 'mine' ? !!x.r.custom : rMeal === 'fav' ? S.favs.includes(x.r.id) : x.r.meal === rMeal))
    && (!rTag || x.r.tags.includes(rTag) || x.r.diets.includes(rTag))
    && (!q || (x.r.name + ' ' + x.r.area + ' ' + x.r.cat).toLowerCase().includes(q) || x.r.ing.some(i => i.t.toLowerCase().includes(q))));
  list.sort((x, y) => (!!x.cf - !!y.cf) || y.s - x.s); // recipes that already fit your diet first
  $('rPickSec').hidden = !!(q || rTag || rMeal !== 'all');
  const shown = list.slice(0, rShow);
  $('rList').innerHTML = list.length ? shown.map(x => rCard(x, false)).join('') + (list.length > rShow ? `<button class="btn ghost" id="rMore">Show more (${list.length - rShow} left)</button>` : '') : `<p class="hint">${rMeal === 'fav' ? 'Tap ♡ on a recipe to save it here.' : rMeal === 'mine' ? 'Tap Save on any meal on Today to create your first recipe.' : 'No recipes match.'}</p>`;
  $('rCount').textContent = `${list.length} recipe${list.length === 1 ? '' : 's'}`;
}
let rShow = 30;
$('rList').addEventListener('click', e => { if (e.target.id === 'rMore') { rShow += 30; renderRecipes(); } });
function rCard(x, big) {
  const {r, n, cf} = x, fav = S.favs.includes(r.id);
  const mac = `<div class="rmac"><span>${r0(n.kcal)} kcal</span><span>P ${r0(n.p)}</span><span>C ${r0(n.c)}</span><span>F ${r0(n.f)}</span></div>`;
  const sub = `${esc(r.area ? r.area + ' · ' : '')}${serves(r)}${cf ? ` · ${cf} swap${cf > 1 ? 's' : ''} needed` : ''}`;
  if (big) return `<button class="rcard" data-r="${r.id}">${art(r, 'medium')}<div class="rbody"><b>${esc(r.name)}</b>${mac}<small>${cf ? `${cf} swap${cf > 1 ? 's' : ''} to fit your diet` : x.why.length ? esc(x.why.slice(0, 2).join(' · ')) : sub}</small></div></button>`;
  const wk = !!inWeek(r.id);
  return `<div class="rrow"><button class="rrow" style="border:0;padding:0" data-r="${r.id}">${art(r)}<div class="rbody"><b>${esc(r.name)}${wk ? '<span class="inwk">This week</span>' : ''}</b>${mac}<small>${sub}</small></div></button><div class="racts"><button class="heart" data-fav="${r.id}" aria-label="Favorite">${fav ? '♥' : '♡'}</button><button class="heart cart${wk ? ' on' : ''}" data-wk="${r.id}" aria-label="${wk ? 'Remove from this week' : 'Make this week'}" aria-pressed="${wk}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2l2.4 11h10.2L20 8H7"/><circle cx="10" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/></svg></button></div></div>`;
}
$('rMeal').onclick = e => { const b = e.target.closest('button'); if (b) { rMeal = b.dataset.m; rShow = 30; renderRecipes(); } };
$('rTags').onclick = e => { const b = e.target.closest('button'); if (b) { rTag = rTag === b.dataset.t ? null : b.dataset.t; rShow = 30; renderRecipes(); } };
$('rSearch').oninput = () => { clearTimeout(srT); srT = setTimeout(() => { rShow = 30; renderRecipes(); }, 150); };
document.addEventListener('click', e => {
  const f = e.target.closest('[data-fav]'); if (f) { toggleFav(f.dataset.fav); return; }
  const w = e.target.closest('[data-wk]'); if (w) { toggleWeek(w.dataset.wk); if (rTab === 'foryou') renderForYou(); else renderRecipes(); return; }
  const b = e.target.closest('[data-r]'); if (b && !e.target.closest('#shRecipe')) openRecipe(b.dataset.r);
});
function toggleFav(id) { S.favs = S.favs.includes(id) ? S.favs.filter(x => x !== id) : [...S.favs, id]; save('favs'); if (rTab === 'foryou') renderForYou(); else renderRecipes(); if (rc?.id === id) $('rcFav').textContent = S.favs.includes(id) ? '♥' : '♡'; }
function openRecipe(id, meal) {
  rc = RECIPES.find(r => r.id === id); if (!rc) return;
  rcPort = 1; openSw = -1;
  $('rcName').textContent = rc.name; $('rcFav').textContent = S.favs.includes(rc.id) ? '♥' : '♡';
  $('rcMeta').textContent = [rc.area, MEALLBL[rc.meal], `${serves(rc)}${rc.est ? ' (estimated)' : ''}`].filter(Boolean).join(' · ');
  $('rcImg').hidden = !rc.img; if (rc.img) { $('rcImg').src = rc.img; $('rcImg').alt = rc.name; }
  $('rcNote').textContent = rc.custom ? 'Your saved recipe. Nutrition is calculated from the foods you logged.' : (rc.img?.includes('themealdb.com') || rc.src) ? 'Recipe and photo from TheMealDB. Nutrition is calculated by Bite from USDA FoodData Central values for each ingredient, so check amounts if you change the recipe.' : 'Original Bite recipe. Nutrition is calculated from USDA FoodData Central values for each ingredient, so check amounts if you change the recipe.';
  $('rcLinks').innerHTML = [rc.src && `<a href="${esc(rc.src)}" target="_blank" rel="noopener">Original recipe ↗</a>`, rc.yt && `<a href="${esc(rc.yt)}" target="_blank" rel="noopener">Watch the video ↗</a>`].filter(Boolean).join('');
  $('rcTags').innerHTML = [...rc.tags, ...rc.diets.filter(d => ['vegan','vegetarian','gluten-free','dairy-free'].includes(d))].map(t => `<span>${TAGLBL[t] || t}</span>`).join('');
  const hasSteps = !!(rc.steps && rc.steps.length);
  $('rcStepsH').hidden = !hasSteps; $('rcSteps').hidden = !hasSteps;
  $('rcSteps').innerHTML = hasSteps ? rc.steps.map(s => `<li>${esc(s)}</li>`).join('') : '';
  $('rcDel').hidden = !rc.custom;
  $('rcMeal').value = meal || {breakfast: 'Breakfast', main: new Date().getHours() < 15 ? 'Lunch' : 'Dinner', side: 'Dinner', dessert: 'Snacks'}[rc.meal];
  renderRecipe(); updWkBox(); show('shRecipe');
}
let openSw = -1;
function renderRecipe() {
  const n = recipeNutr(rc), p = rcPort, a = avoidSet(), sw = S.rswaps[rc.id] || {}, need = needTags(), cf = new Set(conflicts(rc));
  $('rcPort').textContent = r1(p);
  $('rcPortLbl').textContent = ` ${r1(p)} serving${p === 1 ? '' : 's'} of ${rc.servings}`;
  $('rcMacros').innerHTML = `<div><b>${r0(n.kcal * p)}</b>kcal</div><div><b>${r0(n.p * p)}g</b>protein</div><div><b>${r0(n.c * p)}g</b>carbs</div><div><b>${r0(n.f * p)}g</b>fat</div>`;
  const fit = fitTarget();
  $('rcFit').textContent = fit > 50 ? `Fit to my ${$('rcMeal').value.toLowerCase()} budget (${r0(fit)} kcal)` : 'Fit to my remaining calories';
  const warn = [];
  if (cf.size) warn.push(`${cf.size} ingredient${cf.size > 1 ? 's' : ''} conflict${cf.size > 1 ? '' : 's'} with foods you avoid. Tap Swap to replace ${cf.size > 1 ? 'them' : 'it'}.`);
  if (rc.ing.some(i => i.has.includes('oats')) && a.has('gluten')) warn.push('Use oats labeled certified gluten-free.');
  if (n.na > micro().na.v / 3) warn.push(`This is ${r0(n.na)} mg sodium a serving, over a third of your daily limit.`);
  $('rcWarn').innerHTML = warn.map(w => `<p class="note" style="color:var(--warn)">${esc(w)}</p>`).join('');
  $('rcIngH').textContent = `Ingredients (for all ${rc.servings} serving${rc.servings > 1 ? 's' : ''})`;
  $('rcIngs').innerHTML = rc.ing.map((ing, i) => {
    const opts = ing.f == null ? [] : swapOptions(ing.cat), s = sw[i] != null ? SWAPS[ing.cat]?.[sw[i]] : null, bad = cf.has(i);
    const goalSwap = !bad && !s && opts.some(o => o.good.some(g => need.slice(0, 4).includes(g)));
    const btn = opts.length ? `<button class="swapbtn" data-swi="${i}">${s ? 'Undo' : bad ? 'Swap' : goalSwap ? 'Smart swap' : 'Swap'}</button>` : '';
    const body = s ? `<span>${esc(s.label)}</span><small>${r0(ing.g * s.r)} g · swapped for ${esc(ing.t)}</small>` : `<span>${esc(ing.t)}</span><small>${ing.f == null ? (ing.nut ? `${r0(ing.nut[0])} kcal${ing.g ? ' · ' + r0(ing.g) + ' g' : ''}` : 'tiny amount, not counted') : (ing.g < 10 ? r1(ing.g) : r0(ing.g)) + ' g'}${bad ? ' · contains ' + esc(ing.has.filter(h => a.has(h) || h === 'oats').join(', ')) : ''}</small>`;
    const list = openSw === i && !s ? `<div class="swaplist">${opts.map(o => { const sf = bankFood(o.f), sn = calc(sf, ing.g * o.r / rc.servings, gIdx(sf)), on = calc(bankFood(ing.f), ing.g / rc.servings, gIdx(bankFood(ing.f))); const dk = sn.kcal - on.kcal; return `<button data-pick="${i}:${o.i}"><b>${esc(o.label)}</b><small>${esc(o.tip)} · ${dk > 0 ? '+' : ''}${r0(dk)} kcal a serving</small></button>`; }).join('')}</div>` : '';
    return `<li class="${bad ? 'bad' : ''}"><div>${body}${list}</div>${btn}</li>`;
  }).join('');
}
$('rcIngs').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.swi != null) { const i = +b.dataset.swi, sw = S.rswaps[rc.id] || {}; if (sw[i] != null) { delete sw[i]; S.rswaps[rc.id] = sw; save('rswaps'); openSw = -1; } else openSw = openSw === i ? -1 : i; renderRecipe(); renderRecipes(); }
  if (b.dataset.pick) { const [i, o] = b.dataset.pick.split(':').map(Number); S.rswaps[rc.id] = {...(S.rswaps[rc.id] || {}), [i]: o}; save('rswaps'); openSw = -1; renderRecipe(); renderRecipes(); }
};
$('rcMinus').onclick = () => { rcPort = Math.max(.25, rcPort - .25); renderRecipe(); };
$('rcPlus').onclick = () => { rcPort = Math.min(rc.servings * 2, rcPort + .25); renderRecipe(); };
// this meal's share of the day, minus what's already logged for it, never more than what's left today
function fitTarget() {
  const meal = $('rcMeal').value, share = {Breakfast: .25, Lunch: .3, Dinner: .35, Snacks: .1}[meal] || .3, list = dayEntries();
  const left = S.goals.kcal - totals(list).kcal, mealLeft = S.goals.kcal * share - totals(list.filter(e => e.meal === meal)).kcal;
  return Math.min(left, Math.max(mealLeft, 0));
}
$('rcFit').onclick = () => { const n = recipeNutr(rc), t = fitTarget(); if (t <= 50) return toast(`You’ve already used your ${$('rcMeal').value.toLowerCase()} calories.`); rcPort = clamp(Math.round(t / n.kcal * 4) / 4, .25, rc.servings); renderRecipe(); };
$('rcMeal').onchange = () => renderRecipe();
$('rcFav').onclick = () => toggleFav(rc.id);
$('rcLog').onclick = () => {
  const n = recipeNutr(rc), p = rcPort;
  const food = {id: 'c_r_' + rc.id, name: rc.name, src: 'custom', per: 'item', v: NUT.map(k => n[k]), units: [['serving', null]]};
  const e = makeEntry(food, p, 0, $('rcMeal').value); e.recipe = rc.id; e.fid = null; e.snap = {v: food.v, per: 'item', units: food.units, name: rc.name};
  addEntries([e], `Added ${rc.name} to ${$('rcMeal').value}`); hideAll();
};
$('rcDel').onclick = () => {
  if (!rc?.custom) return;
  const id = rc.id, nm = rc.name;
  S.myRecipes = (S.myRecipes || []).filter(r => r.id !== id);
  S.favs = S.favs.filter(x => x !== id);
  S.week = S.week.filter(w => w.id !== id);
  syncRecipes();
  save('myRecipes', 'favs', 'week');
  hide('shRecipe'); wkBadge();
  if (page === 'recipes') setTab(rTab);
  toast(`Deleted “${nm}”`);
};

// ---------------------------------------------------------------- this week & grocery list
let rTab = 'browse';
const inWeek = id => S.week.find(w => w.id === id);
function setTab(t) {
  rTab = t;
  document.querySelectorAll('#rTabs button').forEach(b => { b.classList.toggle('on', b.dataset.rt === t); b.setAttribute('aria-selected', b.dataset.rt === t); });
  $('rBrowse').hidden = t !== 'browse'; $('rHeadBrowse').hidden = t !== 'browse'; $('rWeek').hidden = t !== 'week'; $('rForYou').hidden = t !== 'foryou';
  if (t === 'week') renderWeekPlan(); else if (t === 'foryou') { fyShow = 12; renderForYou(); } else renderRecipes();
  window.scrollTo(0, 0);
}
$('rTabs').onclick = e => { const b = e.target.closest('[data-rt]'); if (b) setTab(b.dataset.rt); };
const wkBadge = () => { $('wkCount').textContent = S.week.length || ''; };
function toggleWeek(id) {
  const oldW = [...S.week], oldM = [...S.made], oldG = JSON.parse(JSON.stringify(S.groc));
  const wasIn = !!inWeek(id);
  if (wasIn) S.week = S.week.filter(w => w.id !== id);
  else {
    const r = RECIPES.find(x => x.id === id); if (!r) return;
    S.week.push({id, sv: r.servings});
    S.made = [...S.made.filter(m => m.id !== id), {id, at: Date.now()}].slice(-300);
    // bring back any previously cleared grocery items that this newly added recipe needs
    const sw = S.rswaps[r.id] || {};
    r.ing.forEach((ing, i) => {
      const s = sw[i] != null ? SWAPS[ing.cat]?.[sw[i]] : null;
      const f = s ? s.f : ing.f, name = s ? s.label : (ing.n || ing.t);
      const gk = f == null ? 'n:' + name.toLowerCase() : 'f' + f;
      delete S.groc.gone[gk];
    });
    save('made', 'groc');
  }
  save('week'); wkBadge();
  toast(wasIn ? 'Removed from this week' : 'Added to this week. Its ingredients are on your grocery list.', () => {
    S.week = oldW; S.made = oldM; S.groc = oldG; save('week', 'made', 'groc'); wkBadge();
    if (rc?.id === id) updWkBox();
    if (page === 'recipes') setTab(rTab);
  });
}

// store aisles from the USDA food category
const AISLES = ['Produce', 'Meat & seafood', 'Dairy & eggs', 'Bakery & grains', 'Pantry', 'Spices & seasonings', 'Drinks', 'Other'];
const AISLE_RX = [
  ['Pantry', /Dried fruits/],
  ['Produce', /Vegetable|Onions|Tomatoes|Carrots|Spinach|Lettuce|Broccoli|^Corn$|starchy|Fruits and Fruit|Citrus fruits|Apples|Bananas|berries|Mango|red and orange|Other fruits/],
  ['Meat & seafood', /Beef|Pork|Lamb|Poultry|Chicken|Turkey|Sausage|Finfish|Shellfish|cured meats|Luncheon|Meat/],
  ['Dairy & eggs', /Dairy|Egg|Milk|Cheese|cream|Butter|Ice cream|Pudding|Cottage/],
  ['Bakery & grains', /Baked|Cereal|Pasta|breads|Tortillas|Rolls|Oatmeal|Doughnuts|Cookies/],
  ['Drinks', /Wine|Beer|Liquor|Beverages|juice/],
  ['Pantry', /Legume|Beans|Soups|Sauces|Sugars|Sweets|Nut|oils|Fats|condiments|Mayonnaise|Olives|Dips|Soy/],
];
function aisleOf(row) {
  const c = row[2] || '', n = row[0];
  if (/canned|, paste|^Sauce, pasta|^Tomato products|purée|puree/i.test(n)) return 'Pantry';
  if (/Spices and Herbs/.test(c) || /^Salt|^Spices|^Vanilla|^Leavening/.test(n)) return /fresh|raw/i.test(n) && !/^Salt/.test(n) ? 'Produce' : 'Spices & seasonings';
  for (const [a, re] of AISLE_RX) if (re.test(c)) return a;
  return 'Other';
}
const COUNTS = [
  [/^Garlic, raw/, 'clove', 3], [/^Onions, raw|^Onions, red/, '', 148], [/^Shallots/, '', 25], [/^Onions, (spring|young green)|^Scallions/, 'bunch', 100],
  [/^Celery, raw/, 'stalk', 40], [/^Carrots, raw/, '', 60], [/^Peppers, sweet/, '', 120], [/^Peppers, (hot|jalapeno|serrano)/, '', 15],
  [/^Tomatoes, raw/, '', 125], [/^Lemons, raw/, '', 84], [/^Limes, raw/, '', 67], [/^Potatoes, .*raw/, '', 210], [/^Sweet potatoes, .*raw/, '', 130],
  [/^Leeks/, '', 90], [/^Cucumber/, '', 300], [/^Squash, summer|^Zucchini/, '', 200], [/^Eggplant/, '', 450], [/^Avocados/, '', 150],
  [/^Bananas, raw/, '', 118], [/^Apples, raw/, '', 180], [/^Oranges, raw/, '', 140], [/^Ginger root/, 'inch piece', 10], [/^Lettuce/, 'head', 400],
  [/^Cabbage/, 'head', 900], [/^Cauliflower, raw/, 'head', 575], [/^Broccoli, raw/, 'head', 225],
  [/^(Coriander|Parsley|Basil|Mint|Dill|Cilantro|Spearmint|Chives|Thyme, fresh|Rosemary, fresh|Sage, fresh|Tarragon, fresh)/, 'bunch', 30],
  [/^Spinach, raw|^Kale, raw|^Arugula/, 'bunch', 150], [/^Egg, whole|^Eggs, whole/, '', 50]];
const imperial = () => (S.profile?.units || 'imp') === 'imp';
function wt(g) {
  if (!imperial()) return g >= 1000 ? `${r1(g / 1000)} kg` : `${g >= 50 ? Math.round(g / 5) * 5 : r0(g)} g`;
  const oz = g / 28.35;
  return oz >= 16 ? `${r1(oz / 16)} lb` : `${oz < 3 ? r1(oz) : r0(oz)} oz`;
}
const FRAC = {0: '', .25: '¼', .5: '½', .75: '¾'};
function fracText(n, step) { const q = Math.max(step, Math.round(n / step) * step), w = Math.floor(q + 1e-9), f = r1(q - w) === .3 ? .25 : Math.round((q - w) * 4) / 4; return (w || !FRAC[f] ? String(w || '') : '') + (FRAC[f] || '') || '0'; }
// a shopping-friendly amount: "3 onions", "6 cloves", "2 cups", "1.1 lb"
function amountText(fi, g, name) {
  const row = BANK[fi], food = bankFood(fi), aisle = aisleOf(row);
  if (aisle === 'Spices & seasonings' && g < 30) return '';
  if (g < 1) return '';
  // shopping counts USDA doesn't have: [food name, unit word ('' = just a number), grams each]
  const cnt = !/paste|powder|pur[ée]e|ground|dried|flakes|juice|zest/i.test(name) && COUNTS.find(([re]) => re.test(row[0]));
  if (cnt) {
    const [, word, each] = cnt, n = g / each;
    if (word === 'bunch') return `${Math.max(1, Math.ceil(n - .15))} bunch${n > 1.15 ? 'es' : ''}`;
    const c = n >= 4 ? String(Math.ceil(n - .1)) : fracText(n, .5), many = n > 1.1;
    return `${c}${word ? ' ' + word + (many ? (word.endsWith('ch') ? 'es' : 's') : '') : ''} <small>(${wt(g)})</small>`;
  }
  if (/canned/i.test(row[0]) && g >= 150) { const c = Math.ceil(g / 400 - .1); return `${c} can${c > 1 ? 's' : ''} <small>(${wt(g)})</small>`; }
  if (aisle === 'Produce' || /^Egg/.test(row[0])) {
    const nt = tokz(name).map(sing);
    const u = food.units.find(u => u[1] >= 2 && (/^(whole|medium|large|egg|clove|fruit|each|head|bulb|stalk)\b/i.test(u[0]) || nt.includes(sing(tokz(u[0])[0] || ''))));
    if (u) {
      const n = g / u[1];
      if (n >= .3 && n <= 60) {
        const word = (tokz(u[0])[0] || '').replace(/s$/, ''), plain = /^(whole|medium|large|each|fruit|egg)$/.test(word) || nt.includes(sing(word));
        const cnt = n >= 4 ? String(Math.ceil(n)) : fracText(n, .5);
        return `${cnt}${plain ? '' : ' ' + word + (n > 1 ? 's' : '')} <small>(${wt(g)})</small>`;
      }
    }
  }
  if (/milk|stock|broth|cream|wine|juice|beer|water|vinegar|sauce|oil|syrup|honey/i.test(row[0]) && !/cheese|sour cream|ice cream/i.test(row[0])) {
    const cu = food.units.find(u => /^cup/.test(u[0]) && u[1]);
    if (cu) { const c = g / cu[1]; return c >= .25 ? `${fracText(c, .25)} cup${c > 1.1 ? 's' : ''}` : `${Math.max(1, Math.round(c * 16))} tbsp`; }
  }
  return wt(g);
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
function groceries() {
  const items = new Map();
  for (const w of S.week) {
    const r = RECIPES.find(x => x.id === w.id); if (!r) continue;
    const k = w.sv / r.servings, sw = S.rswaps[r.id] || {};
    r.ing.forEach((ing, i) => {
      let f = ing.f, g = ing.g * k, name = ing.n || ing.t;
      const s = sw[i] != null ? SWAPS[ing.cat]?.[sw[i]] : null;
      if (s) { f = s.f; g = ing.g * s.r * k; name = s.label; }
      if (f == null && /^(water|ice)/i.test(name)) return;
      const key = f == null ? 'n:' + name.toLowerCase() : 'f' + f;
      const it = items.get(key) || {key, f, g: 0, names: {}, from: new Set(), qtys: []};
      it.g += g; it.names[name] = (it.names[name] || 0) + 1; it.from.add(r.name);
      if (f == null && ing.qty) it.qtys.push(ing.qty);
      items.set(key, it);
    });
  }
  return [...items.values()].filter(it => !S.groc.gone[it.key]).map(it => {
    const row = it.f != null ? BANK[it.f] : null;
    const name = cap(Object.entries(it.names).sort((a, b) => b[1] - a[1])[0][0]);
    return {...it, name, aisle: row ? aisleOf(row) : (it.qtys?.length ? 'Other' : 'Spices & seasonings'), amt: row ? amountText(it.f, it.g, name) : (it.qtys?.length ? esc(it.qtys[0]) : '')};
  }).filter(it => !(it.f != null && /^Water, (tap|municipal)/i.test(BANK[it.f][0])));
}
function renderWeekPlan() {
  wkBadge();
  const plan = S.week.map(w => ({w, r: RECIPES.find(x => x.id === w.id)})).filter(x => x.r);
  $('wkSum').textContent = plan.length ? `${plan.length} recipe${plan.length > 1 ? 's' : ''} · ${plan.reduce((a, x) => a + x.w.sv, 0)} servings` : '';
  $('wkList').innerHTML = plan.length ? plan.map(({w, r}) => `<div class="wkrow">${art(r)}<button class="open" data-r="${r.id}"><b>${esc(r.name)}</b><small>${r0(recipeNutr(r).kcal)} kcal a serving · ${w.sv} serving${w.sv > 1 ? 's' : ''}</small></button><div class="stepper"><button data-wsv="${r.id}|-1" aria-label="Fewer servings of ${esc(r.name)}">−</button><span>${w.sv}</span><button data-wsv="${r.id}|1" aria-label="More servings of ${esc(r.name)}">+</button></div><button class="rm" data-wrm="${r.id}" aria-label="Remove ${esc(r.name)}">×</button></div>`).join('')
    : `<div class="wkempty"><b>Nothing planned yet</b><p class="hint">Open any recipe, or one of your favorites, and tap “Make this week”. Its ingredients are added to your grocery list.</p><button class="btn ghost" data-gofav="1">Pick from my favorites</button></div>`;
  const items = groceries(), done = S.groc.done, extra = S.groc.extra;
  const groups = AISLES.map(a => [a, items.filter(it => it.aisle === a).sort((x, y) => x.name.localeCompare(y.name))]).filter(([, l]) => l.length);
  const row = it => `<button class="gi${done[it.key] ? ' done' : ''}" data-gk="${esc(it.key)}" aria-pressed="${!!done[it.key]}"><span class="box">${done[it.key] ? '✓' : ''}</span><span class="gt"><b>${esc(it.name)}</b><small>${esc(it.from ? [...it.from].join(', ') : 'Added by you')}</small></span><span class="amt">${it.amt || ''}</span></button>`;
  let html = groups.map(([a, l]) => `<div class="aisle"><h3>${a}</h3>${l.map(row).join('')}</div>`).join('');
  if (extra.length) html += `<div class="aisle"><h3>Added by you</h3>${extra.map(x => row({key: 'x' + x.id, name: x.t})).join('')}</div>`;
  const total = items.length + extra.length, left = items.filter(it => !done[it.key]).length + extra.filter(x => !done['x' + x.id]).length;
  $('gList').innerHTML = html || '<p class="hint">Your grocery list is empty. Add recipes to this week, or type an item above.</p>';
  $('gLeft').textContent = total ? `${left} of ${total} left` : '';
  $('gClearDone').hidden = $('gShare').hidden = !total;
}
$('wkList').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.wsv) { const [id, d] = b.dataset.wsv.split('|'), w = inWeek(id); w.sv = clamp(w.sv + +d, 1, 40); save('week'); renderWeekPlan(); }
  if (b.dataset.wrm) { const old = [...S.week]; S.week = S.week.filter(w => w.id !== b.dataset.wrm); save('week'); renderWeekPlan(); toast('Removed from this week', () => { S.week = old; save('week'); renderWeekPlan(); }); }
  if (b.dataset.gofav) { rMeal = 'fav'; setTab('browse'); }
};
$('gList').onclick = e => {
  const b = e.target.closest('[data-gk]'); if (!b) return;
  const k = b.dataset.gk; if (S.groc.done[k]) delete S.groc.done[k]; else S.groc.done[k] = 1;
  save('groc'); renderWeekPlan();
};
$('gAddForm').onsubmit = e => {
  e.preventDefault(); const t = $('gAdd').value.trim(); if (!t) return;
  S.groc.extra.push({id: Date.now().toString(36), t}); save('groc'); $('gAdd').value = ''; renderWeekPlan();
};
$('gClearDone').onclick = () => {
  const old = JSON.parse(JSON.stringify(S.groc));
  Object.keys(S.groc.done).forEach(k => { if (k[0] === 'x') S.groc.extra = S.groc.extra.filter(x => 'x' + x.id !== k); else S.groc.gone[k] = 1; });
  S.groc.done = {}; save('groc'); renderWeekPlan();
  toast('Checked items removed', () => { S.groc = old; save('groc'); renderWeekPlan(); });
};
$('gNewWeek').onclick = () => {
  const oldW = [...S.week], oldG = JSON.parse(JSON.stringify(S.groc));
  S.week = []; S.groc = {done: {}, extra: [], gone: {}}; save('week', 'groc'); renderWeekPlan();
  toast('Cleared for a new week', () => { S.week = oldW; S.groc = oldG; save('week', 'groc'); renderWeekPlan(); });
};
$('gShare').onclick = async () => {
  const items = groceries(), done = S.groc.done, strip = h => h.replace(/<[^>]+>/g, '');
  const lines = ['Grocery list'];
  AISLES.forEach(a => { const l = items.filter(it => it.aisle === a && !done[it.key]); if (l.length) lines.push('', a.toUpperCase(), ...l.map(it => `- ${it.name}${it.amt ? ': ' + strip(it.amt) : ''}`)); });
  const ex = S.groc.extra.filter(x => !done['x' + x.id]); if (ex.length) lines.push('', 'OTHER', ...ex.map(x => '- ' + x.t));
  const text = lines.join('\n');
  try { if (navigator.share) { await navigator.share({title: 'Grocery list', text}); return; } } catch (err) { if (err.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Grocery list copied'); } catch { toast('Couldn’t share the list on this device.'); }
};
// recipe sheet: make this week
function updWkBox() {
  const w = inWeek(rc.id);
  $('rcWeek').textContent = w ? '✓ On this week’s list' : '+ Make this week';
  $('rcWeek').classList.toggle('on', !!w); $('rcWkStep').hidden = !w; $('rcWkHint').hidden = !w;
  if (w) $('rcWkSv').textContent = w.sv;
}
$('rcWeek').onclick = () => { toggleWeek(rc.id); updWkBox(); if (rTab === 'week') renderWeekPlan(); else if (rTab === 'foryou') renderForYou(); else renderRecipes(); };
$('rcWkMinus').onclick = () => { const w = inWeek(rc.id); if (w) { w.sv = Math.max(1, w.sv - 1); save('week'); updWkBox(); } };
$('rcWkPlus').onclick = () => { const w = inWeek(rc.id); if (w) { w.sv = Math.min(40, w.sv + 1); save('week'); updWkBox(); } };

// ---------------------------------------------------------------- recommendations ("For you")
// learns from what you choose: added to this week (strongest), logged, favorited. Recent choices count more.
const STAPLE = /^(Onions?|Garlic|Salt|Oil|Olive oil|Vegetable oil|Water|Spices|Sugars?|Butter|Wheat flour|Flour|Tomatoes|Tomato|Pepper|Peppers, sweet|Lemons?|Limes?|Egg|Milk|Cream|Stock|Soup|Honey|Vinegar|Ginger|Parsley|Coriander|Basil|Leavening|Vanilla|Carrots|Celery|Cornstarch|Baking)$/i;
const featCache = new Map();
function recipeFeats(r) {
  if (featCache.has(r.id)) return featCache.get(r.id);
  const f = new Map(), add = (k, w) => f.set(k, (f.get(k) || 0) + w);
  if (r.area) add('a:' + r.area, 1);
  if (r.cat && r.cat !== 'Miscellaneous') add('c:' + r.cat, 1.2);
  add('m:' + r.meal, .4);
  // main ingredients: the heaviest few that aren't kitchen staples, by USDA food family ("Beef", "Pasta", "Lentils")
  const mains = new Map();
  r.ing.forEach(i => { if (i.f == null) return; const fam = BANK[i.f][0].split(',')[0].trim(); if (!STAPLE.test(fam)) mains.set(fam, (mains.get(fam) || 0) + i.g); });
  [...mains].sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([k], j) => add('i:' + k, .9 - j * .2));
  r.tags.forEach(t => add('t:' + t, .25));
  featCache.set(r.id, f); return f;
}
const featLabel = k => { const [t, v] = [k.slice(0, 1), k.slice(2)]; return t === 'a' ? v : t === 'c' ? v.toLowerCase() : t === 'i' ? v.replace(/^Crustaceans$/, 'shellfish').replace(/^Fish$/, 'fish').toLowerCase() : t === 't' ? (TAGLBL[v] || v).toLowerCase() : ''; };
function liked() {
  const now = Date.now(), w = new Map(), add = (id, x) => w.set(id, (w.get(id) || 0) + x);
  const decay = at => Math.pow(.5, (now - at) / (30 * 864e5)); // half as much after 30 days
  S.made.forEach(m => add(m.id, 3 * decay(m.at)));
  S.week.forEach(x => { if (!S.made.some(m => m.id === x.id)) add(x.id, 3); });
  S.entries.forEach(e => { if (e.recipe) add(e.recipe, 2 * decay(e.at || now)); });
  S.favs.forEach(id => add(id, 2));
  return [...w].map(([id, x]) => ({r: RECIPES.find(r => r.id === id), w: x})).filter(x => x.r && x.w > .05);
}
function tasteProfile(likes) {
  const p = new Map();
  likes.forEach(({r, w}) => recipeFeats(r).forEach((v, k) => p.set(k, (p.get(k) || 0) + v * w)));
  const max = Math.max(1e-9, ...p.values()); p.forEach((v, k) => p.set(k, v / max));
  return p;
}
function recommend() {
  const likes = liked(); if (!likes.length) return {likes, list: []};
  const prof = tasteProfile(likes), seen = new Set([...likes.map(x => x.r.id), ...S.nope]);
  const recentWeek = new Set(S.week.map(w => w.id));
  const cand = RECIPES.filter(r => !seen.has(r.id) && !recentWeek.has(r.id)).map(r => {
    const g = goalScore(r); if (!fixable(r)) return null;
    const f = recipeFeats(r); let sim = 0, norm = 0;
    f.forEach((v, k) => { sim += v * (prof.get(k) || 0); norm += v; });
    sim /= Math.sqrt(norm || 1);
    // why: the liked recipe it overlaps with most, and the features they share
    let best = null, bestS = 0;
    likes.forEach(l => { const lf = recipeFeats(l.r); let s = 0; f.forEach((v, k) => { if (lf.has(k) && k[0] !== 'm' && k[0] !== 't') s += v * lf.get(k); }); s *= Math.sqrt(l.w); if (s > bestS) { bestS = s; best = l.r; } });
    const shared = best ? [...f.keys()].filter(k => recipeFeats(best).has(k) && 'aci'.includes(k[0])).sort((a, b) => 'aci'.indexOf(a[0]) - 'aci'.indexOf(b[0])).map(featLabel).filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 3) : [];
    return {r, ...g, sim, rs: sim + Math.tanh(g.s / 6) * .25 - g.cf * .3, because: best, shared};
  }).filter(Boolean).sort((a, b) => b.rs - a.rs);
  // keep it varied: each repeat of a cuisine or dish type costs a little
  const out = [], cnt = new Map(), names = new Set(), pool = cand.slice(0, 160);
  const nkey = r => r.name.toLowerCase().replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1'); // "Fettucine alfredo" = "Fettuccine Alfredo"
  likes.forEach(l => names.add(nkey(l.r))); S.nope.forEach(id => { const r = RECIPES.find(x => x.id === id); if (r) names.add(nkey(r)); });
  while (pool.length && out.length < 60) {
    let bi = 0, bv = -1e9;
    pool.forEach((x, i) => { const v = x.rs * Math.pow(.88, (cnt.get('a' + x.r.area) || 0) + (cnt.get('c' + x.r.cat) || 0)); if (v > bv) { bv = v; bi = i; } });
    const [x] = pool.splice(bi, 1); if (names.has(nkey(x.r))) continue; names.add(nkey(x.r)); out.push(x);
    cnt.set('a' + x.r.area, (cnt.get('a' + x.r.area) || 0) + 1); cnt.set('c' + x.r.cat, (cnt.get('c' + x.r.cat) || 0) + 1);
  }
  return {likes, list: out, prof};
}
let fyShow = 12;
function renderForYou() {
  const {likes, list, prof} = recommend();
  if (!likes.length) {
    $('fySum').textContent = '';
    $('fyTaste').innerHTML = '';
    $('fyList').innerHTML = `<div class="wkempty"><b>Your picks will show up here</b><p class="hint">Add recipes to “This week”, log them, or tap ♡ on the ones you like. Bite learns the cuisines, dishes and ingredients you go for and suggests more like them.</p><button class="btn ghost" data-rt="browse">Browse recipes</button></div>`;
    return;
  }
  const top = prof ? [...prof].filter(([k]) => 'aci'.includes(k[0])).sort((a, b) => b[1] - a[1]).map(([k]) => featLabel(k)).filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 5) : [];
  $('fySum').textContent = `From ${likes.length} recipe${likes.length > 1 ? 's' : ''} you chose`;
  $('fyTaste').innerHTML = top.length ? `<p class="hint">You tend to go for</p><div class="tastechips">${top.map(t => `<span>${esc(cap(t))}</span>`).join('')}</div>` : '';
  const shown = list.slice(0, fyShow);
  $('fyList').innerHTML = shown.map(x => {
    const {r, n} = x, wk = !!inWeek(r.id);
    const why = x.because ? `Because you chose ${esc(x.because.name)}${x.shared.length ? ' · ' + esc(x.shared.join(' · ')) : ''}` : esc(x.shared.join(' · '));
    return `<div class="fyrow"><button class="fyopen" data-r="${r.id}">${art(r, 'medium')}<div class="rbody"><b>${esc(r.name)}${wk ? '<span class="inwk">This week</span>' : ''}</b><div class="rmac"><span>${r0(n.kcal)} kcal</span><span>P ${r0(n.p)}</span><span>C ${r0(n.c)}</span><span>F ${r0(n.f)}</span></div><small class="why">${why}</small>${x.cf ? `<small>${x.cf} swap${x.cf > 1 ? 's' : ''} to fit your diet</small>` : ''}</div></button>
      <div class="fyacts"><button class="btn ghost small${wk ? ' on' : ''}" data-wk="${r.id}">${wk ? '✓ This week' : '+ Make this week'}</button><button class="heart" data-fav="${r.id}" aria-label="Favorite">${S.favs.includes(r.id) ? '♥' : '♡'}</button><button class="link" data-nope="${r.id}">Not for me</button></div></div>`;
  }).join('') + (list.length > fyShow ? `<button class="btn ghost" id="fyMore">Show more</button>` : '');
}
$('fyList').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'fyMore') { fyShow += 12; renderForYou(); }
  if (b.dataset.nope) { const id = b.dataset.nope; S.nope.push(id); save('nope'); renderForYou(); toast('Hidden. You’ll see fewer like it.', () => { S.nope = S.nope.filter(x => x !== id); save('nope'); renderForYou(); }); }
  if (b.dataset.rt) setTab(b.dataset.rt);
};

// ---------------------------------------------------------------- settings
$('avoidSet').innerHTML = AVOID.map(([k, l]) => `<label><input type="checkbox" data-av="${k}">${l}</label>`).join('');
$('avoidSv').innerHTML = AVOID.map(([k, l]) => `<label><input type="checkbox" id="av_${k}" value="${k}">${l}</label>`).join('');
let setPct = {p: 30, c: 40, f: 30};
function goalsPct(g) {
  const pk = (+g.p || 0) * 4, ck = (+g.c || 0) * 4, fk = (+g.f || 0) * 9, tot = pk + ck + fk;
  if (!(tot > 0)) return {p: 30, c: 40, f: 30};
  const raw = [['p', pk / tot * 100], ['c', ck / tot * 100], ['f', fk / tot * 100]];
  const fl = raw.map(([k, v]) => [k, Math.floor(v), v - Math.floor(v)]);
  let rem = 100 - fl.reduce((a, x) => a + x[1], 0);
  fl.sort((a, b) => b[2] - a[2]);
  for (let i = 0; i < rem; i++) fl[i][1]++;
  return Object.fromEntries(fl.map(([k, v]) => [k, v]));
}
function gramsFromPct(kcal, pct) {
  const k = Math.max(0, +kcal || 0);
  return {p: r0(k * pct.p / 100 / 4), c: r0(k * pct.c / 100 / 4), f: r0(k * pct.f / 100 / 9)};
}
function renderMacroPct() {
  $('gPp').textContent = setPct.p + '%';
  $('gCp').textContent = setPct.c + '%';
  $('gFp').textContent = setPct.f + '%';
  document.querySelectorAll('#gPresets button').forEach(b => {
    const [p, c, f] = b.dataset.mp.split(',').map(Number);
    b.classList.toggle('on', setPct.p === p && setPct.c === c && setPct.f === f);
  });
}
function syncGramsFromKcal() {
  const m = gramsFromPct(+$('gK').value || 0, setPct);
  $('gP').value = m.p; $('gC').value = m.c; $('gF').value = m.f;
  renderMacroPct();
}
function syncPctAndKcalFromGrams() {
  const p = Math.max(0, +$('gP').value || 0), c = Math.max(0, +$('gC').value || 0), f = Math.max(0, +$('gF').value || 0);
  const k = r0(p * 4 + c * 4 + f * 9);
  if (k > 0) {
    $('gK').value = k;
    setPct = goalsPct({p, c, f});
  }
  renderMacroPct();
}
$('gK').oninput = syncGramsFromKcal;
['gP', 'gC', 'gF'].forEach(id => $(id).oninput = syncPctAndKcalFromGrams);
$('gPresets').onclick = e => {
  const b = e.target.closest('[data-mp]'); if (!b) return;
  const [p, c, f] = b.dataset.mp.split(',').map(Number);
  setPct = {p, c, f};
  syncGramsFromKcal();
};
function openSettings() {
  const g = S.goals, mi = micro();
  setPct = g.pct ? {...g.pct} : goalsPct(g);
  [['gK','kcal'],['gP','p'],['gC','c'],['gF','f'],['gW','water']].forEach(([i, k]) => $(i).value = g[k]);
  renderMacroPct();
  $('gNa').value = mi.na.v; $('gFib').value = mi.fib.v; $('usdaKey').value = S.usdaKey; $('geminiKey').value = S.geminiKey || ''; $('gemStatus').textContent = '';
  document.querySelectorAll('[data-av]').forEach(c => c.checked = S.avoid.includes(c.dataset.av));
  $('impText').hidden = true; $('impGo').hidden = true;
  show('shSettings');
}
$('setBtn').onclick = openSettings;
$('saveSet').onclick = () => {
  const kcal = +$('gK').value || 2000;
  const pct = {...setPct};
  const p = +$('gP').value || gramsFromPct(kcal, pct).p;
  const c = +$('gC').value || gramsFromPct(kcal, pct).c;
  const f = +$('gF').value || gramsFromPct(kcal, pct).f;
  S.goals = {...S.goals, kcal, p, c, f, pct, water: clamp(+$('gW').value || 8, 1, 20)};
  S.plan = S.plan || {notes: [], warn: [], prio: [], micro: defaultMicro(S.goals.kcal), sfatPct: 10};
  if (+$('gNa').value) S.plan.micro.na.v = +$('gNa').value;
  if (+$('gFib').value) S.plan.micro.fib.v = +$('gFib').value;
  S.plan.micro.sfat.v = r0(S.goals.kcal * (S.plan.sfatPct || 10) / 100 / 9);
  const customNote = {custom: 1, t: `${S.goals.kcal.toLocaleString()} kcal, protein ${S.goals.p} g (${pct.p}%), carbs ${S.goals.c} g (${pct.c}%), fat ${S.goals.f} g (${pct.f}%).`, why: 'Custom targets saved in Settings (macros locked to percentages).'};
  const restNotes = (S.plan.notes || []).filter(n => !n.custom);
  S.plan = {...S.plan, notes: [customNote, ...restNotes]};
  save('goals', 'plan'); renderAll(); hide('shSettings'); toast('Targets saved');
};
$('avoidSet').onchange = () => { S.avoid = [...document.querySelectorAll('[data-av]:checked')].map(c => c.dataset.av); save('avoid'); renderAll(); };
$('usdaKey').onchange = () => { S.usdaKey = $('usdaKey').value.trim(); save('usdaKey'); };
const saveGemKey = () => { S.geminiKey = $('geminiKey').value.trim(); save('geminiKey'); syncPhotoGate(); };
$('geminiKey').onchange = saveGemKey;
$('geminiKey').onblur = saveGemKey;
$('testGemini').onclick = async () => {
  saveGemKey();
  if (!S.geminiKey) { $('gemStatus').className = 'status err'; $('gemStatus').textContent = 'Paste a Gemini API key above first.'; return; }
  $('gemStatus').className = 'status'; $('gemStatus').textContent = 'Testing key…'; $('testGemini').disabled = true;
  try {
    await callGemini([{text: 'Return JSON: {"ok":true}'}], 32);
    $('gemStatus').className = 'status ok'; $('gemStatus').textContent = 'Connected! Photo AI & AI Speech are ready.';
  } catch (e) {
    $('gemStatus').className = 'status err'; $('gemStatus').textContent = e.message || 'Key test failed.';
  }
  $('testGemini').disabled = false;
};
$('expBtn').onclick = async () => {
  const data = JSON.stringify({app: 'bite', v: 1, at: new Date().toISOString(), ...S});
  try { await navigator.clipboard.writeText(data); toast('Backup copied. Paste it into Notes or an email to yourself.'); }
  catch { $('impText').hidden = false; $('impText').value = data; $('impText').select(); toast('Select all and copy the text below.'); }
};
$('impBtn').onclick = () => { $('impText').hidden = false; $('impGo').hidden = false; $('impText').value = ''; $('impText').focus(); };
$('impGo').onclick = () => {
  try { const d = JSON.parse($('impText').value); if (d.app !== 'bite') throw 0; Object.keys(S).forEach(k => { if (k in d) S[k] = d[k]; }); syncRecipes(); save(); renderAll(); hide('shSettings'); toast('Backup restored'); }
  catch { toast('That doesn’t look like a Bite backup.'); }
};

// ---------------------------------------------------------------- survey
$('condList').innerHTML = CONDS.map(([k, n]) => `<label><input type="checkbox" id="c_${k}" value="${k}">${n}</label>`).join('');
const PACE = {lose: [['0.25','Slow: about 0.5 lb (0.25 kg) a week'],['0.5','Steady: about 1 lb (0.5 kg) a week'],['0.75','Faster: about 1.5 lb (0.7 kg) a week'],['1','Aggressive: about 2 lb (0.9 kg) a week']], gain: [['0.12','Lean: about 0.25 lb (0.1 kg) a week'],['0.25','Steady: about 0.5 lb (0.25 kg) a week']]};
let svStep = 0, svRes = null;
const radio = n => document.querySelector(`input[name=${n}]:checked`)?.value;
const setRadio = (n, v) => { const el = document.querySelector(`input[name=${n}][value="${v}"]`); if (el) el.checked = true; };
function svUnits() { const imp = radio('units') === 'imp'; document.querySelectorAll('.imp').forEach(e => e.hidden = !imp); document.querySelectorAll('.met').forEach(e => e.hidden = imp); $('svWtL').textContent = imp ? 'Weight lb' : 'Weight kg'; }
function svPaceOpts() { const g = radio('goal'), o = PACE[g]; $('paceBox').hidden = !o; if (o) { const cur = $('svPace').value; $('svPace').innerHTML = o.map(([v, t]) => `<option value="${v}">${t}</option>`).join(''); $('svPace').value = o.some(x => x[0] === cur) ? cur : o[g === 'lose' ? 1 : 0][0]; } }
function svSex() { $('pregBox').hidden = radio('sex') !== 'f'; if (radio('sex') !== 'f') $('svPreg').value = ''; }
document.querySelectorAll('input[name=units]').forEach(e => e.onchange = svUnits);
document.querySelectorAll('input[name=goal]').forEach(e => e.onchange = svPaceOpts);
document.querySelectorAll('input[name=sex]').forEach(e => e.onchange = svSex);
function collect() {
  const imp = radio('units') === 'imp', lb = 2.20462;
  const cm = imp ? ((+$('svFt').value || 0) * 12 + (+$('svIn').value || 0)) * 2.54 : +$('svCm').value;
  const kg = imp ? (+$('svWt').value) / lb : +$('svWt').value;
  return {units: imp ? 'imp' : 'met', sex: radio('sex'), age: +$('svAge').value, cm: r1(cm), kg: r1(kg), bf: +$('svBf').value || null, goal: radio('goal'), pace: +$('svPace').value || 0,
    job: +$('svJob').value, ex: +$('svEx').value, extype: radio('extype'), steps: +$('svSteps').value || null, diet: $('svDiet').value, alc: +$('svAlc').value,
    avoid: AVOID.map(a => a[0]).filter(k => $('av_' + k).checked), preg: $('svPreg').value, conds: CONDS.map(c => c[0]).filter(k => $('c_' + k).checked), meds: $('svMeds').value.trim()};
}
function fill(p) {
  if (!p) { AVOID.forEach(([k]) => $('av_' + k).checked = S.avoid.includes(k)); return; }
  setRadio('units', p.units || 'imp'); svUnits(); if (p.sex) setRadio('sex', p.sex); svSex();
  $('svAge').value = p.age || '';
  if (p.units === 'met') { $('svCm').value = p.cm || ''; $('svWt').value = p.kg || ''; }
  else { const ins = (p.cm || 0) / 2.54; $('svFt').value = p.cm ? Math.floor(ins / 12) : ''; $('svIn').value = p.cm ? Math.round(ins % 12) : ''; $('svWt').value = p.kg ? r0(p.kg * 2.20462) : ''; }
  $('svBf').value = p.bf || ''; setRadio('goal', p.goal || 'keep'); svPaceOpts(); if (p.pace) $('svPace').value = String(p.pace);
  $('svJob').value = String(p.job || 1.2); $('svEx').value = String(p.ex ?? 0); setRadio('extype', p.extype || 'mix'); $('svSteps').value = p.steps ? String(p.steps) : '';
  $('svDiet').value = p.diet || 'omni'; $('svAlc').value = String(p.alc || 0); $('svPreg').value = p.preg || '';
  AVOID.forEach(([k]) => $('av_' + k).checked = (p.avoid || S.avoid).includes(k));
  CONDS.forEach(([k]) => $('c_' + k).checked = (p.conds || []).includes(k)); $('svMeds').value = p.meds || '';
}
function svValidate() {
  if (svStep !== 0) return '';
  const p = collect();
  if (!p.sex) return 'Choose female or male.';
  if (!(p.age >= 13 && p.age <= 110)) return 'Enter your age.';
  if (!(p.cm >= 120 && p.cm <= 230)) return 'Enter your height.';
  if (!(p.kg >= 30 && p.kg <= 300)) return 'Enter your weight.';
  if (p.bf && !(p.bf >= 3 && p.bf <= 60)) return 'Body fat should be between 3 and 60%, or leave it blank.';
  return '';
}
// evidence-based formulas, then adjustments for diagnosed conditions
function computePlan(p) {
  const notes = [], warn = [], pr = new Set(), f = p.sex === 'f', m = !f, a = p.age, hM = p.cm / 100, bmi = p.kg / (hM * hM), C = k => p.conds.includes(k);
  let bmr, how;
  if (p.bf) { bmr = 370 + 21.6 * p.kg * (1 - p.bf / 100); how = 'Katch-McArdle formula (uses your body fat)'; }
  else { bmr = 10 * p.kg + 6.25 * p.cm - 5 * a + (m ? 5 : -161); how = 'Mifflin-St Jeor formula'; }
  let pal = p.job + p.ex; if (p.steps) { const sp = p.steps < 5000 ? 1.2 : p.steps < 10000 ? 1.35 : p.steps < 12500 ? 1.5 : 1.65; pal = Math.max(pal, sp + p.ex * .6); }
  pal = clamp(pal, 1.2, 2.2);
  const tdee = bmr * pal; let kcal = tdee, adj = 0;
  const preg = /^t/.test(p.preg), bf = p.preg === 'bf';
  if (p.goal === 'lose' && !preg && !bf) adj = -p.pace * 1100;
  if (p.goal === 'gain') adj = p.pace * 1100;
  if (p.goal === 'lose' && (preg || bf)) warn.push('Weight loss targets are turned off during pregnancy and breastfeeding. Talk to your doctor about weight goals.');
  if (p.goal === 'lose' && bmi < 20) { adj = 0; warn.push('Your BMI is already at the low end of the healthy range, so this plan keeps calories at maintenance. Check with your doctor before trying to lose weight.'); }
  kcal += adj;
  if (p.preg === 't2') { kcal += 340; notes.push({t: '+340 kcal for the 2nd trimester.', why: 'Standard pregnancy guidance.'}); }
  if (p.preg === 't3') { kcal += 452; notes.push({t: '+452 kcal for the 3rd trimester.', why: 'Standard pregnancy guidance.'}); }
  if (bf) { kcal += 330; notes.push({t: '+330 kcal for breastfeeding.', why: 'Standard lactation guidance.'}); }
  const floor = Math.max(m ? 1500 : 1200, bmr);
  if (kcal < floor) { kcal = floor; warn.push(`Calories are held at ${(Math.round(floor / 10) * 10).toLocaleString()} kcal${floor > (m ? 1500 : 1200) ? ', your resting burn,' : ''} so you don't under-eat. To lose faster, add activity rather than eating less, or work with your doctor.`); }
  if (C('masld') && p.goal !== 'lose' && bmi >= 25) notes.push({t: 'Losing 7–10% of body weight is the primary treatment for fatty liver. Consider choosing "Lose fat".', why: 'AASLD guidance (even 3–5% lowers liver fat; 7–10% resolves inflammation).'});
  if (C('masld') && p.alc >= 1) warn.push('With fatty liver disease, minimize or avoid alcohol — it accelerates liver fat buildup and inflammation.');
  kcal = Math.round(kcal / 10) * 10;
  notes.unshift({t: `${kcal.toLocaleString()} kcal a day: ${r0(tdee).toLocaleString()} to maintain${adj ? `, ${adj < 0 ? 'minus' : 'plus'} ${Math.abs(r0(adj))} for your goal` : ''}.`, why: `Resting burn ${r0(bmr)} kcal (${how}) × activity ${pal.toFixed(2)}.`});
  const refKg = bmi > 30 ? 25 * hM * hM + .25 * (p.kg - 25 * hM * hM) : p.kg;
  const lifts = p.extype !== 'cardio' && p.ex > 0;
  let ppk = p.goal === 'lose' ? (lifts ? 2.0 : 1.6) : p.goal === 'gain' ? 1.8 : (p.ex > 0 ? (lifts ? 1.6 : 1.3) : 1.0);
  if (a >= 65) ppk = Math.max(ppk, 1.2);
  if (C('t2d')) ppk = Math.max(ppk, 1.4);
  if (C('masld')) ppk = Math.max(ppk, 1.3);
  if (C('pcos')) ppk = Math.max(ppk, 1.6);
  if (C('osteo')) ppk = Math.max(ppk, 1.2);
  if (C('gout') && !C('dial')) ppk = Math.min(ppk, 1.6);
  let pg = ppk * refKg; if (preg && p.preg !== 't1') pg += 25; if (bf) pg += 25;
  if (C('ckd') && !C('dial')) { pg = .8 * refKg; notes.push({t: `Protein set to ${r0(pg)} g (0.8 g per kg).`, why: 'KDIGO 2024 guidance for non-dialysis CKD recommends 0.8 g/kg and avoiding high protein (>1.3 g/kg). Confirm your exact target (often 0.6–0.8 g/kg) with your nephrologist.'}); }
  if (C('dial')) { pg = 1.2 * refKg; notes.push({t: `Protein set to ${r0(pg)} g (1.2 g per kg).`, why: 'Dialysis removes protein, so needs go up (KDOQI guidance: 1.0–1.2 g/kg).'}); }
  pg = r0(pg);
  let fatPct = p.diet === 'med' ? .35 : .3, cap = null, maxCarbG = null, carbG = null;
  if (p.diet === 'keto') carbG = 30;
  if (p.diet === 'lowcarb') { cap = .26; maxCarbG = 130; }
  if (C('t2d')) {
    const t2Cap = C('ckd') && !C('dial') ? .35 : .25, t2Max = C('ckd') && !C('dial') ? 160 : 130;
    cap = Math.min(cap ?? 1, t2Cap); maxCarbG = Math.min(maxCarbG ?? 1e9, t2Max);
  }
  if (C('t1d') && !C('t2d')) {
    cap = Math.min(cap ?? 1, .4); maxCarbG = Math.min(maxCarbG ?? 1e9, 180);
  }
  if (C('pcos')) { cap = Math.min(cap ?? 1, .35); maxCarbG = Math.min(maxCarbG ?? 1e9, 150); }
  if (C('masld')) { cap = Math.min(cap ?? 1, .35); maxCarbG = Math.min(maxCarbG ?? 1e9, 160); }
  let fg, cg, carbCapped = false;
  if (carbG != null) { cg = carbG; fg = r0((kcal - pg * 4 - cg * 4) / 9); carbCapped = true; }
  else {
    fg = r0(Math.max(kcal * fatPct, .6 * p.kg) / 9);
    cg = r0((kcal - pg * 4 - fg * 9) / 4);
    const limG = Math.min(cap ? r0(kcal * cap / 4) : 1e9, maxCarbG ?? 1e9);
    if (cg > limG) {
      cg = limG; carbCapped = true;
      // When carbs are lowered for insulin/metabolic conditions, share calories with lean protein (up to ~30% / 2.0 g/kg) so fat doesn't climb excessively
      if (!C('ckd') && !C('dial') && !C('gout') && p.diet !== 'keto') {
        const targetP = r0(Math.min(2.0 * refKg, kcal * .3 / 4));
        if (targetP > pg) pg = targetP;
      }
      fg = r0((kcal - pg * 4 - cg * 4) / 9);
    }
  }
  if (cg < 0) { cg = 0; fg = r0((kcal - pg * 4) / 9); }
  if (fg < r0(.5 * p.kg)) { fg = r0(.5 * p.kg); cg = Math.max(0, r0((kcal - pg * 4 - fg * 9) / 4)); }
  notes.splice(1, 0, {t: `Protein ${pg} g, carbs ${cg} g, fat ${fg} g.`, why: carbCapped
    ? `Protein ${(pg / p.kg).toFixed(1)} g/kg; carbs capped at ${cg} g (${r0(cg * 4 / kcal * 100)}%); remaining ${r0(fg * 9 / kcal * 100)}% from fat (favor unsaturated fats like olive oil, fish, nuts and avocado).`
    : `Protein ${(pg / p.kg).toFixed(1)} g/kg for your goal and training; fat ${r0(fg * 9 / kcal * 100)}% of calories; the rest from carbs.`});
  if (C('t2d')) {
    const mealLo = r0(cg * .27), mealHi = r0(cg * .33);
    notes.push({t: `Carbs capped at ${cg} g/day (about ${mealLo}–${mealHi} g per meal). Carbs per meal show in your log.`, why: 'ADA consensus recognizes lower-carb patterns (≤130 g/day or ~30–45 g/meal) to blunt blood sugar spikes and improve A1c. Emphasize high-fiber, minimally processed carbs and coordinate medication changes with your care team.'});
  }
  if (C('t1d')) {
    notes.push({t: `Moderate, predictable carbs (${cg} g/day, about ${r0(cg / 3)} g per meal). Carbs per meal show in your log.`, why: 'Helps with consistent insulin-to-carb dosing. Follow the exact carb targets and insulin ratios your diabetes team gave you.'});
    if (p.diet === 'keto' || p.diet === 'lowcarb') warn.push('With Type 1 diabetes, lowering carbs significantly changes insulin needs and raises hypoglycemia risk. Coordinate closely with your endocrinologist.');
  }
  if (C('pcos')) notes.push({t: `Lower-glycemic carbs (≤${cg} g/day), higher protein (${pg} g) and at least 30 g fiber.`, why: 'Targets insulin resistance (present in 50–75% of PCOS). Pair carbs with protein, fiber and healthy fats; magnesium and vitamin D are also watched.'});
  const mi = defaultMicro(kcal);
  mi.k.v = m ? 3400 : 2600; if (a < 19) mi.k.v = m ? 3000 : 2300;
  mi.ca.v = a < 19 ? 1300 : (f && a > 50) || a > 70 ? 1200 : 1000;
  mi.fe.v = m ? (a < 19 ? 11 : 8) : (a < 19 ? 15 : a <= 50 ? 18 : 8); if (preg) mi.fe.v = 27; if (bf) mi.fe.v = 9;
  mi.mg.v = m ? (a < 19 ? 410 : a <= 30 ? 400 : 420) : (a < 19 ? 360 : a <= 30 ? 310 : 320); if (preg) mi.mg.v += 40;
  mi.vd.v = a > 70 ? 20 : 15; mi.vc.v = m ? 90 : 75; if (preg) mi.vc.v = 85; if (bf) mi.vc.v = 120;
  mi.b12.v = preg ? 2.6 : bf ? 2.8 : 2.4; mi.fol.v = preg ? 600 : bf ? 500 : 400;
  let sfatPct = 10;
  if (p.diet === 'vegan' || p.diet === 'veg') { pr.add('b12'); notes.push({t: 'Vitamin B12 is a priority.', why: p.diet === 'vegan' ? 'B12 is found almost only in animal foods, so vegans generally need a supplement or fortified foods.' : 'Vegetarians often run low on B12.'}); mi.fe.v = r0(mi.fe.v * 1.8); notes.push({t: `Iron target raised to ${mi.fe.v} mg.`, why: 'Iron from plants is absorbed less well, so the recommended intake is 1.8× higher for vegetarians and vegans.'}); }
  if (preg) { pr.add('fol'); pr.add('fe'); notes.push({t: 'Folate (600 mcg) and iron (27 mg) are priorities.', why: 'Needs rise in pregnancy. Most doctors also recommend a prenatal vitamin.'}); }
  if (f && a >= 19 && a <= 50 && !preg) pr.add('fe'); if (a > 50) pr.add('b12');
  if (C('t2d')) { sfatPct = Math.min(sfatPct, 8); mi.fib.v = Math.max(mi.fib.v, 30); pr.add('fib'); pr.add('mg'); notes.push({t: 'Fiber at least 30 g, saturated fat under 8%, magnesium watched.', why: 'Fiber slows glucose absorption; keeping saturated fat low protects cardiovascular health alongside blood sugar.'}); }
  if (C('t1d')) { mi.fib.v = Math.max(mi.fib.v, 30); pr.add('fib'); }
  if (C('pcos')) { sfatPct = Math.min(sfatPct, 8); mi.fib.v = Math.max(mi.fib.v, 30); pr.add('fib'); pr.add('mg'); pr.add('vd'); }
  if (C('masld')) { sfatPct = Math.min(sfatPct, 7); mi.fib.v = Math.max(mi.fib.v, 30); pr.add('fib'); pr.add('sfat'); notes.push({t: `Carbs capped at ${cg} g, saturated fat under 7%, fiber at least 30 g.`, why: 'AASLD guidance: limiting added sugars/fructose, refined carbs and saturated fat while favoring Mediterranean unsaturated fats reduces liver fat.'}); }
  if (C('htn')) {
    mi.na.v = Math.min(mi.na.v, 1500); sfatPct = Math.min(sfatPct, 7); mi.fib.v = Math.max(mi.fib.v, 30);
    pr.add('na'); pr.add('mg'); pr.add('fib');
    if (!C('ckd') && !C('dial')) { mi.k.v = Math.max(mi.k.v, m ? 3800 : 3500); pr.add('k'); }
    notes.push({t: `Sodium limit 1,500 mg${!C('ckd') && !C('dial') ? `, potassium ${mi.k.v.toLocaleString()} mg` : ''}, saturated fat under 7%.`, why: 'AHA/ACC & DASH guidance for blood pressure: cutting sodium while boosting potassium, magnesium and fiber from vegetables, fruit, beans and low-fat dairy lowers systolic BP.'});
  }
  if (C('chol')) { sfatPct = Math.min(sfatPct, 6); mi.na.v = Math.min(mi.na.v, 2000); mi.fib.v = Math.max(mi.fib.v, 30); pr.add('sfat'); pr.add('fib'); pr.add('na'); notes.push({t: 'Saturated fat under 6% of calories, fiber at least 30 g, sodium under 2,000 mg.', why: 'AHA/ACC guidance for lowering LDL cholesterol. Soluble fiber from oats, beans, lentils and barley helps most.'}); }
  if (C('osteo')) {
    mi.ca.v = 1200; mi.vd.v = Math.max(mi.vd.v, a >= 50 ? 25 : 20); mi.na.v = Math.min(mi.na.v, 2000);
    ['ca','vd','mg'].forEach(k => pr.add(k));
    notes.push({t: `Calcium 1,200 mg, vitamin D ${mi.vd.v} mcg (${mi.vd.v * 40} IU), protein ≥1.2 g/kg, sodium ≤2,000 mg.`, why: 'BHOF bone health guidance: calcium, vitamin D, magnesium and adequate protein build bone strength, while lower sodium reduces urinary calcium loss.'});
  }
  if (C('ckd') || C('dial')) {
    mi.na.v = Math.min(mi.na.v, 2000); mi.k.skip = 1; pr.delete('k'); pr.add('na');
    if (!C('ibs')) mi.fib.v = Math.max(mi.fib.v, 25);
    notes.push({t: 'Sodium limit 2,000 mg. Potassium target turned off.', why: 'KDIGO/KDOQI guidance: kidney disease can make potassium and phosphorus build up. Follow the exact electrolyte limits your nephrology team sets.'});
    if (C('osteo')) warn.push('Because you have both kidney disease and bone loss, confirm your exact calcium and vitamin D targets with your nephrologist before taking supplements.');
  }
  if (C('celiac')) {
    if (!C('ibs')) mi.fib.v = Math.max(mi.fib.v, 28);
    notes.push({t: 'Strictly gluten-free. Iron, calcium, vitamin D, B12, folate and fiber are watched.', why: 'Celiac malabsorption and unenriched gluten-free grains commonly cause these gaps. Recipes flag gluten and offer swaps — always check labels too.'});
    ['fe','ca','vd','b12','fol','fib'].forEach(k => pr.add(k));
  }
  if (C('ibs')) { mi.fib.v = Math.min(mi.fib.v, 25); pr.add('fib'); notes.push({t: 'Fiber target moderated to 25 g/day.', why: 'ACG IBS guidance: build fiber slowly and favor soluble fiber (oats, chia, psyllium, carrots) over harsh insoluble bran. A dietitian can guide a low-FODMAP trial.'}); }
  if (C('gout')) notes.push({t: 'Extra hydration added; protein kept moderate (≤1.6 g/kg).', why: 'ACR gout guidance: stay well hydrated and limit organ meats, shellfish, beer/alcohol and high-fructose sugary drinks. Favor low-fat dairy, eggs and plant proteins; high-dose vitamin C supplements are not recommended for gout.'});
  if (C('hypo')) { ['vd','fe','b12'].forEach(k => pr.add(k)); notes.push({t: 'No crash calorie cut; vitamin D, iron and B12 are watched.', why: 'Treated hypothyroidism does not need extreme restriction, and deficiencies in D, iron and B12 commonly overlap. Take levothyroxine 30–60 min before food and 4 hours away from calcium or iron.'}); }
  if (C('anemia')) { mi.vc.v = Math.max(mi.vc.v, 100); pr.add('fe'); pr.add('vc'); notes.push({t: `Iron (${mi.fe.v} mg) and vitamin C (${mi.vc.v} mg) are priorities.`, why: 'Vitamin C boosts iron absorption; keep coffee, tea and calcium supplements separate from iron-rich meals. Follow your doctor’s prescribed iron supplement dose.'}); }
  if (C('lowd')) { mi.vd.v = Math.max(mi.vd.v, a >= 50 ? 25 : 20); pr.add('vd'); notes.push({t: `Vitamin D target raised to ${mi.vd.v} mcg (${mi.vd.v * 40} IU).`, why: 'Food rarely corrects a deficiency on its own. Take vitamin D with a meal containing fat and follow your doctor’s repletion dose.'}); }
  if (C('lowb12')) { mi.b12.v = Math.max(mi.b12.v, 4); pr.add('b12'); pr.add('fol'); notes.push({t: 'Vitamin B12 target raised to 4 mcg and folate is watched.', why: 'Aim for B12-rich or fortified foods alongside your doctor’s oral or injection repletion plan.'}); }
  if (p.alc === 2) notes.push({t: 'Drinks count too.', why: 'Alcohol has 7 kcal per gram and is easy to forget, so log it.'});
  if (/warfarin|coumadin/i.test(p.meds)) notes.push({t: 'You take warfarin: keep vitamin K steady.', why: 'Eat about the same amount of leafy greens each week instead of big swings, and talk to your doctor before changing your diet.'});
  if (/metformin/i.test(p.meds)) { pr.add('b12'); notes.push({t: 'Vitamin B12 is watched.', why: 'Long-term metformin can lower B12.'}); }
  if (a < 18) warn.push('These formulas are designed for adults. Teens should set nutrition goals with a doctor.');
  mi.sfat.v = r0(kcal * sfatPct / 100 / 9);
  let wg = clamp(Math.round(p.kg * 35 / 240), 6, 16); if (preg) wg += 1; if (bf) wg += 3;
  if (C('gout') && !C('dial')) wg = Math.min(16, wg + 2);
  if (C('dial')) { wg = S.goals.water || 8; notes.push({t: 'Water goal not changed.', why: 'Dialysis usually comes with a fluid limit. Set the glass count to match it.'}); }
  if (p.avoid.length) notes.push({t: `Avoiding: ${p.avoid.map(k => AVOID.find(x => x[0] === k)[1].toLowerCase()).join(', ')}.`, why: 'Recipes flag these and suggest swaps. Always check labels yourself.'});
  return {goals: {kcal, p: pg, c: cg, f: fg, water: wg}, plan: {notes, warn, prio: [...pr], micro: mi, sfatPct, bmr: r0(bmr), tdee: r0(tdee)}};
}
function renderResult() {
  const {goals: g, plan: pl} = svRes, mi = pl.micro;
  $('svResult').innerHTML = `<div class="big4"><div><b>${g.kcal.toLocaleString()}</b>kcal</div><div><b>${g.p}g</b>protein</div><div><b>${g.c}g</b>carbs</div><div><b>${g.f}g</b>fat</div></div>
  ${pl.warn.map(w => `<p class="note" style="color:var(--warn)">${esc(w)}</p>`).join('')}
  <h3>Why these numbers</h3><div class="plan"><ul>${pl.notes.map(n => `<li>${esc(n.t)} <small>${esc(n.why)}</small></li>`).join('')}</ul></div>
  <h3>Daily vitamins and minerals</h3><div class="card">${MICRO.filter(m => !mi[m.k].skip).map(m => `<div class="nut"><span>${m.n}${pl.prio.includes(m.k) ? ' ★' : ''}</span><span></span><span>${mi[m.k].max ? 'max ' : ''}${fmt(mi[m.k].v)} ${m.u}</span></div>`).join('')}</div>
  <p class="note">Based on standard formulas and guidelines (Dietary Reference Intakes, ADA, AHA/ACC, KDIGO/KDOQI, AASLD, ACG, ACR, BHOF). This isn’t medical advice: if your doctor or dietitian gave you specific numbers, use theirs in Settings.</p>`;
}
function svGo(n) {
  svStep = clamp(n, 0, 5);
  document.querySelectorAll('.svstep').forEach(d => d.hidden = +d.dataset.sv !== svStep);
  $('svProg').style.width = ((svStep + 1) / 6 * 100) + '%'; $('svStepLbl').textContent = `Step ${svStep + 1} of 6`;
  $('svBack').style.visibility = svStep ? 'visible' : 'hidden';
  $('svNext').textContent = svStep === 4 ? 'See my targets' : svStep === 5 ? 'Use these targets' : 'Next';
  $('svStatus').textContent = '';
  if (svStep === 5) { svRes = computePlan(collect()); renderResult(); }
  $('shSurvey').scrollTop = 0;
}
$('svNext').onclick = () => {
  const err = svValidate(); if (err) { $('svStatus').textContent = err; $('svStatus').className = 'status err'; return; }
  if (svStep < 5) return svGo(svStep + 1);
  S.profile = collect(); S.avoid = S.profile.avoid; S.goals = {...S.goals, ...svRes.goals, pct: goalsPct(svRes.goals)}; S.plan = svRes.plan;
  save('profile', 'avoid', 'goals', 'plan'); renderAll(); hideAll(); toast('Your personal targets are set');
};
$('svBack').onclick = () => svGo(svStep - 1);
function openSurvey() { fill(S.profile); if (!S.profile) { svUnits(); svPaceOpts(); svSex(); } svGo(0); show('shSurvey'); }
$('startSurvey').onclick = openSurvey; $('setSurvey').onclick = () => { hide('shSettings'); openSurvey(); }; $('editPlan').onclick = openSurvey;
svUnits(); svPaceOpts(); svSex();

// ---------------------------------------------------------------- navigation & events
let page = 'today';
function go(p) {
  page = p; $('pgToday').hidden = p !== 'today'; $('pgRecipes').hidden = p !== 'recipes';
  document.querySelectorAll('.dock [data-go]').forEach(b => b.classList.toggle('on', b.dataset.go === p));
  if (p === 'recipes') setTab(rTab); window.scrollTo(0, 0);
}
document.querySelector('.dock').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.go) go(b.dataset.go);
  if (b.dataset.act === 'search') openSearch();
  if (b.dataset.act === 'speak') openSpeak();
  if (b.dataset.act === 'scan') openScanner();
};
$('todayPhoto').onclick = () => openPhoto();
$('spPhotoBtn').onclick = () => { hide('shSpeak'); openPhoto($('spMeal').value); };
$('prev').onclick = () => { day = addDays(day, -1); renderToday(); };
$('next').onclick = () => { if (key(day) < today()) { day = addDays(day, 1); renderToday(); } };
$('meals').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.add) openSearch(b.dataset.add);
  if (b.dataset.savemeal) openSaveMeal(b.dataset.savemeal);
  if (b.dataset.del) { const x = S.entries.find(z => z.id === b.dataset.del); S.entries = S.entries.filter(z => z.id !== b.dataset.del); save('entries'); renderToday(); toast('Removed ' + x.name, () => { S.entries.push(x); save('entries'); renderToday(); }); }
  if (b.dataset.ed) openEdit(b.dataset.ed);
};
$('savedMeals').onclick = e => {
  const b = e.target.closest('[data-sm]'); if (!b) return;
  const f = savedMealsList[+b.dataset.sm]; if (!f) return;
  const [ui, amt] = defaultUnit(f), m = f.meal || guessMeal();
  addEntries([makeEntry(f, amt, ui, m)], `Added ${f.name} to ${m}`);
};
$('manageSaved').onclick = () => openSearch(null, 'mine');
$('week').onclick = e => {
  const b = e.target.closest('[data-day]'); if (!b) return;
  const [y, m, d] = b.dataset.day.split('-').map(Number);
  day = new Date(y, m - 1, d); renderToday();
};
$('water').onclick = e => { const b = e.target.closest('[data-w]'); if (!b) return; const k = key(day), i = +b.dataset.w, cur = S.water[k] || 0; S.water[k] = i < cur && i === cur - 1 ? i : i + 1; save('water'); renderToday(); };
$('recent').onclick = e => {
  const b = e.target.closest('[data-re]'); if (!b) return; const src = recentItems[+b.dataset.re];
  const food = entryFood(src);
  const ne = food && src.amt != null ? makeEntry(food, src.amt, src.ui || 0, guessMeal()) : {...src, id: newId(), day: key(day), meal: guessMeal(), at: Date.now()};
  if (src.recipe) { ne.recipe = src.recipe; ne.name = src.name; ne.fid = null; ne.snap = src.snap; }
  addEntries([ne], `Added ${src.name.split(',')[0]} to ${guessMeal()}`);
};
$('alerts').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.show) { const p = $('alerts').querySelector(`[data-tip="${b.dataset.show}"]`); p.hidden = !p.hidden; }
  if (b.dataset.dis) { S.dismissed[b.dataset.dis] = Date.now() + 7 * 864e5; save('dismissed'); renderToday(); }
};
function renderAll() { if (!BANK.length) return; renderToday(); wkBadge(); if (page === 'recipes') setTab(rTab); }
// refresh "today" when the app comes back after midnight
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !BANK.length) return;
  const nowDay = today();
  if (nowDay !== lastToday) {
    if (key(day) === lastToday) day = new Date();
    lastToday = nowDay;
  }
  renderAll();
});

// offline support
$('appVer').textContent = APP_VERSION;
// offline support and automatic updates: check whenever the app is opened, reload once when a new version takes over
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !reloaded) { reloaded = true; location.reload(); } });
}

boot();
})();
