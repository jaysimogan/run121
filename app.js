/* RUN 12:1 — standalone app. No server, no account, no AI needed to run.
   data/program.json = the plan (coach-edited). data/athlete.json = anonymous numbers (coach-updated weekly; Garmin readiness daily once connected).
   Settings and manual logs stay only on this phone (localStorage). */
(() => {
'use strict';
const APP_VERSION = '1.7.2';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = u => /^https:\/\//.test(u || '') ? u : '';
const DAY = 864e5, WEEK = 7 * DAY;
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const DOWL = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

/* ---------- storage ---------- */
let store = {};
try { store = JSON.parse(localStorage.getItem('run121') || '{}') || {}; } catch (e) { store = {}; }
store.log = store.log || {}; store.settings = store.settings || {}; store.water = store.water || {}; store.pain = store.pain || {};
const save = () => { try { localStorage.setItem('run121', JSON.stringify(store)); } catch (e) {} };
function setSyncLink(raw) {
  try { const v = decodeURIComponent(String(raw).replace(/^.*#sync=/, '')); const [url, token] = v.split('|');
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url) || !token) return false;
    store.settings.sync = {url, token}; save(); return true; } catch (e) { return false; }
}
if (location.hash.startsWith('#sync=')) { setSyncLink(location.hash); window.history.replaceState(null, '', location.pathname); }

/* ---------- dates (device local) ---------- */
const ymd = d => d.toLocaleDateString('en-CA');
const parseDay = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const today = new Date(); today.setHours(0, 0, 0, 0);
const todayKey = ymd(today), dow = today.getDay();
const fmtShort = d => d.toLocaleDateString('en-GB', {day: 'numeric', month: 'short'});
const round5 = x => Math.round(x * 2) / 2;
const mmss = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
const doy = Math.floor((today - new Date(today.getFullYear(), 0, 0)) / DAY);

let P = null, A = null, S = null, G = null, viewWk = null, selDay = dow, wPane = 'plan', evF = 'all', lnF = 'all', feelsNext = null;
let hrDraw = null, hrObs = null;

function settings() {
  const d = P.defaults, s = store.settings;
  if (d.planReset && s.planReset !== d.planReset) { delete s.startMonday; delete s.raceDate; delete s.raceName; s.planReset = d.planReset; save(); } // plan reset 14 Dec: Week 2 restarts
  return {name: s.name || '', raceName: s.raceName || d.raceName, raceDate: s.raceDate || d.raceDate, startMonday: s.startMonday || d.startMonday,
    maxHR: +s.maxHR || d.maxHR, restHR: +s.restHR || d.restHR, easyCap: +s.easyCap || d.easyCap, recoveryCap: +s.recoveryCap || d.recoveryCap,
    goalPace: d.goalPace, dataUrl: s.dataUrl ?? 'data/athlete.json', geo: s.geo || null};
}
async function getJSON(url, cacheKey) {
  try { const r = await fetch(url, {cache: 'no-cache'}); if (!r.ok) throw 0; const j = await r.json(); try { localStorage.setItem(cacheKey, JSON.stringify(j)); } catch (e) {} return j; }
  catch (e) { try { return JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch (_) { return null; } }
}
const chip = (l, cls) => { const u = safeUrl(l[1]); return u ? `<a class="chip ${cls || ''}" href="${esc(u)}" target="_blank" rel="noopener"><i>${cls === 'gear' ? 'Gear' : 'Learn'}</i>${esc(l[0])}</a>` : `<span class="chip ${cls || ''}"><i>${cls === 'gear' ? 'Gear' : 'Tip'}</i>${esc(l[0])}</span>`; };

function howTo(text) {
  const t = String(text).toLowerCase();
  const hit = (P.exerciseLinks || []).find(x => t.includes(x[0].toLowerCase()));
  return hit && safeUrl(hit[2]) ? ` <a class="how" href="${esc(hit[2])}" target="_blank" rel="noopener" title="${esc(hit[1])}">▶ How to</a>` : '';
}
const stepLi = x => '<li>' + esc(x) + howTo(x) + '</li>';
async function getGarmin() {
  const s = store.settings.sync; if (!s || !s.url) return null;
  try { const r = await fetch(s.url + (s.url.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(s.token), {cache: 'no-store'});
    const j = await r.json(); if (j.error) throw 0; try { localStorage.setItem('run121.garmin', JSON.stringify(j)); } catch (e) {} return j; }
  catch (e) { return savedGarmin(); }
}
function savedGarmin() { if (!store.settings.sync) return null; try { return JSON.parse(localStorage.getItem('run121.garmin') || 'null'); } catch (_) { return null; } }

/* ---------- plan engine ---------- */
function weekInfo(wkOverride) {
  const start = parseDay(S.startMonday), n = P.weeks.length;
  const raw = Math.floor((today - start) / WEEK) + 1;
  const wk = Math.min(n, Math.max(1, wkOverride || raw));
  return {wk, raw, n, start, w: P.weeks[wk - 1], before: raw < 1};
}
function dist(w) {
  if (typeof w.long !== 'number') return {tue: 2.5, wed: 2.5, fri: 0, long: 10};
  const r = Math.max(0, w.km - w.long);
  const wed = round5(Math.max(3, r * 0.4)), tue = round5(Math.max(2, r * 0.33));
  return {tue, wed, fri: round5(Math.max(1.5, r - wed - tue)), long: w.long};
}
/* 26 Dec, Jay #72: the watch records the RUN only. Easy, recovery and long runs: walks stay off the recording. Speed days: jog warm-up and jog cooldown are recorded. */
const WALK5 = 'Walk 5 min first, watch not started. Press Start when you begin to run. After the last step press Stop and Save, then walk 5 min.';
function session(wk, d) {
  const w = P.weeks[wk - 1], ph = P.phases[w.phase], k = dist(w), raceWk = typeof w.long !== 'number';
  const circuit = P.strength[ph.strength] || [];
  const cad = w.cad.replace('Metronome', 'Phone metronome');
  const str = lbl => ({tag: 'Strength', title: lbl + '. 4 exercises, 20 min.', fixes: ['str'], body: ph.strength + '. The 4 that matter most. No run today. Start Strength on your watch.',
    steps: [P.warmup, ...circuit.map(c => c[0] + ': ' + c[1]), 'Pain above 2/10? Skip that exercise today.']});
  switch (d) {
    case 1: return str('Strength A');
    case 4: return str('Strength B');
    case 2: return {tag: 'Easy', title: 'Easy run ' + k.tue + ' km', fixes: ['easy', 'cad', 'heat'], body: 'Heart rate ≤ ' + S.easyCap + '. ' + ph.easyRule,
      steps: ['Water 300–500 ml on waking. Out the door 5:30 AM.', WALK5, 'Km 1 is the slowest km.', 'Cadence: ' + cad + '.', wk >= 4 ? 'Finish: 4–6 × 20 s strides, walk back between.' : 'No strides yet. Just quick, light feet.']};
    case 3: return {tag: raceWk ? 'Taper' : 'Quality', title: raceWk ? 'Taper run' : 'Intervals', fixes: ['vo2', 'vig', 'fade'], body: w.wed + '. About ' + k.wed + ' km total.',
      steps: [...(P.defaults.hardCap ? ['Until the doctor’s OK: every hard part at ' + P.defaults.hardCap + ' bpm or less. This beats any higher number in this session. Slept under 6 h? Easy run instead.'] : []), ...(/easy \d+ min/i.test(w.wed) ? [WALK5, 'Main: ' + w.wed + '.'] : ['Warm-up, watch on: 10 min slow JOG at ' + S.recoveryCap + ' or less, then A-skips.', 'Main: ' + w.wed + '.', 'Cooldown, 10 min: 5 min slow JOG, then press Stop and Save. Walk the last 5 min.']), 'Stop at once for chest pain, dizziness or palpitations.']};
    case 5: return raceWk ? {tag: 'Rest', title: 'Rest or 20 min walk', fixes: ['sleep'], body: 'Race in 2 days. Legs up. Hydrate.', steps: ['Lights out 9:15 PM.']}
      : {tag: 'Recovery', title: 'Recovery run ' + k.fri + ' km', fixes: ['easy', 'cad'], body: 'Very easy. Heart rate ≤ ' + S.recoveryCap + '. Walk whenever it climbs.', steps: [WALK5, 'Km 1 slowest.', 'Cadence: ' + cad + '.', 'Done when you feel better than when you started.']};
    case 6: {
      if (raceWk) return {tag: 'Rest', title: 'Rest. Lay out your kit.', fixes: ['sleep'], body: w.sat, steps: ['Bib, shoes, watch charged, water plan.', 'Lights out 9 PM.']};
      const mins = Math.round(k.long * 8.5);
      return {tag: 'Long', title: 'Long run ' + k.long + ' km', fixes: ['easy', 'fade', 'heat'], body: w.sat + '. About ' + mins + ' min.',
        steps: [WALK5, 'Out by 5:30 AM. First third ≤ ' + S.easyCap + '.', w.sat + '.', mins > 60 ? 'Over 60 min: carry water with electrolyte (0.5–0.7 g sodium per litre).' : 'Water before and after.', (wk === 2 || wk === 10) ? 'Sweat test: weigh before and after, note water drunk.' : 'Finish easy. Calf raises after.']};
    }
    default: return raceWk
      ? {tag: 'RACE', title: 'RACE DAY: ' + S.raceName, fixes: ['fade'], body: 'Km 1–2 at 7:00–7:10. Then goal pace ' + S.goalPace + '/km. HR ≤ 170 to km 5. Then empty the tank.', steps: ['Wake 3:30 AM. Eat what you tested.', 'Warm up 10 min walk + 4 strides.', 'Second half within 2% of the first.', 'Hebrews 12:1. Run your race.']}
      : {tag: 'Rest', title: 'Rest. Church and family.', fixes: ['sleep'], body: 'Optional easy walk or ride with family, heart rate under 130.', steps: ['Weekly review: open the Fix tab.', 'Wear the watch to bed tonight.']};
  }
}
function sessionOn(wk, d, date) {
  const o = (A?.overrides || {})[ymd(date)];
  const base = session(wk, d);
  return o ? {...base, ...o, steps: o.steps || base.steps, fixes: o.fixes || base.fixes, coach: true} : base;
}
const fixNames = ids => ids.map(id => (P.weaknesses.find(x => x.id === id) || {}).name).filter(Boolean).join(' · ');

/* Garmin default zones: 50/60/70/80/90% of max heart rate */
function hrZones() {
  const z = [.5, .6, .7, .8, .9].map(p => Math.round(S.maxHR * p));
  return z.map((lo, i) => 'Z' + (i + 1) + ' ' + lo + '–' + (i < 4 ? z[i + 1] - 1 : S.maxHR)).join(' · ');
}

/* ---------- readiness (Garmin first, manual fallback) ---------- */
function readinessToday() {
  const g = G?.today || A?.readiness;
  if (g && g.date === todayKey) return {...g, src: 'Garmin'};
  const L = store.log[todayKey];
  if (L && (L.sleep || L.bb || L.rhr)) return {...L, src: 'manual'};
  return null;
}
/* Garmin shows sleep as 5h 12m, so the app does too. smin = exact minutes from Garmin; the decimal is only a fallback. */
const hm = r => { const m = r?.smin > 0 ? r.smin : r?.sleep > 0 ? Math.round(r.sleep * 60) : 0; return m ? Math.floor(m / 60) + 'h ' + String(Math.round(m % 60)).padStart(2, '0') + 'm' : '—'; };
function history() {
  const h = (G?.history || A?.readinessHistory || []).map(r => ({...r, src: 'Garmin'}));
  const have = new Set(h.map(r => r.date));
  Object.keys(store.log).forEach(k => { if (!have.has(k)) { const l = store.log[k]; h.push({date: k, sleep: l.sleep, sscore: l.sscore, bb: l.bb, rhr: l.rhr, src: 'manual'}); } });
  return h.sort((a, b) => a.date < b.date ? 1 : -1);
}
function rhrAvg(beforeKey) {
  const v = history().filter(r => r.date < beforeKey && r.rhr > 0).slice(0, 7).map(r => r.rhr);
  return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
function flags(wi, ses) {
  const R = readinessToday() || {}, f = [];
  const avg = rhrAvg(todayKey);
  const yKey = ymd(new Date(today - DAY)), Y = history().find(r => r.date === yKey) || {}, yAvg = rhrAvg(yKey);
  const rhrUp = avg && R.rhr >= avg + 5, rhrRest = avg && yAvg && R.rhr >= avg + 7 && Y.rhr >= yAvg + 7;
  const signs = [R.bb > 0 && R.bb < 50, (R.sleep > 0 && R.sleep < 6) || (R.sscore > 0 && R.sscore < 60), !!rhrUp, !!R.sore].filter(Boolean).length;
  if ((R.bb > 0 && R.bb < 40) || rhrRest) f.push(['battery', 'REST TODAY', (R.bb > 0 && R.bb < 40 ? 'Body Battery ' + R.bb + '. ' : '') + (rhrRest ? 'Resting HR up 2 days running. ' : '') + 'Walk only. Recovery is training.']);
  else if (signs >= 2) f.push(['battery', 'EASY ONLY', signs + ' warning signs. ' + (['Quality', 'Long'].includes(ses.tag) ? 'Swap today for an easy run ≤ ' + S.easyCap + '.' : 'Keep it very easy.')]);
  if (R.sleep > 0 && R.sleep < 6) f.push(['sleep', 'SLEEP RED', 'Only ' + hm(R) + '. Nap 20 min if you can. Lights out 9:15 PM.']);
  else if (R.sleep > 0 && R.sleep < 7) f.push(['sleep', 'SLEEP', 'Only ' + hm(R) + '. Goal is 7+. Lights out 9:15–9:30 PM before run days.']);
  if (rhrUp && !rhrRest) f.push(['battery', 'RESTING HR UP', R.rhr + ' vs your 7-day ' + Math.round(avg) + '. Watch for illness or fatigue.']);
  const pk = [todayKey, ymd(new Date(today - DAY))].map(k => store.pain[k]).filter(x => x && x.level >= 2);
  if (pk.length) { const p = pk[0], nm = painArea(p.part)?.label || p.part, sc = p.score != null ? ' ' + p.score + '/10' : '';
    f.unshift(['battery', p.level >= 3 ? 'PAIN · NO RUN' : 'PAIN · EASY ONLY', esc(nm) + sc + (p.level >= 3 ? '. No running today; pain-free walking or cycling only. Open the pain check for your fix plan.' : '. Easy or walk-run only for 2 days, no intervals. Pain must settle by next morning.')]); }
  const last = Object.keys(store.log).sort().slice(-2).map(k => store.log[k].done);
  if (last.length === 2 && last.every(x => x === 'n')) f.push(['missed', 'MISSED TWICE', 'Never miss three. Next session is locked.']);
  const runHR = (A?.activities || []).filter(a => a[1] === 'Run' && a[4] && !a[10]?.q).slice(0, 3).map(a => +core(a).hr);
  if (runHR.length) { const m = runHR.reduce((s, v) => s + v, 0) / runHR.length; if (m > S.easyCap) f.push(['volume', 'TOO HARD', 'Last ' + runHR.length + ' easy runs averaged ' + Math.round(m) + ' bpm. Easy cap is ' + S.easyCap + '.']); }
  const K = P.weeks.map(w => w.km), i = wi.wk - 1;
  if (i > 0 && K[i] > Math.max(K[i - 1], K[i - 2] || 0) * 1.1) f.push(['volume', 'VOLUME', 'Plan jumps over 10% this week. Hold last week\'s km if legs are heavy.']);
  return f;
}

/* ---------- TODAY ---------- */
function renderToday(wi) {
  const ses = sessionOn(wi.wk, dow, today), race = parseDay(S.raceDate);
  $('days').textContent = Math.max(0, Math.round((race - today) / DAY)); $('cdLbl').textContent = 'days to ' + S.raceName;
  const f = flags(wi, ses), clear = !f.length;
  const vk = clear ? ([1, 4].includes(dow) ? 'steady' : 'clear') : f[0][0];
  const v = P.verses[vk] || P.verses.clear;
  $('vText').textContent = v[0]; $('vRef').textContent = v[1] + ' NLT · ' + v[2]; $('ribText').textContent = v[1] + ' · ' + v[0];
  const Q = P.discipline || []; $('qText').textContent = Q.length ? Q[doy % Q.length] : '';
  const D = P.declarations || [], dd = D.length ? D[doy % D.length] : ['', ''];
  $('dLbl').textContent = 'Faith declaration';
  $('dText').textContent = dd[0] + ' I run my ' + S.raceName + ' in 65–70 minutes on ' + fmtShort(race) + ', even splits.';
  $('dRef').textContent = dd[1] + ' NLT';
  const al = [];
  (A?.events || []).forEach(e => { const d = Math.round((parseDay(e.date) - today) / DAY); if (e.action && d >= 0 && d <= 21) al.push([e.name, (d === 0 ? 'Today' : d + ' days') + ' · ' + e.status + ' · ' + e.note, e.url]); });
  (A?.prompts || []).forEach(p => al.push([p[0], p[1], p[2]]));
  $('alerts').innerHTML = al.map(a => `<div class="al"><div><b>${esc(a[0])}</b><span>${esc(a[1])}</span></div>${safeUrl(a[2]) ? `<a href="${esc(a[2])}" target="_blank" rel="noopener">Open</a>` : ''}</div>`).join('');
  const ph = P.phases[wi.w.phase];
  $('lbl').textContent = (wi.before ? 'STARTS ' + fmtShort(wi.start) + ' · ' : '') + 'WEEK ' + wi.wk + ' OF ' + wi.n + ' · ' + ph.name.toUpperCase() + (S.name ? ' · ' + S.name.toUpperCase() : '');
  $('oTitle').textContent = ses.title; $('oBody').textContent = (ses.coach ? 'Coach change: ' : '') + ses.body;
  const k = A?.kpi || {};
  $('target').innerHTML = `This week: <b>${esc(k.runKmWeek ?? 0)} of ${wi.w.km} km</b> · run HR <b style="color:${k.avgRunHR > S.easyCap ? 'var(--red)' : '#fff'}">${esc(k.avgRunHR ?? '—')}</b> vs cap ${S.easyCap}`;
  $('oSteps').innerHTML = ses.steps.map(stepLi).join('') + '<li><b>Fixes:</b> ' + esc(fixNames(ses.fixes)) + '</li>';
  $('oLinks').innerHTML = (P.sessionLinks?.[ses.tag] || []).map(l => chip(l)).join('') + (P.gear?.[ses.tag] || []).map(l => chip(l, 'gear')).join('');
  $('revBar').style.width = Math.round(wi.wk / wi.n * 100) + '%';
  const R = readinessToday(), avg = rhrAvg(todayKey);
  $('ready').innerHTML = R
    ? `<div class="ready"><div><b class="slp">${esc(hm(R))}</b><small>sleep</small></div><div><b>${esc(R.sscore ?? '—')}</b><small>sleep score</small></div><div><b>${esc(R.bb ?? '—')}</b><small>Body Battery at wake</small></div><div><b>${esc(R.rhr ?? '—')}</b><small>rest HR${avg ? ' (7d ' + Math.round(avg) + ')' : ''}</small></div></div><p class="note" style="margin:8px 0 0">Source: ${R.src === 'Garmin' ? 'Garmin, private sync' + (G?.updated ? ' · ' + new Date(G.updated).toLocaleTimeString('en-GB', {hour: 'numeric', minute: '2-digit'}) : '') : 'your manual log'}.</p>`
    : `<p style="margin:0">No Garmin readiness for today yet.</p><p class="note" style="margin:4px 0 0">${esc(A?.readinessSource || 'Auto-sync starts once the Garmin key is connected.')}</p>`;
  $('flags').innerHTML = (clear ? [['clear', 'CLEAR', R ? 'No flags. Execute.' : 'Waiting for readiness data. Run the plan as written.']] : f)
    .map(x => `<div class="flag ${clear ? 'ok' : ''}"><b>${esc(x[1])}</b><span>${esc(x[2])}</span></div>`).join('');
  renderHeat(); renderWater(ses); renderPain(); renderRaceKit(); renderFamWalk();
}

/* ---------- PAIN CHECK (v1.5: PT-style triage) ---------- */
const PG = () => P.painGuide || {areas: [], redFlags: []};
const painArea = id => PG().areas.find(a => a.id === id || (a.old && a.old === id));
const PTYPES = ['Ache / tight', 'Sharp / stabbing', 'Burning', 'Swollen'], PWHEN = ['Before running', 'During the run', 'After the run', 'Next morning'];
let painPhoto = null, painUpMsg = '';
const painLink = () => G?.painUp || null; // comes only with the private sync
const painPics = a => (a.pics || []).map(p => `<figure class="ppic"><img src="icons/injury-${esc(p[0])}.png" alt="${esc(p[1])}: where it hurts" loading="lazy"></figure>`).join('');
const painLevel = (score, flags) => (flags && flags.length) || score >= 6 ? 3 : score >= 3 ? 2 : 1;
function painVerdict(p) {
  const fl = PG().redFlags.filter(r => (p.flags || []).includes(r[0]));
  if (fl.length) return {c: 'red', t: 'RED · STOP', b: fl.map(r => r[2]).join(' ')};
  if (p.score >= 6) return {c: 'red', t: 'RED · NO RUN TODAY', b: 'Above 5/10 means the tissue is not ready. Pain-free walking or cycling only. Re-check tomorrow morning.'};
  if (p.score >= 3) return {c: 'amber', t: 'AMBER · EASY ONLY', b: 'Run easy and short only if it stays at 5/10 or less during the run AND is back to normal by tomorrow morning. No intervals, no hills.'};
  return {c: 'green', t: 'GREEN · TRAIN AS PLANNED', b: 'Up to 2/10 is safe. Do the fix plan below and keep watching it.'};
}
function painHistory(id) { return Object.keys(store.pain).sort().slice(-14).map(k => [k, store.pain[k]]).filter(x => x[1].part === id && x[1].score != null); }
function renderPain() {
  if (painDraw || document.activeElement?.matches?.('#pain textarea')) return; // never redraw while he draws or types
  const p = store.pain[todayKey] || {}, G = PG(), a = painArea(p.part);
  const chips = (arr, key, cur) => arr.map(x => { const [v, l] = Array.isArray(x) ? x : [x, x]; return `<button type="button" data-${key}="${esc(v)}" class="${String(cur) === String(v) ? 'on' : ''}">${esc(l)}</button>`; }).join('');
  let h = `<p class="note" style="margin:0 0 8px">Where does it hurt?</p><div class="chips">${chips(G.areas.map(x => [x.id, x.label]), 'part', a?.id)}${p.part ? '<button type="button" class="ghost" data-clear="1">No pain</button>' : ''}</div>`;
  if (a) {
    h += `<div class="ppics">${painPics(a)}</div><p class="note" style="margin:6px 0 6px">How bad, 0–10? (0 none · 5 moderate · 10 worst)</p><div class="chips sc">${chips([0,1,2,3,4,5,6,7,8,9,10].map(n => [n, n]), 'score', p.score)}</div>
      <p class="note" style="margin:6px 0 6px">What does it feel like?</p><div class="chips">${chips(PTYPES, 'ptype', p.type)}</div>
      <p class="note" style="margin:6px 0 6px">When is it worst?</p><div class="chips">${chips(PWHEN, 'pwhen', p.when)}</div>
      <p class="note" style="margin:6px 0 6px">Tap any that are true (warning signs)</p><div class="chips flags">${G.redFlags.map(r => `<button type="button" data-flag="${r[0]}" class="${(p.flags || []).includes(r[0]) ? 'on' : ''}">${esc(r[1])}</button>`).join('')}</div>`;
  }
  if (a && p.score != null) {
    const v = painVerdict(p), hist = painHistory(a.id);
    const trend = hist.length > 1 ? (hist[hist.length - 1][1].score < hist[0][1].score ? 'Getting better' : hist[hist.length - 1][1].score > hist[0][1].score ? 'Getting worse' : 'Same') + ' · ' + hist.map(x => x[1].score).join(' → ') + ' over ' + hist.length + ' check-ins' : 'First check-in for this area. Check again tomorrow morning.';
    h += `<div class="pv ${v.c}"><b>${esc(v.t)}</b><p>${esc(v.b)}</p></div>
      <div class="pt"><p><b>Most likely:</b> ${esc(a.likely)}</p>
      <p><b>Running fix:</b> ${esc(a.run)}</p>
      <p style="margin-bottom:4px"><b>Fix plan · daily until pain-free, then 3×/week:</b></p>
      <ul class="list">${a.fixes.map(x => `<li><div><b>${esc(x[0])}</b> · ${esc(x[1])}${safeUrl(x[2]) ? ` <a class="how" href="${esc(x[2])}" target="_blank" rel="noopener">▶ How to</a>` : ''}</div></li>`).join('')}</ul>
      <p style="margin:8px 0 4px"><b>Watch:</b></p><div class="row" style="gap:6px;flex-wrap:wrap">${a.videos.map(x => `<a class="chip" href="${esc(safeUrl(x[1]))}" target="_blank" rel="noopener"><i>Video</i>${esc(x[0])}</a>`).join('')}${a.learn ? `<a class="chip" href="${esc(safeUrl(a.learn[1]))}" target="_blank" rel="noopener"><i>Learn</i>${esc(a.learn[0])}</a>` : ''}</div>
      <p class="note" style="margin:8px 0 0"><b>Trend:</b> ${esc(trend)}</p>
      <p class="note" style="margin:4px 0 0">${esc(G.seePT || '')}</p></div>
      <div class="photo"><p class="note" style="margin:8px 0 6px"><b style="color:#fff">Photo of the painful area</b> · ${esc(G.photoNote || '')}</p>
      <div class="picks"><label class="btn ghost" for="painCam">📷 Take or pick a photo</label><input id="painCam" type="file" accept="image/*" hidden>
      ${(a.pics || []).map(x => `<button type="button" class="ghost" data-body="${esc(x[0])}">Use the body picture${a.pics.length > 1 ? ': ' + esc(x[1]) : ''}</button>`).join('')}</div>
      ${painPhoto ? painMarkUI() : ''}
      <div class="row" style="margin-top:8px">${painLink() ? `<button type="button" id="painUp" ${painPhoto ? '' : 'disabled'}>Upload to my Drive</button>` : ''}<button type="button" id="painAsk" class="${painLink() ? 'ghost' : ''}">Ask Claude (PT read)</button></div>
      <p class="note" id="painUpMsg" role="status" style="margin:6px 0 0;color:#fff">${esc(painUpMsg)}</p>
      <p class="note" style="margin:6px 0 0">${painLink() ? 'Upload saves the photo in your private Google Drive folder, then tell Claude “pain photo added”. ' : ''}Ask Claude opens your share sheet. The photo stays on your phone until you tap one of them. This app never keeps it. If you talk, your phone's own speech service turns it into text.</p></div>`;
  }
  h += `<p class="note" style="margin:10px 0 0">${esc(G.note || '')} ${G.model ? `<a href="${esc(safeUrl(G.model[1]))}" target="_blank" rel="noopener">Why 5/10</a>` : ''}</p>`;
  $('pain').innerHTML = h;
  drawMarks();
}
/* ---------- v1.6 mark-up: tap = a point, drag = a circle or line, one note per mark, typed or spoken ---------- */
let painDraw = null, painRec = null;
const MARK_MAX = 9, SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const markNotes = () => (painPhoto?.marks || []).map((m, i) => (i + 1) + '. ' + (m.note.trim() || 'no note'));
function painMarkUI() {
  return `<p class="note" style="margin:10px 0 6px"><b style="color:#fff">Show where it hurts.</b> Tap to put a point. Drag to draw a circle.</p>
    <canvas id="painCanvas" class="pcan" role="img" aria-label="Your photo. Tap to add a numbered point."></canvas>
    ${painPhoto.marks.map((m, i) => `<div class="mk"><b>${i + 1}</b><textarea data-note="${i}" rows="2" maxlength="160" aria-label="Note for mark ${i + 1}" placeholder="What is it? Type or talk">${esc(m.note)}</textarea><button type="button" class="ghost${painRec?.i === i ? ' on' : ''}" data-mic="${i}" aria-label="Talk for mark ${i + 1}">${painRec?.i === i ? '■' : '🎤'}</button><button type="button" class="ghost" data-unmark="${i}" aria-label="Remove mark ${i + 1}">✕</button></div>`).join('')}
    <p class="note" id="painMic" role="status" style="margin:6px 0 0;color:#fff"></p>`;
}
function paintMarks(x, W, H, marks) {
  const r = Math.max(W, H) / 38;
  x.lineCap = x.lineJoin = 'round'; x.textAlign = 'center'; x.textBaseline = 'middle';
  marks.forEach((m, i) => {
    const q = m.pts.map(p => [p[0] * W, p[1] * H]);
    if (q.length > 1) [['#fff', r * .5], ['#D40000', r * .28]].forEach(([c, w]) => { x.strokeStyle = c; x.lineWidth = w; x.beginPath(); q.forEach((p, j) => j ? x.lineTo(...p) : x.moveTo(...p)); x.stroke(); });
    const cx = Math.min(W - r * 1.2, Math.max(r * 1.2, q[0][0])), cy = Math.min(H - r * 1.2, Math.max(r * 1.2, q[0][1]));
    x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fillStyle = '#D40000'; x.fill(); x.lineWidth = r * .18; x.strokeStyle = '#fff'; x.stroke();
    x.fillStyle = '#fff'; x.font = `700 ${r * 1.25}px system-ui,sans-serif`; x.fillText(String(i + 1), cx, cy + r * .06);
  });
}
function drawMarks() {
  const c = $('painCanvas'); if (!c || !painPhoto) return;
  const b = painPhoto.base; if (c.width !== b.width || c.height !== b.height) { c.width = b.width; c.height = b.height; }
  const x = c.getContext('2d'); x.drawImage(b, 0, 0);
  paintMarks(x, c.width, c.height, painDraw ? [...painPhoto.marks, painDraw] : painPhoto.marks);
}
/* One picture for Drive and for sharing: the photo, the marks, and the notes written under it. */
function markedPicture() {
  const b = painPhoto.base, ms = painPhoto.marks, p = store.pain[todayKey] || {}, a = painArea(p.part) || {}, c = document.createElement('canvas'), x = c.getContext('2d');
  if (!ms.length) return b;
  const W = b.width, fs = Math.round(Math.max(22, W / 36)), pad = fs, font = `${fs}px system-ui,sans-serif`, out = [];
  x.font = font;
  const wrap = t => { let l = ''; t.split(/\s+/).forEach(w => { while (x.measureText(w).width > W - 2 * pad) { let k = w.length; while (k > 1 && x.measureText(w.slice(0, k)).width > W - 2 * pad) k--; if (l) { out.push(l); l = ''; } out.push(w.slice(0, k)); w = w.slice(k); } const n = l ? l + ' ' + w : w; if (x.measureText(n).width > W - 2 * pad) { out.push(l); l = w; } else l = n; }); if (l) out.push(l); };
  wrap([todayKey, a.label, 'Pain ' + p.score + '/10', p.type, p.when].filter(Boolean).join(' · ')); markNotes().forEach(wrap);
  c.width = W; c.height = b.height + Math.round(out.length * fs * 1.4 + pad * 1.6);
  x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0); paintMarks(x, W, b.height, ms);
  x.font = font; x.textAlign = 'left'; x.textBaseline = 'top'; x.fillStyle = '#fff';
  out.forEach((t, i) => x.fillText(t, pad, b.height + pad * .8 + i * fs * 1.4));
  return c;
}
const pictureData = () => markedPicture().toDataURL('image/jpeg', .85).split(',')[1];
const pictureFile = () => new File([Uint8Array.from(atob(pictureData()), ch => ch.charCodeAt(0))], 'pain-' + todayKey + '.jpg', {type: 'image/jpeg'});
const micSay = t => { const e = $('painMic'); if (e) e.textContent = t; };
function stopMic() { const r = painRec; painRec = null; if (r) { try { r.rec.stop(); } catch (e) {} } }
function talk(i) {
  const box = () => $('pain').querySelector(`textarea[data-note="${i}"]`);
  const byKeyboard = () => { box()?.focus(); micSay('Tap the microphone on your keyboard, then talk. Wispr Flow works here too.'); };
  if (painRec) { const same = painRec.i === i; stopMic(); renderPain(); if (same) return; }
  if (!SR || navigator.standalone) return byKeyboard(); // iPhone home-screen apps: the keyboard microphone is the one that works
  const m = painPhoto.marks[i], before = m.note.trim(), rec = new SR();
  rec.lang = navigator.language || 'en-PH'; rec.interimResults = true; rec.continuous = false;
  rec.onresult = e => { const said = [...e.results].map(x => x[0].transcript).join(' ').trim(); m.note = (before ? before + ' ' : '') + said; m.note = m.note.slice(0, 160); const t = box(); if (t && painPhoto?.marks[i] === m) t.value = m.note; };
  rec.onerror = e => { if (painRec?.rec === rec) painRec = null; renderPain(); if (e.error === 'no-speech') micSay('I did not hear anything. Tap the microphone and try again.'); else if (e.error !== 'aborted') byKeyboard(); };
  rec.onend = () => { if (painRec?.rec === rec) { painRec = null; renderPain(); } };
  try { rec.start(); painRec = {i, rec}; renderPain(); micSay('Listening… tap ■ when done.'); } catch (e) { painRec = null; byKeyboard(); }
}
async function loadPainPicture(file) {
  const prev = painPhoto;
  try { stopMic(); painPhoto = {base: await photoCanvas(file), marks: []}; painUpMsg = ''; }
  catch (e) { painPhoto = prev; painUpMsg = 'Could not open that picture. Try another one.'; }
  renderPain();
}
/* The photo is redrawn smaller on the phone first: this also removes the hidden location data. */
async function photoCanvas(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const big = Math.max(im.naturalWidth, im.naturalHeight), k = big < 1000 ? 1280 / big : Math.min(1, 1600 / big), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
async function uploadPain() {
  const up = painLink(), p = store.pain[todayKey] || {}, a = painArea(p.part);
  if (!up || !painPhoto || !a) return;
  painUpMsg = 'Uploading…'; renderPain();
  try {
    const data = pictureData();
    const fl = PG().redFlags.filter(r => (p.flags || []).includes(r[0])).map(r => r[1]);
    const r = await fetch(up.url, {method: 'POST', body: JSON.stringify({t: up.token, date: todayKey, area: a.id, label: a.label, score: p.score, type: p.type || '', when: p.when || '', flags: fl, data})});
    const j = await r.json(); if (!j.ok) throw 0;
    painUpMsg = 'Saved in your private Drive folder. Tell Claude: “pain photo added”.';
  } catch (e) { painUpMsg = 'Upload did not work. Check your internet and tap again. Your photo is still here.'; }
  renderPain();
}
function painPrompt() {
  const p = store.pain[todayKey] || {}, a = painArea(p.part) || {}, v = painVerdict(p);
  const fl = PG().redFlags.filter(r => (p.flags || []).includes(r[0])).map(r => r[1]);
  const hist = painHistory(a.id).map(x => x[0] + ': ' + x[1].score + '/10').join(', ');
  return `Act as a sports physiotherapist for a 40+ recreational runner training for a 10K (RUN 12:1 plan, week ${weekInfo().wk}).\n` +
    `Area: ${a.label || p.part}. Pain ${p.score}/10. Feels: ${p.type || 'not said'}. Worst: ${p.when || 'not said'}.\n` +
    (painPhoto?.marks.length ? `Marks on the photo: ${markNotes().join(' ')}\n` : '') +
    `Warning signs: ${fl.length ? fl.join('; ') : 'none ticked'}. Recent scores: ${hist || 'first check'}.\n` +
    `App verdict: ${v.t}. Today's session: ${lastSes ? lastSes.title : 'see plan'}.\n` +
    `Please: 1) what this most likely is and what else to rule out, 2) what the photo shows (swelling, bruising, blister, shoe wear) if attached, 3) run / easy / rest for the next 3 days, 4) 3 exercises with sets, reps and a video link each, 5) exact signs that mean see a doctor or PT now.`;
}
function renderRaceKit() {
  const e = (A?.events || []).find(x => x.type === 'Race' && (d => d >= 0 && d <= 2)(Math.round((parseDay(x.date) - today) / DAY)));
  if (!e) { $('raceKit').innerHTML = ''; return; }
  const d = Math.round((parseDay(e.date) - today) / DAY);
  $('raceKit').innerHTML = `<h2>Race-day checklist · ${d === 0 ? 'today' : d + ' day' + (d > 1 ? 's' : '')}</h2><div class="card"><b>${esc(e.name)}</b><ul class="list ck">${(P.raceKit || []).map(x => `<li><div>${esc(x)}</div></li>`).join('')}</ul></div>`;
}
const actDate = s => { const t = new Date(s + ' ' + today.getFullYear()); if (t - today > 60 * DAY) t.setFullYear(t.getFullYear() - 1); t.setHours(0, 0, 0, 0); return t; };
function renderFamWalk() {
  const F = P.familyWalk; if (!F) { $('famWalk').innerHTML = ''; return; }
  const sundays = (A?.activities || []).filter(a => a[1] === 'Walk' && actDate(a[0]).getDay() === 0 && today - actDate(a[0]) < 28 * DAY);
  if (dow !== 0 && !sundays.length) { $('famWalk').innerHTML = ''; return; }
  $('famWalk').innerHTML = `<div class="card fam" style="margin-top:8px"><b>${dow === 0 ? 'Family walk today' : 'Family walks'}</b> · ${esc(F.goal)}<p class="note" style="margin:4px 0 0">${esc(F.note)} Last 4 Sundays: ${sundays.length} of 4 done${sundays.length ? ' · ' + sundays.reduce((s, a) => s + +a[2], 0).toFixed(1) + ' km' : ''}.</p></div>`;
}
async function renderHeat() {
  const el = $('heat');
  if (!S.geo) {
    el.innerHTML = `<div class="row" style="margin:0;justify-content:space-between"><span class="note">Heat check for your 5:30 AM runs (uses your location, stays on this phone).</span><button class="ghost" id="bGeo">Turn on</button></div>`;
    $('bGeo').onclick = () => navigator.geolocation?.getCurrentPosition(p => { store.settings.geo = {lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2)}; save(); S = settings(); renderHeat(); }, () => { el.innerHTML = '<p class="note" style="margin:0">Location not allowed. Heat check is off.</p>'; });
    return;
  }
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${S.geo.lat}&longitude=${S.geo.lon}&hourly=temperature_2m,relative_humidity_2m,apparent_temperature&timezone=auto&forecast_days=2`;
    const j = await (await fetch(u)).json();
    const now = new Date(), target = new Date(now); if (now.getHours() >= 7) target.setDate(target.getDate() + 1);
    const i = j.hourly.time.indexOf(ymd(target) + 'T06:00'); if (i < 0) throw 0;
    const t = j.hourly.temperature_2m[i], h = j.hourly.relative_humidity_2m[i], fl = j.hourly.apparent_temperature[i];
    const verdict = fl >= 32 ? 'Danger zone. Easy only, shorten, carry water.' : fl >= 28 ? 'Hot. Pace by heart rate, not watch pace. Drink before.' : 'Good running weather. Execute.';
    feelsNext = fl; renderWater();
    el.innerHTML = `<b>${now.getHours() >= 7 ? 'Tomorrow' : 'Today'} 6 AM (mid-run):</b> ${Math.round(t)}°C, humidity ${h}%, feels like ${Math.round(fl)}°C. <span class="note">${esc(verdict)}</span><p class="note" style="margin:4px 0 0">Forecast: Open-Meteo.</p>`;
  } catch (e) { el.innerHTML = '<p class="note" style="margin:0">Heat forecast unavailable offline.</p>'; }
}

/* ---------- HYDRATION ---------- */
const sesMins = s => ({Strength: 20, Quality: 45, Easy: 40, Recovery: 30, Long: 75, Taper: 35, RACE: 75})[s.tag] || 0;
let lastSes = null;
function renderWater(ses) {
  const H = P.hydration; if (!H) return; ses = ses || lastSes; lastSes = ses; if (!ses) return;
  const mins = ses.tag === 'Long' ? Math.round(dist(weekInfo().w).long * 8.5) : sesMins(ses);
  const hot = feelsNext != null && feelsNext >= H.hotFeels;
  const extra = Math.round(mins / 60 * H.perHourMl[hot ? 1 : 0] / 50) * 50;
  const gw = G?.today && G.today.date === todayKey ? G.today : null;
  const goal = H.baseMl + extra, local = store.water[todayKey] || 0, had = Math.max(local, gw?.water || 0);
  const left = Math.max(0, goal - had), cup = H.glassMl || 250, tb = ml => Math.round(ml / cup * 2) / 2;
  const now = new Date(), hm = now.getHours() * 60 + now.getMinutes();
  const next = H.slots.filter(t => { const [h, m] = t.split(':').map(Number); return h * 60 + m > hm; });
  const per = next.length ? left / next.length : left;
  $('water').className = 'card water';
  $('water').innerHTML = `<div class="big">${tb(had)} <small>of ${tb(goal)} ${esc(H.glassName || 'glass')}s · ${(had / 1000).toFixed(1)} / ${(goal / 1000).toFixed(1)} L</small></div>
    <div class="wbar"><i style="width:${Math.min(100, Math.round(had / goal * 100))}%"></i></div>
    <p class="note" style="margin:0">1 ${esc(H.glassName || 'glass')} = ${cup} ml. Base ${(H.baseMl / 1000).toFixed(1)} L + ${extra} ml for today's ${esc(ses.tag.toLowerCase())} session${mins ? ' (' + mins + ' min' + (hot ? ', hot morning' : '') + ')' : ''}.${gw?.water != null ? ' Synced from your Garmin water log.' : ''}${gw?.sweat ? ' Garmin sweat loss today: ' + gw.sweat + ' ml.' : ''}</p>
    <div class="row" style="margin-top:10px"><button type="button" data-w="${cup}">+1 ${esc(H.glassName || 'glass')}</button><button type="button" data-w="${Math.round(cup / 2)}">+½</button><button type="button" class="ghost" data-w="-${Math.round(cup / 2)}">Undo ½</button></div>
    <ul>${left ? `<li><b>Next: ${next.length ? next[0] : 'now'}</b> · about ${tb(per) || '½'} ${esc(H.glassName || 'glass')}${next.length > 1 ? ', then at ' + next.slice(1).join(', ') : ''}.</li>` : '<li><b>Goal reached.</b> Sip to thirst for the rest of the day.</li>'}
      <li>${esc(H.slotPlan || '')}</li>
      ${mins ? `<li>Before: ${esc(H.preRun)}</li>${mins >= 60 ? '<li>During: carry 400–600 ml with electrolyte.</li>' : ''}<li>After: ${esc(H.after)}</li>` : ''}</ul>
    <p class="note" style="margin:8px 0 0">${esc(H.garmin || 'Log each ' + (H.glassName || 'glass') + ' on your watch (Hydration glance).')} ${safeUrl(H.garminUrl) ? `<a href="${esc(H.garminUrl)}" target="_blank" rel="noopener">Garmin hydration guide</a>.` : ''} It syncs here through your private Garmin link. ${esc(H.note)} ${(H.src || []).filter(x => safeUrl(x[1])).map(x => `<a href="${esc(x[1])}" target="_blank" rel="noopener">${esc(x[0])}</a>`).join(' · ')}</p>`;
}

/* ---------- WEEK ---------- */
function actsOn(date) { const lbl = date.getDate() + ' ' + date.toLocaleDateString('en-GB', {month: 'short'}); return (A?.activities || []).filter(a => a[0] === lbl); }
function renderWeek() {
  const wi = weekInfo(viewWk), cur = weekInfo(), ph = P.phases[wi.w.phase];
  $('wkHead').textContent = 'Week ' + wi.wk + ' · ' + wi.w.km + ' km · ' + ph.name + (wi.wk === cur.wk ? ' · now' : '');
  $('wPrev').disabled = wi.wk <= 1; $('wNext').disabled = wi.wk >= wi.n;
  const order = [1, 2, 3, 4, 5, 6, 0];
  const monday = new Date(wi.start.getTime() + (wi.wk - 1) * WEEK);
  const dateOf = d => new Date(monday.getTime() + ((d + 6) % 7) * DAY);
  $('week').innerHTML = order.map(d => { const dt = dateOf(d), isT = +dt === +today;
    return `<button class="day ${isT ? 'today' : ''} ${d === selDay ? 'sel' : ''} ${dt < today && actsOn(dt).length ? 'past' : ''}" role="tab" aria-selected="${d === selDay}" data-d="${d}"><b>${DOW[d]}</b><span>${esc(({Strength:'Gym',Recovery:'Recov',Quality:'Speed'})[sessionOn(wi.wk, d, dt).tag] || sessionOn(wi.wk, d, dt).tag)}</span></button>`; }).join('');
  const dt = dateOf(selDay), s = sessionOn(wi.wk, selDay, dt), acts = actsOn(dt);
  const when = +dt === +today ? 'Today · ' + fmtShort(dt) : dt < today ? 'Past · ' + fmtShort(dt) : 'Look ahead · ' + fmtShort(dt);
  const R = history().find(r => r.date === ymd(dt));
  const gear = P.gear?.[s.tag] || [];
  $('dayDetail').innerHTML = `<div class="when">${esc(when)}</div><h3>${esc(DOWL[selDay] + ': ' + s.title)}</h3><p>${s.coach ? '<b style="color:var(--red)">Coach change:</b> ' : ''}${esc(s.body)}</p>
    ${dt <= today ? `<div class="act">${acts.length ? acts.map(a => { const c = core(a), cap = a[10]?.q ? S.hardCap || 155 : S.easyCap; return `<b>${esc(a[1])}${c.cut ? ' part' : ''} ${Number(c.km).toFixed(2)} km</b> · ${esc(c.pace)}${c.hr ? ' · HR <b style="color:' + (c.hr > cap ? 'var(--red)' : '#fff') + '">' + esc(c.hr) + '</b>' : ''}${c.cut ? `<br><small>Whole recording ${Number(a[2]).toFixed(2)} km, with warm-up and cooldown</small>` : ''}`; }).join('<br>') : 'No watch activity recorded' + (dt < today ? '.' : ' yet.')}${R ? `<br>Readiness: sleep ${esc(hm(R))} · BB at wake ${esc(R.bb ?? '—')} · RHR ${esc(R.rhr ?? '—')}` : ''}</div>` : ''}
    <h4>How</h4><ul>${s.steps.map(stepLi).join('')}</ul>
    <h4>Fixes</h4><p class="note" style="margin:0">${esc(fixNames(s.fixes))}</p>
    <h4>Learn and gear</h4><div class="links">${(P.sessionLinks?.[s.tag] || []).map(l => chip(l)).join('')}${gear.map(l => chip(l, 'gear')).join('')}</div>
    ${gear.length ? `<p class="note">${esc(P.gearNote || '')}</p>` : ''}`;
  $('easyRule').innerHTML = `<b>${esc(ph.name)}:</b> ${esc(ph.easyRule)}<p class="note" style="margin:6px 0 0">Easy cap ${S.easyCap} · recovery cap ${S.recoveryCap} · max ${S.maxHR}. Garmin zones: ${hrZones()}. Progress shows as faster pace at the same heart rate, never as a higher cap.</p>`;
  $('strHead').textContent = 'Strength · 4 exercises · ' + ph.strength + ' · Mon + Thu';
  $('strList').innerHTML = (P.strength[ph.strength] || []).map(c => `<li><div>${esc(c[0])}${howTo(c[0])}</div><span>${esc(c[1])}</span></li>`).join('');
  $('drillList').innerHTML = (P.drills || []).map(d => `<li><div>${esc(d[0])}${howTo(d[0])}</div><span>${esc(d[1])}</span></li>`).join('');
  document.querySelectorAll('#wSeg button').forEach(b => b.setAttribute('aria-selected', b.dataset.w === wPane));
  ['plan', 'str', 'all'].forEach(k => { $('w-' + k).hidden = k !== wPane; });
  $('plan').innerHTML = P.weeks.map((w, i) => `<tr class="${i + 1 === wi.wk ? 'cur' : ''}" data-wk="${i + 1}"><td>${w.wk}</td><td>${fmtShort(new Date(wi.start.getTime() + i * WEEK))}</td><td class="n">${w.km}</td><td class="n">${esc(w.long)}</td><td>${esc(w.wed)}</td></tr>`).join('');
}

/* ---------- FIX ---------- */
function renderFix() {
  $('medCard').innerHTML = G?.med && safeUrl(G.med) ? `<a class="ln" href="${esc(G.med)}" target="_blank" rel="noopener"><span>Private · only on your phone</span><b>Your health summary</b><p>Check-up results and the doctor's limits that set your safe heart-rate ceiling. Opens your own Google Drive.</p></a>` : '';
  const rank = {Red: 0, Amber: 1, Green: 2, Fixed: 3};
  const order = P.weaknesses.slice().sort((a, b) => (rank[(A?.weakness || {})[a.id]?.status] ?? 4) - (rank[(A?.weakness || {})[b.id]?.status] ?? 4));
  $('fixes').innerHTML = order.map((w, i) => {
    const a = (A?.weakness || {})[w.id] || {}, st = a.status || '—';
    const ck = parseDay(w.check), d = Math.round((ck - today) / DAY);
    return `<div class="fix ${esc(st)}"><div class="h"><b>${i + 1}. ${esc(w.name)}</b><span class="pill ${esc(st)}">${esc(st)}</span></div>
      <dl><dt>Now</dt><dd>${esc(a.latest || '—')}</dd><dt>Goal</dt><dd>${esc(w.goal)}</dd><dt>Fix</dt><dd>${esc(w.fix)}</dd><dt>Check</dt><dd>${fmtShort(ck)}${d >= 0 ? ' · ' + d + ' days' : ' · due'}</dd></dl>
      <div class="lk">${(w.links || []).filter(l => safeUrl(l[1])).map(l => `<a href="${esc(l[1])}" target="_blank" rel="noopener"><i>${esc(l[2] || 'Read')}</i>${esc(l[0])}</a>`).join('')}</div></div>`;
  }).join('');
}

/* ---------- DATA ---------- */
function renderData() {
  const wi = weekInfo();
  if (!A) { $('dataNote').textContent = 'No coach data loaded.'; return; }
  const k = A.kpi || {};
  $('kKm').textContent = k.runKmWeek ?? '—'; $('kKmL').textContent = 'run km this wk (plan ' + wi.w.km + ')';
  $('k5k').textContent = k.best5k ?? '—';
  $('kHR').textContent = k.avgRunHR ?? '—'; $('kHR').style.color = k.avgRunHR > S.easyCap ? 'var(--red)' : ''; $('kHRL').textContent = 'avg run HR (cap ' + S.easyCap + ')';
  const sh = A.shoes;
  $('shoes').innerHTML = sh && sh.km != null ? `<div class="card" style="margin-top:18px"><b>${esc(sh.name)}</b> · ${Math.round(sh.km)} km of ${sh.limit || 600}<div class="wbar"><i style="width:${Math.min(100, Math.round(sh.km / (sh.limit || 600) * 100))}%;background:${sh.km > (sh.limit || 600) * .9 ? 'var(--red)' : 'var(--gold)'}"></i></div><p class="note" style="margin:0">${sh.km > (sh.limit || 600) ? 'Replace now: worn shoes raise injury risk.' : 'Counted by Strava gear. Plan new shoes at ' + (sh.limit || 600) + ' km.'}</p></div>` : `<div class="card" style="margin-top:18px"><b>Shoe mileage</b><p class="note" style="margin:4px 0 0">Tell your coach your running-shoe model. It goes into Strava gear and the km count shows here.</p></div>`;
  $('acts').innerHTML = (A.activities || []).map((a, i) => { const c = core(a), cap = a[10]?.q ? S.hardCap || 155 : S.easyCap; return `<tr data-i="${i}"><td>${esc(a[0])}</td><td>${esc(a[1])}</td><td class="n">${Number(a[2]).toFixed(2)}</td><td class="n">${esc(c.pace)}</td><td class="n" style="${c.hr > cap ? 'color:var(--red)' : ''}">${esc(c.hr)}</td><td class="go">›</td></tr>`; }).join('');
  const g = G?.today, upd2 = G?.updated ? new Date(G.updated) : null;
  $('liveDot').className = 'dot ' + (g && g.date === todayKey ? 'on' : store.settings.sync ? 'wait' : '');
  $('liveTxt').textContent = g && g.date === todayKey ? 'Live · Garmin readiness synced ' + upd2.toLocaleTimeString('en-GB', {hour: 'numeric', minute: '2-digit'}) : store.settings.sync ? 'Garmin link saved · waiting for first sync' : 'Runs: updated by your coach · Garmin readiness: not connected yet';
  const upd = A.updated ? new Date(A.updated) : null;
  $('dataNote').textContent = (A.source || 'Coach data') + (upd ? ' · updated ' + upd.toLocaleString('en-GB', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}) : '') + '.';
  if (G?.acts?.length && upd2) $('dataNote').textContent = 'Live from Garmin, private sync · ' + upd2.toLocaleString('en-GB', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}) + '. km = everything recorded. Pace and HR = the run part only, without warm-up and cooldown (last 3 runs). Blank HR = recorded without the watch.';
  const F = A.fiveK || [];
  if (F.length) { const mx = Math.max(...F.map(f => f[1])); $('fiveK').innerHTML = F.map(f => `<div class="hbar" data-run="${esc(runKey(f[0]))}"><span>${esc(f[0])}</span><div class="tr"><i style="width:${Math.round(f[1] / mx * 100)}%"></i></div><span>${mmss(f[1])}</span></div>`).join('') + '<div class="note">Shorter bar = faster.</div>'; }
  const SP = A.splits?.laps || [];
  if (SP.length) { $('splitT').textContent = 'Pace per km, ' + (A.splits.d || 'last run'); const mx = Math.max(...SP.map(s => s[1])); $('splits').innerHTML = SP.map(s => `<div class="hbar"><span>km ${s[0]}</span><div class="tr"><i class="${s[2] > S.easyCap ? 'hot' : ''}" style="width:${Math.round(s[1] / mx * 100)}%"></i></div><span>${mmss(s[1])}</span></div>`).join('') + '<div class="note">Red = heart rate over your easy cap.</div>'; }
  const R = A.runsHR || [], cols = ['#555', '#9a9a9a', '#D40000'].slice(-R.length);
  $('hrLeg').innerHTML = R.map((r, i) => `<button type="button" data-run="${esc(runKey(r.d.split(' ·')[0]))}"><i style="background:${cols[i]}"></i>${esc(r.d)} ›</button>`).join('') + '<span><i style="background:var(--red);height:1px"></i>Easy cap</span>';
  const hs = $('hrSvg');
  hrDraw = () => {
    const W = hs.clientWidth, H = hs.clientHeight; if (!W || !H || !R.length) return;
    const n = Math.max(...R.map(r => r.hr.length)), Lm = 34, Rm = 10, T = 10, B = 24;
    const all = R.flatMap(r => r.hr).concat(S.easyCap), lo = Math.floor((Math.min(...all) - 8) / 10) * 10, hi = Math.ceil((Math.max(...all) + 4) / 10) * 10;
    const x = i => Lm + i * (W - Lm - Rm) / Math.max(1, n - 1), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
    let s = '';
    for (let v = lo + 10; v < hi; v += 20) s += `<line x1="${Lm}" x2="${W - Rm}" y1="${y(v)}" y2="${y(v)}" stroke="#1d1d1d"/><text x="${Lm - 6}" y="${y(v) + 4}" fill="#5f5f5f" font-size="11" text-anchor="end">${v}</text>`;
    for (let i = 0; i < n; i++) s += `<text x="${x(i)}" y="${H - 6}" fill="#5f5f5f" font-size="11" text-anchor="middle">km ${i + 1}</text>`;
    s += `<line x1="${Lm}" x2="${W - Rm}" y1="${y(S.easyCap)}" y2="${y(S.easyCap)}" stroke="#D40000" stroke-dasharray="4 4"/>`;
    R.forEach((r, j) => { const c = cols[j]; s += `<polyline fill="none" stroke="${c}" stroke-width="${j === R.length - 1 ? 3 : 2}" points="${r.hr.map((v, i) => x(i) + ',' + y(v)).join(' ')}"/>` + r.hr.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="${c}"/>`).join(''); });
    hs.innerHTML = s;
  };
  if (!hrObs && window.ResizeObserver) { hrObs = new ResizeObserver(() => hrDraw && hrDraw()); hrObs.observe(hs); }
  hrDraw();
  renderVo2();
  const h = history().slice(0, 14);
  $('hist').innerHTML = h.length ? h.map(r => `<tr><td>${fmtShort(parseDay(r.date))}${r.src === 'manual' ? ' ✎' : ''}</td><td class="n">${esc(hm(r))}</td><td class="n">${esc(r.sscore ?? '—')}</td><td class="n">${esc(r.bb ?? '—')}</td><td class="n">${esc(r.bbh ?? '—')}</td><td class="n">${esc(r.rhr ?? '—')}</td><td class="n vo${r.vo2 > 0 ? '' : ' kept'}">${esc(vo2On(r) || '—')}</td></tr>`).join('') : '<tr><td colspan="7" class="note">Fills automatically once Garmin is connected.</td></tr>';
}

/* VO2 max comes only through the private sync. Garmin gives a new number only on days with a run it can use. */
const vo2List = () => (G?.vo2s?.length ? G.vo2s : (G?.history || []).filter(r => r.vo2 > 0).map(r => [r.date, r.vo2])).slice().sort((a, b) => a[0] < b[0] ? -1 : 1);
/* Every day has a VO2 max: the new number if Garmin gave one that day, else the last one before it (shown grey), the same way Garmin keeps it. */
const vo2On = r => { if (r.vo2 > 0) return r.vo2; const p = vo2List().filter(x => x[0] <= r.date); return p.length ? p[p.length - 1][1] : null; };
/* Every run and walk since 19 Nov with the whole number Garmin keeps on that activity. */
let vo2Open = false;
function vo2Acts() {
  const L = G?.vo2a || []; if (!L.length) return '';
  const got = L.filter(a => a[4] > 0).length, show = vo2Open ? L : L.slice(0, 6);
  return `<h3 class="vo2t">Every run and walk <small>${got} of ${L.length} have a VO₂ max</small></h3><table class="rt"><thead><tr><th>Date</th><th>Type</th><th class="n">km</th><th class="n">Avg HR</th><th class="n">VO₂</th></tr></thead><tbody>${show.map(a => `<tr><td>${fmtShort(parseDay(a[0]))}</td><td>${esc(a[1])}</td><td class="n">${(+a[2]).toFixed(2)}</td><td class="n">${esc(a[3] || '—')}</td><td class="n vo">${esc(a[4] || '—')}</td></tr>`).join('')}</tbody></table>${L.length > 6 ? `<button type="button" class="ghost sm2" id="vo2More">${vo2Open ? 'Show fewer' : 'Show all ' + L.length}</button>` : ''}<p class="note" style="margin:6px 0 0">Garmin keeps a whole number on each activity (38) and one exact number per day (38.9).${got < L.length ? ' — means Garmin gave no number for that one.' : ''}</p>`;
}
function renderVo2() {
  const L = vo2List(), goals = [37, 38.5];
  if (!L.length) { $('vo2').innerHTML = '<p class="note" style="margin:0">Your VO₂ max shows here once the private Garmin sync is on.</p>'; return; }
  const last = L[L.length - 1], first = L[0], dif = last[1] - first[1], W = 340, H = 150, Lm = 34, Rm = 40, T = 14, B = 26;
  const v = L.map(p => p[1]).concat(goals), lo = Math.floor(Math.min(...v) - .5), hi = Math.ceil(Math.max(...v) + .5), t0 = +parseDay(first[0]), t1 = Math.max(t0 + DAY, +parseDay(last[0]));
  const x = d => Lm + (parseDay(d) - t0) / (t1 - t0) * (W - Lm - Rm), y = n => T + (hi - n) / (hi - lo) * (H - T - B);
  const txt = (a, c, t, e, f) => `<text x="${a}" y="${c}" fill="${f || '#8b8b8b'}" font-size="11" text-anchor="${e}">${t}</text>`;
  $('vo2').innerHTML = `<div class="vo2h"><div><b>${last[1]}</b><small>${fmtShort(parseDay(last[0]))} · Garmin shows it rounded: ${Math.round(last[1])}</small></div><span>${dif >= 0 ? '▲ +' : '▼ '}${dif.toFixed(1)}<small>since ${fmtShort(parseDay(first[0]))}</small></span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="VO2 max from ${first[1]} on ${fmtShort(parseDay(first[0]))} to ${last[1]} on ${fmtShort(parseDay(last[0]))}">
    ${goals.map(g => `<line x1="${Lm}" x2="${W - Rm}" y1="${y(g)}" y2="${y(g)}" stroke="#5f5f5f" stroke-dasharray="4 4"/>${txt(Lm - 6, y(g) + 4, g, 'end')}`).join('')}
    <polyline fill="none" stroke="#F9C80E" stroke-width="2" stroke-linejoin="round" points="${L.map(p => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' ')}"/>
    ${L.map(p => `<circle cx="${x(p[0]).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="4" fill="#F9C80E" stroke="#0b0b0b" stroke-width="2"><title>${fmtShort(parseDay(p[0]))}: ${p[1]}</title></circle>`).join('')}
    ${txt(x(last[0]) + 8, y(last[1]) + 4, last[1], 'start', '#fff')}${txt(x(first[0]), y(first[1]) - 10, first[1], 'start', '#fff')}
    ${txt(Lm, H - 6, fmtShort(parseDay(first[0])), 'start')}${txt(W - Rm, H - 6, fmtShort(parseDay(last[0])), 'end')}</svg>
    <p class="note" style="margin:6px 0 0">Dashed lines are your goals: 37 by 24 Jan and 38.5 by 7 Mar.${last[1] >= 38.5 ? ' Both reached early.' : last[1] >= 37 ? ' The first one is reached.' : ''} It is an estimate from your watch, so look at the trend, not one day.</p>${vo2Acts()}`;
  const more = $('vo2More'); if (more) more.addEventListener('click', () => { vo2Open = !vo2Open; renderVo2(); });
}
/* v1.6: the Fix tab, heart-rate chart and splits use the private Garmin feed when it is there, so they can never sit on old numbers. */
function liveNumbers() {
  if (!A) return;
  const w = A.weakness = {...(A.weakness || {})}, asOf = A.updated ? ' · as of ' + fmtShort(new Date(A.updated)) : '', live = new Set();
  const set = (id, latest, status) => { w[id] = {...w[id], latest, status}; live.add(id); };
  const rk = Object.keys(G?.runs || {}).sort().slice(-3), runs = rk.map(k => G.runs[k]), lap = r => (r.laps || []).filter(l => l[1] > 0);
  const H = (G?.history || []).filter(r => r.date > ymd(new Date(today - 7 * DAY)) && r.date <= todayKey), mean = f => { const v = H.map(f).filter(n => n > 0); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const V = vo2List(); if (V.length) { const l = V[V.length - 1]; set('vo2', l[1] + ' on ' + fmtShort(parseDay(l[0])), l[1] >= 38.5 ? 'Green' : l[1] >= 37 ? 'Amber' : 'Red'); }
  const sl = mean(r => r.smin > 0 ? r.smin : r.sleep * 60), bb = mean(r => r.bb);
  if (sl) set('sleep', hm({smin: Math.round(sl)}) + (bb ? ' · Body Battery at wake ' + Math.round(bb) : '') + ' (7-day average)', sl >= 420 && bb >= 70 ? 'Green' : sl >= 390 ? 'Amber' : 'Red');
  if (H.length >= 5) { const m = H.reduce((a, r) => a + (r.vig || 0), 0), d = H.filter(r => r.vig > 0).length; set('vig', m + ' min on ' + d + ' day' + (d === 1 ? '' : 's') + ' (last 7 days)', m >= 75 && d >= 2 ? 'Green' : m >= 40 ? 'Amber' : 'Red'); }
  if (runs.length === 3) {
    const E = runs.filter(r => !r.q), eh = E.map(r => (r.main || r).hr), hr = E.length ? Math.round(eh.reduce((a, v) => a + v, 0) / E.length) : 0, c = runs.filter(r => r.cad > 0), cad = c.length ? Math.round(c.reduce((a, r) => a + r.cad, 0) / c.length) : 0;
    if (hr) set('easy', hr + ' bpm, last ' + E.length + ' easy run' + (E.length === 1 ? '' : 's') + ' (' + eh.join(', ') + ')', hr <= S.easyCap ? 'Green' : hr <= S.easyCap + 5 ? 'Amber' : 'Red');
    if (cad) set('cad', cad + ' spm, last 3 runs', cad >= 158 ? 'Green' : cad >= 152 ? 'Amber' : 'Red');
    const ok = runs.filter(r => lap(r).length > 1);
    if (ok.length) { A.runsHR = ok.map(r => ({d: r.d, hr: lap(r).map(l => l[1])})); const n = ok[ok.length - 1]; A.splits = {d: n.d, laps: lap(n).map((l, i) => [i + 1, l[0], l[1]])}; }
  }
  Object.keys(w).forEach(id => { if (!live.has(id) && w[id].latest) w[id] = {...w[id], latest: w[id].latest + asOf}; });
}
/* v1.7.2: a workout's warm-up and cooldown are not part of the run's pace and heart rate. */
function core(a) { const m = a[10]?.m; return m ? {km: m.km, pace: m.pace + ' /km', hr: m.hr, cut: true} : {km: a[2], pace: a[3], hr: a[4], cut: false}; }
const runKey = d => Object.keys(A?.runs || {}).find(k => A.runs[k].d === d) || '';
function openSheet(html) { $('sheetBody').innerHTML = html; const d = $('sheet'); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
function showRun(k) {
  const r = (A?.runs || {})[k]; if (!r) return;
  const L = r.laps || [], mx = Math.max(0, ...L.map(l => l[0])), m = r.main || r, cap = r.q ? S.hardCap || 155 : S.easyCap;
  openSheet(`<div class="when">${esc(r.d)} · ${esc(r.when)}${r.feels !== '' && r.feels != null ? ' · feels like ' + Math.round(r.feels) + '°C' : ''}</div><h3>Run${r.main ? ' part' : ''} ${m.km.toFixed(2)} km in ${mmss(m.time)}</h3>${r.main ? `<p class="note" style="margin:0 0 8px">Whole recording: ${r.km.toFixed(2)} km in ${mmss(r.time)}, HR ${esc(r.hr)}. Warm-up and cooldown are not counted below.</p>` : ''}
    <div class="sg"><div><b>${esc(m.pace)}</b><small>avg /km</small></div><div><b style="color:${m.hr > cap ? 'var(--red)' : '#fff'}">${m.hr}</b><small>avg HR (max ${m.max})</small></div><div><b style="color:${r.cad && r.cad < 155 ? 'var(--red)' : '#fff'}">${esc(r.cad || '—')}</b><small>cadence</small></div><div><b>${esc(r.re || '—')}</b><small>effort</small></div></div>
    ${L.length ? `<div class="lap"><span class="h">km</span><span class="h">pace</span><span class="h"></span><span class="h">HR</span><span class="h">spm</span></div>
    ${L.map((l, i) => `<div class="lap"><span>km ${i + 1}</span><div class="tr"><i class="${l[1] > S.easyCap ? 'hot' : ''}" style="width:${Math.round(l[0] / mx * 100)}%"></i></div><span>${mmss(l[0])}</span><span style="color:${l[1] > S.easyCap ? 'var(--red)' : '#fff'}">${l[1]}</span><span>${l[2]}</span></div>`).join('')}
    <p class="note">Red bar = HR over your easy cap ${S.easyCap}. Fade km 1 → slowest: ${mmss(mx - L[0][0])} (goal under 0:20).</p>` : '<p class="note">No per-km laps for this run yet.</p>'}
    <div class="read"><b>Coach read:</b> ${esc(r.read)}</div>`);
}
function showAct(i) {
  const a = (A?.activities || [])[i]; if (!a) return;
  if (a[9] && A.runs?.[a[9]]) return showRun(a[9]);
  openSheet(`<div class="when">${esc(a[0])} · ${esc(a[1])}${a[7] ? ' · feels like ' + Math.round(a[7]) + '°C' : ''}</div><h3>${esc(a[1])} ${Number(a[2]).toFixed(2)} km</h3>
    <div class="sg"><div><b>${esc(String(a[3]).split(' ')[0])}</b><small>${a[1] === 'Ride' ? 'km/h' : 'avg /km'}</small></div><div><b>${a[6] ? mmss(a[6]) : '—'}</b><small>moving time</small></div><div><b>${esc(a[5] || '—')}</b><small>${a[1] === 'Ride' ? 'cadence' : 'steps/min'}</small></div><div><b>${esc(a[8] || '—')}</b><small>effort</small></div></div>
    <div class="read"><b>Coach read:</b> ${a[1] === 'Walk' ? 'Walking counts as easy aerobic time and active recovery. Keep it brisk: about 115+ steps/min.' : 'Cross-training builds your engine with no pounding. Keep rides easy on run weeks.'}</div>`);
}

/* ---------- RACES ---------- */
function renderRaces() {
  const ev = (A?.events || []).filter(e => e.qual !== false && (evF === 'all' || e.mode === evF)).sort((a, b) => a.date < b.date ? -1 : 1);
  document.querySelectorAll('#evFilt button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === evF));
  $('events').innerHTML = ev.length ? ev.map(e => {
    const d = parseDay(e.date), dd = Math.round((d - today) / DAY), u = safeUrl(e.url);
    return `<div class="ev ${dd < 0 ? 'past' : ''} ${e.action && dd >= 0 ? 'act' : ''}"><div class="dt"><b>${d.getDate()}</b><span>${d.toLocaleDateString('en-GB', {month: 'short'})} ${String(d.getFullYear()).slice(2)}</span></div>
      <div><div class="nm">${esc(e.name)}</div><div class="st">${e.mode ? `<span class="mode ${esc(e.mode)}">${esc(e.mode)}</span>` : ''}${esc(e.type)} · ${esc(e.status)}${dd >= 0 ? ' · ' + dd + ' days' : ''}</div><p>${esc(e.note)}</p>${e.why ? `<div class="q"><b>QUALIFIED</b>${esc(e.why)}</div>` : ''}${u ? `<a class="chip go" href="${esc(u)}" target="_blank" rel="noopener"><i>Site</i>Open official page</a>` : ''}</div></div>`;
  }).join('') : '<p class="note">No races loaded yet.</p>';
}

/* ---------- WORD ---------- */
function renderWord() {
  $('audio').innerHTML = (P.audio || []).filter(a => safeUrl(a[2])).map((a, i) => `<a class="au ${a[1] === 'Apple Podcasts' ? 'pri' : ''}" href="${esc(a[2])}" target="_blank" rel="noopener"><span class="src">${esc(a[1] === 'Apple Podcasts' ? 'Podcasts' : a[1])}</span><div><b>${esc(a[0])}</b><small>${esc(a[3])}</small></div></a>`).join('');
}

/* ---------- MORE ---------- */
function renderMore() {
  $('gloss').innerHTML = (P.glossary || []).map(g => `<details class="gl"><summary>${esc(g.q)}</summary><ul>${(g.a || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>${g.eg ? `<p class="eg"><b>Think of it like</b> ${esc(g.eg)}</p>` : ''}</details>`).join('');
  document.querySelectorAll('#lnFilt button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === lnF));
  $('learn').innerHTML = (A?.learn || []).filter(l => safeUrl(l[1]) && (lnF === 'all' || l[3] === lnF)).map(l => `<a class="ln" href="${esc(l[1])}" target="_blank" rel="noopener"><span>${esc(l[3])} <em>· ${esc(l[2])}</em></span><b>${esc(l[0])}</b><p>${esc(l[4])}</p></a>`).join('') || '<p class="note">Your coach adds articles every Sunday.</p>';
  $('setup').innerHTML = (A?.setup || []).map(s => `<li><div>${esc(s[0])}<em>${esc(s[2] === 'Claude' ? 'Done by your coach' : s[2])}</em></div><span class="st ${s[1] === 'Done' ? 'done' : 'jay'}">${esc(s[1])}</span></li>`).join('');
  $('sName').value = S.name; $('sRace').value = S.raceName; $('sRaceDate').value = S.raceDate; $('sStart').value = S.startMonday;
  $('sMax').value = S.maxHR; $('sRest').value = S.restHR; $('sCap').value = S.easyCap; $('sRec').value = S.recoveryCap; $('sUrl').value = S.dataUrl;
  const hrr = S.maxHR - S.restHR;
  $('capHint').textContent = 'Guide: easy cap ≈ 60–70% of heart-rate reserve = ' + Math.round(S.restHR + hrr * .6) + '–' + Math.round(S.restHR + hrr * .7) + ' bpm.';
  $('syncStat').textContent = store.settings.sync ? (G ? 'Connected · last data ' + (G.today?.date || 'none yet') : 'Link saved · waiting for first data') : 'Not connected';
  $('syncCopy').hidden = !store.settings.sync;
  $('ver').textContent = 'Version ' + APP_VERSION + ' · plan ' + (P.version || '');
  $('credit').textContent = P.credit || '';
}

/* ---------- events ---------- */
function bind() {
  const L = store.log[todayKey];
  if (L) { $('sleep').value = L.sleep ?? ''; $('bb').value = L.bb ?? ''; $('rhr').value = L.rhr ?? ''; $('sscore').value = L.sscore ?? ''; $('sore').value = L.sore ? '1' : ''; $('done').value = L.done || ''; }
  const num = id => { const v = parseFloat($(id).value); return isNaN(v) ? null : v; };
  $('ci').addEventListener('submit', e => { e.preventDefault(); store.log[todayKey] = {sleep: num('sleep'), bb: num('bb'), rhr: num('rhr'), sscore: num('sscore'), sore: !!$('sore').value, done: $('done').value}; save(); $('saved').textContent = 'Logged.'; renderAll(); });
  $('clr').addEventListener('click', () => { delete store.log[todayKey]; save(); $('ci').reset(); $('saved').textContent = 'Cleared.'; renderAll(); });
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.t)));
  $('week').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (!b) return; selDay = +b.dataset.d; renderWeek(); });
  $('wPrev').addEventListener('click', () => { viewWk = Math.max(1, weekInfo(viewWk).wk - 1); selDay = 1; renderWeek(); });
  $('wNext').addEventListener('click', () => { viewWk = Math.min(P.weeks.length, weekInfo(viewWk).wk + 1); selDay = 1; renderWeek(); });
  $('plan').addEventListener('click', e => { const r = e.target.closest('[data-wk]'); if (!r) return; viewWk = +r.dataset.wk; selDay = 1; wPane = 'plan'; renderWeek(); window.scrollTo({top: 0, behavior: 'smooth'}); });
  $('pain').addEventListener('click', async e => { const b = e.target.closest('button'); if (!b) return;
    if (document.activeElement?.matches?.('#pain textarea')) document.activeElement.blur();
    if (b.dataset.mic != null) { talk(+b.dataset.mic); return; }
    if (b.dataset.unmark != null) { stopMic(); painPhoto.marks.splice(+b.dataset.unmark, 1); painUpMsg = ''; renderPain(); return; }
    if (b.dataset.body) { try { const r = await fetch('icons/injury-' + b.dataset.body + '.png'); if (!r.ok) throw 0; loadPainPicture(await r.blob()); } catch (err) { toast('Could not open the body picture.'); } return; }
    stopMic();
    if (b.id === 'painUp') { uploadPain(); return; }
    if (b.id === 'painAsk') {
      const text = painPrompt();
      try {
        const pic = painPhoto ? pictureFile() : null;
        if (pic && navigator.canShare && navigator.canShare({files: [pic]})) { await navigator.share({title: 'Pain check', text, files: [pic]}); return; }
        if (navigator.share) { await navigator.share({title: 'Pain check', text}); return; }
      } catch (err) { if (err && err.name === 'AbortError') return; }
      try { await navigator.clipboard.writeText(text); toast('Copied. Paste it in Claude and attach the photo.'); } catch (err) { toast('Could not open sharing on this device.'); }
      return;
    }
    const p = store.pain[todayKey] || {};
    if (b.dataset.clear) { delete store.pain[todayKey]; painPhoto = null; painUpMsg = ''; }
    else {
      if (b.dataset.part) { if (p.part !== b.dataset.part) { delete p.score; delete p.flags; } p.part = b.dataset.part; }
      if (b.dataset.score != null) p.score = +b.dataset.score;
      if (b.dataset.ptype) p.type = b.dataset.ptype;
      if (b.dataset.pwhen) p.when = b.dataset.pwhen;
      if (b.dataset.flag) { const fl = new Set(p.flags || []); fl.has(b.dataset.flag) ? fl.delete(b.dataset.flag) : fl.add(b.dataset.flag); p.flags = [...fl]; }
      p.level = p.score != null ? painLevel(p.score, p.flags) : 0;
      store.pain[todayKey] = p;
    }
    Object.keys(store.pain).filter(k => k < ymd(new Date(today - 60 * DAY))).forEach(k => delete store.pain[k]); save(); renderToday(weekInfo()); });
  $('pain').addEventListener('change', e => { if (e.target.id === 'painCam' && e.target.files[0]) loadPainPicture(e.target.files[0]); });
  $('pain').addEventListener('input', e => { const i = e.target.dataset?.note; if (i != null && painPhoto?.marks[i]) painPhoto.marks[i].note = e.target.value; });
  const at = e => { const r = $('painCanvas').getBoundingClientRect(), f = v => Math.min(1, Math.max(0, v)); return [f((e.clientX - r.left) / r.width), f((e.clientY - r.top) / r.height), e.clientX, e.clientY]; };
  $('pain').addEventListener('pointerdown', e => { if (e.target.id !== 'painCanvas' || painDraw || e.button > 0) return; e.preventDefault();
    if (document.activeElement?.matches?.('#pain textarea')) document.activeElement.blur();
    if (painPhoto.marks.length >= MARK_MAX) { micSay('9 marks is the limit. Remove one first.'); return; }
    const q = at(e); painDraw = {pts: [q.slice(0, 2)], note: '', sx: q[2], sy: q[3], id: e.pointerId}; try { e.target.setPointerCapture(e.pointerId); } catch (err) {} drawMarks(); });
  $('pain').addEventListener('pointermove', e => { if (!painDraw || e.pointerId !== painDraw.id) return; const q = at(e); if (painDraw.pts.length === 1 && Math.hypot(q[2] - painDraw.sx, q[3] - painDraw.sy) < 12) return; painDraw.pts.push(q.slice(0, 2)); drawMarks(); });
  const endDraw = keep => e => { if (!painDraw || e.pointerId !== painDraw.id) return; const m = painDraw; painDraw = null; if (keep) { painPhoto.marks.push({pts: m.pts, note: ''}); painUpMsg = ''; } renderPain(); };
  $('pain').addEventListener('pointerup', endDraw(true)); $('pain').addEventListener('pointercancel', endDraw(false));
  $('wSeg').addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (!b) return; wPane = b.dataset.w; renderWeek(); });
  $('wordRib').addEventListener('click', () => showTab('word'));
  $('water').addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (!b) return; store.water[todayKey] = Math.max(0, (store.water[todayKey] || 0) + +b.dataset.w);
    Object.keys(store.water).filter(k => k < ymd(new Date(today - 30 * DAY))).forEach(k => delete store.water[k]); save(); renderWater(); });
  $('acts').addEventListener('click', e => { const r = e.target.closest('[data-i]'); if (r) showAct(+r.dataset.i); });
  $('hrLeg').addEventListener('click', e => { const b = e.target.closest('[data-run]'); if (b) showRun(b.dataset.run); });
  $('fiveK').addEventListener('click', e => { const b = e.target.closest('[data-run]'); if (b) showRun(b.dataset.run); });
  $('k5kB').addEventListener('click', () => { const F = A?.fiveK || []; if (F.length) { const b = F.reduce((x, y) => y[1] < x[1] ? y : x); showRun(runKey(b[0])); } });
  $('bRefresh').addEventListener('click', async () => { $('liveTxt').textContent = 'Refreshing…'; await boot(false); renderData(); });
  $('evFilt').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; evF = b.dataset.f; renderRaces(); });
  $('lnFilt').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; lnF = b.dataset.f; renderMore(); });
  $('sheet').addEventListener('click', e => { if (e.target === $('sheet')) $('sheet').close(); });
  $('setForm').addEventListener('submit', e => { e.preventDefault();
    store.settings = {...store.settings, name: $('sName').value.trim(), raceName: $('sRace').value.trim(), raceDate: $('sRaceDate').value, startMonday: $('sStart').value, maxHR: +$('sMax').value, restHR: +$('sRest').value, easyCap: +$('sCap').value, recoveryCap: +$('sRec').value, dataUrl: $('sUrl').value.trim()};
    save(); $('sSaved').textContent = 'Saved.'; boot(false); });
  $('sReset').addEventListener('click', () => { const geo = store.settings.geo; store.settings = geo ? {geo} : {}; save(); $('sSaved').textContent = 'Coach defaults restored.'; boot(false); });
  $('bExport').addEventListener('click', async () => {
    const blob = new Blob([JSON.stringify({app: 'run121', v: APP_VERSION, exported: new Date().toISOString(), data: store}, null, 1)], {type: 'application/json'});
    const name = 'run121-backup-' + todayKey + '.json';
    try { const file = new File([blob], name, {type: 'application/json'}); if (navigator.canShare && navigator.canShare({files: [file]})) { await navigator.share({files: [file], title: 'RUN 12:1 backup'}); $('bMsg').textContent = 'Shared. Save it to Drive › RUN 12:1 › Backups.'; return; } } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); $('bMsg').textContent = 'Saved.';
  });
  $('bImport').addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; const r = new FileReader();
    r.onload = () => { try { const j = JSON.parse(r.result); if (j.app !== 'run121' || !j.data) throw 0; store = j.data; store.log = store.log || {}; store.settings = store.settings || {}; save(); $('bMsg').textContent = 'Restored.'; boot(false); } catch (_) { $('bMsg').textContent = 'Not a RUN 12:1 backup.'; } };
    r.readAsText(f); });
  $('bSync').addEventListener('click', async () => { if (setSyncLink($('sSync').value.trim())) { $('sSync').value = ''; $('syncStat').textContent = 'Saved. Syncing…'; await boot(false); } else { $('syncStat').textContent = 'That is not a RUN 12:1 sync link.'; } });
  /* The link is read from this phone's own storage only. It is never in the public code. */
  $('bCopySync').addEventListener('click', async () => { const s = store.settings.sync; if (!s) return;
    const link = location.origin + location.pathname + '#sync=' + encodeURIComponent(s.url + '|' + s.token);
    try { await navigator.clipboard.writeText(link); $('syncStat').textContent = 'Copied. Open it once on your other device. Keep it private: it opens your health numbers.'; }
    catch (e) { $('sSync').value = link; $('sSync').focus(); $('sSync').select(); $('syncStat').textContent = 'Press and hold the box above, then Copy. Keep this link private.'; } });
  $('bUpdate').addEventListener('click', async () => { $('uMsg').textContent = 'Checking…'; try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch (e) {} await boot(false); $('uMsg').textContent = 'Up to date · plan ' + (P.version || '') + '.'; });
}
function showTab(t) {
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 't-' + t; });
  document.querySelectorAll('.tabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.t === t));
  if (t === 'data') renderData();
  try { sessionStorage.setItem('run121.tab', t); } catch (e) {}
  window.scrollTo(0, 0);
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; setTimeout(() => { t.hidden = true; }, 3500); }
function renderAll() { const wi = weekInfo(); renderToday(wi); renderWord(); renderWeek(); renderFix(); renderRaces(); renderMore(); if (!$('t-data').hidden) renderData(); }
/* Private Garmin runs (Decision 13): newer than the public file → shown on this phone only. */
/* Weekly km and run HR come from the runs themselves, so they reset every Monday and are never left over from an old week. */
function weekKpi() {
  if (!A) return;
  const mon = new Date(today - ((dow + 6) % 7) * DAY); mon.setHours(0, 0, 0, 0);
  const wk = (A.activities || []).filter(a => a[1] === 'Run' && actDate(a[0]) >= mon && actDate(a[0]) <= today), hr = wk.filter(a => +a[4]);
  const km = hr.reduce((s, a) => s + +core(a).km, 0);
  A.kpi = {...(A.kpi || {}), runKmWeek: +wk.reduce((s, a) => s + +a[2], 0).toFixed(2), avgRunHR: km ? Math.round(hr.reduce((s, a) => s + core(a).hr * core(a).km, 0) / km) : null};
}
function mergeGarminRuns() {
  if (!A || !G?.acts?.length) return;
  (A.activities || []).forEach(a => { if (a[4] === '' || a[4] == null) { const g = G.acts.find(x => x[0] === a[0] && x[1] === a[1] && Math.abs(x[2] - a[2]) < 0.3); if (g && g[4]) a[4] = g[4]; } });
  const have = new Set((A.activities || []).map(a => a[0] + '|' + a[1]));
  const add = G.acts.filter(a => !have.has(a[0] + '|' + a[1]));
  if (!add.length) return;
  A.activities = add.concat(A.activities || []).sort((x, y) => actDate(y[0]) - actDate(x[0])).slice(0, 9);
  const R = Object.assign({}, A.runs || {}); Object.keys(G.runs || {}).forEach(k => { if (!R[k]) R[k] = G.runs[k]; }); A.runs = R;
}
async function boot(first) {
  P = await getJSON('data/program.json', 'run121.program');
  if (!P) { $('oTitle').textContent = 'Open once online to load your plan.'; return; }
  S = settings();
  A = S.dataUrl ? await getJSON(S.dataUrl, 'run121.athlete') : null;
  /* First open: show the last numbers at once, then swap in the fresh ones when Garmin answers (about 9 seconds). */
  const plain = JSON.stringify(A), saved = first ? savedGarmin() : null;
  G = saved || await getGarmin();
  mergeGarminRuns(); weekKpi(); liveNumbers();
  renderAll();
  if (first) { bind(); let t = 'today'; try { t = sessionStorage.getItem('run121.tab') || 'today'; } catch (e) {} if (!document.getElementById('t-' + t)) t = 'today'; showTab(t); }
  if (saved) {
    let typed = false; const mark = () => { typed = true; }; document.addEventListener('input', mark);
    getGarmin().then(g => {
      document.removeEventListener('input', mark);
      if (!g || g.updated === saved.updated) return;
      G = g; A = JSON.parse(plain); mergeGarminRuns(); weekKpi(); liveNumbers();
      if (typed || painPhoto) { renderWeek(); renderFix(); if (!$('t-data').hidden) renderData(); } /* never wipe what is being typed or drawn */
      else renderAll();
    });
  }
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  let reloaded = false; const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloaded || !hadController) return; reloaded = true; try { sessionStorage.setItem('run121.updated', '1'); } catch (e) {} location.reload(); });
}
boot(true).then(() => { try { if (sessionStorage.getItem('run121.updated')) { sessionStorage.removeItem('run121.updated'); toast('Updated to version ' + APP_VERSION + '.'); } } catch (e) {} });
})();
