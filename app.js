/* RUN 12:1 — standalone app. No server, no account, no AI needed to run.
   Data: data/program.json (the plan) + data/athlete.json (coach-updated numbers, anonymous).
   Personal check-ins and settings live only in this phone's localStorage. */
(() => {
'use strict';
const APP_VERSION = '1.0.1';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DAY = 864e5, WEEK = 7 * DAY;
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

/* ---------- storage ---------- */
let store = {};
try { store = JSON.parse(localStorage.getItem('run121') || '{}') || {}; } catch (e) { store = {}; }
store.log = store.log || {}; store.setup = store.setup || {}; store.settings = store.settings || {};
const save = () => { try { localStorage.setItem('run121', JSON.stringify(store)); } catch (e) {} };

/* ---------- dates (device local time) ---------- */
const ymd = d => d.toLocaleDateString('en-CA');
const parseDay = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const today = new Date(); today.setHours(0, 0, 0, 0);
const todayKey = ymd(today);
const dow = today.getDay();
const fmtShort = d => d.toLocaleDateString('en-GB', {day: 'numeric', month: 'short'});
const round5 = x => Math.round(x * 2) / 2;
const mmss = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');

let P = null, A = null, S = null; // program, athlete, settings
let hrDraw = null, hrObs = null;

function settings() {
  const d = P.defaults, s = store.settings;
  return {
    name: s.name || '', raceName: s.raceName || d.raceName, raceDate: s.raceDate || d.raceDate,
    startMonday: s.startMonday || d.startMonday, maxHR: +s.maxHR || d.maxHR, restHR: +s.restHR || d.restHR,
    easyCap: +s.easyCap || d.easyCap, recoveryCap: +s.recoveryCap || d.recoveryCap, goalPace: d.goalPace,
    dataUrl: s.dataUrl ?? 'data/athlete.json'
  };
}

/* ---------- load data (network first, cached fallback) ---------- */
async function getJSON(url, cacheKey) {
  try {
    const r = await fetch(url, {cache: 'no-cache'});
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    try { localStorage.setItem(cacheKey, JSON.stringify(j)); } catch (e) {}
    return j;
  } catch (e) {
    try { return JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch (_) { return null; }
  }
}

/* ---------- plan engine ---------- */
function weekInfo() {
  const start = parseDay(S.startMonday);
  const raw = Math.floor((today - start) / WEEK) + 1;
  const n = P.weeks.length;
  const wk = Math.min(n, Math.max(1, raw));
  return {wk, raw, n, start, w: P.weeks[wk - 1], before: raw < 1, after: today > parseDay(S.raceDate)};
}
function dist(w) {
  const isRace = typeof w.long !== 'number';
  if (isRace) return {tue: 2.5, wed: 2.5, fri: 0, long: 10};
  const r = Math.max(0, w.km - w.long);
  const wed = round5(Math.max(3, r * 0.4)), tue = round5(Math.max(2, r * 0.33));
  const fri = round5(Math.max(1.5, r - wed - tue));
  return {tue, wed, fri, long: w.long};
}
function session(wk, d) {
  const w = P.weeks[wk - 1], ph = P.phases[w.phase], k = dist(w), raceWk = typeof w.long !== 'number';
  const circuit = P.strength[ph.strength] || [];
  const str = (lbl) => ({
    tag: 'Strength', title: lbl + '. 30–40 min.', fixes: ['str'],
    body: ph.strength + '. No run today. Log it on the watch as Strength.',
    steps: [P.warmup, ...circuit.map(c => c[0] + ': ' + c[1]), 'Calves first. Never skip them.']
  });
  switch (d) {
    case 1: return str('Strength A');
    case 4: return str('Strength B');
    case 2: return {
      tag: 'Easy', title: 'Easy run ' + k.tue + ' km', fixes: ['easy', 'cad', 'heat'],
      body: 'Heart rate ≤ ' + S.easyCap + '. ' + ph.easyRule,
      steps: ['Water 300–500 ml on waking. Out the door 5:00–6:00 AM.', '5–10 min brisk walk first. Km 1 is the slowest km.', 'Cadence: ' + w.cad + '.', wk >= 4 ? 'Finish: 4–6 × 20 s strides, walk back between.' : 'No strides yet. Just quick, light feet.']
    };
    case 3: return {
      tag: 'Quality', title: raceWk ? 'Taper run' : 'Intervals', fixes: ['vo2', 'vig', 'fade'],
      body: w.wed + '. About ' + k.wed + ' km total.',
      steps: ['Warm-up: 10 min easy + A-skips.', 'Main: ' + w.wed + '.', 'Cool-down: 10 min easy jog or walk.', 'Stop at once for chest pain, dizziness or palpitations.']
    };
    case 5: return raceWk
      ? {tag: 'Rest', title: 'Rest or 20 min walk', fixes: ['sleep'], body: 'Race in 2 days. Legs up. Hydrate.', steps: ['Lights out 9:15 PM.']}
      : {tag: 'Recovery', title: 'Recovery run ' + k.fri + ' km', fixes: ['easy', 'cad'],
         body: 'Very easy. Heart rate ≤ ' + S.recoveryCap + '. Walk whenever it climbs.',
         steps: ['Km 1 slowest.', 'Cadence: ' + w.cad + '.', 'Done when you feel better than when you started.']};
    case 6: {
      if (raceWk) return {tag: 'Rest', title: 'Rest. Lay out your kit.', fixes: ['sleep'], body: w.sat, steps: ['Bib, shoes, watch charged, gels or water plan.', 'Lights out 9 PM.']};
      const long = k.long, mins = Math.round(long * 8.5);
      return {
        tag: 'Long', title: 'Long run ' + long + ' km', fixes: ['easy', 'fade', 'heat'],
        body: w.sat + '. About ' + mins + ' min.',
        steps: ['Out by 5:00 AM. First third ≤ ' + S.easyCap + '.', w.sat + '.', mins > 60 ? 'Over 60 min: carry water with a pinch of salt or electrolyte (0.5–0.7 g sodium per litre).' : 'Water before and after.', (wk === 2 || wk === 10) ? 'Sweat test: weigh before and after, note water drunk.' : 'Finish easy. Stretch calves after.']
      };
    }
    default: return raceWk
      ? {tag: 'RACE', title: 'RACE DAY: ' + S.raceName, fixes: ['fade'], body: 'Km 1–2 at 7:00–7:10. Then goal pace ' + S.goalPace + '/km. HR ≤ 170 to km 5. Then empty the tank.', steps: ['Wake 3:30 AM. Eat what you tested.', 'Warm up 10 min walk + 4 strides.', 'Second half within 2% of the first.', 'Hebrews 12:1. Run your race.']}
      : {tag: 'Rest', title: 'Rest. Church and family.', fixes: ['sleep'], body: 'Optional easy walk or ride with family, heart rate under 130.', steps: ['Weekly review: open the Fix tab.', 'Wear the watch to bed tonight.']};
  }
}

/* ---------- readiness + flags ---------- */
function rhrAvg(excludeKey) {
  const v = Object.keys(store.log).filter(k => k !== excludeKey && k < excludeKey).sort().slice(-7).map(k => store.log[k].rhr).filter(x => x > 0);
  return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
function flags(wi, ses) {
  const L = store.log[todayKey] || {}, f = [];
  const avg = rhrAvg(todayKey);
  const yKey = ymd(new Date(today - DAY)), Y = store.log[yKey] || {}, yAvg = rhrAvg(yKey);
  const rhrUp = avg && L.rhr >= avg + 5, rhrRest = avg && yAvg && L.rhr >= avg + 7 && Y.rhr >= yAvg + 7;
  const signs = [L.bb > 0 && L.bb < 50, (L.sleep > 0 && L.sleep < 6) || (L.sscore > 0 && L.sscore < 60), !!rhrUp, !!L.sore];
  const nSigns = signs.filter(Boolean).length;
  if ((L.bb > 0 && L.bb < 40) || rhrRest) f.push(['battery', 'REST TODAY', (L.bb > 0 && L.bb < 40 ? 'Body Battery ' + L.bb + '. ' : '') + (rhrRest ? 'Resting HR up 2 days running. ' : '') + 'Walk only. Recovery is training.']);
  else if (nSigns >= 2) f.push(['battery', 'EASY ONLY', nSigns + ' warning signs. ' + (['Quality', 'Long'].includes(ses.tag) ? 'Swap today for an easy run ≤ ' + S.easyCap + '.' : 'Keep it very easy.')]);
  if (L.sleep > 0 && L.sleep < 6) f.push(['sleep', 'SLEEP RED', 'Only ' + L.sleep + ' h. Nap 20 min if you can. Lights out 9:15 PM.']);
  else if (L.sleep > 0 && L.sleep < 7) f.push(['sleep', 'SLEEP', 'Only ' + L.sleep + ' h. Goal is 7+. Lights out 9:15–9:30 PM before run days.']);
  if (L.bed) { const [h, m] = L.bed.split(':').map(Number); if (h > 21 && !(h === 22 && m === 0) || h < 4) f.push(['sleep', 'LATE NIGHT', 'Lights out at ' + L.bed + '. Phone down by 9 PM.']); }
  if (rhrUp && !rhrRest) f.push(['battery', 'RESTING HR UP', L.rhr + ' vs your 7-day ' + Math.round(avg) + '. Watch for illness or fatigue.']);
  const last = Object.keys(store.log).sort().slice(-2).map(k => store.log[k].done);
  if (last.length === 2 && last.every(x => x === 'n')) f.push(['missed', 'MISSED TWICE', 'Never miss three. Next session is locked.']);
  if (L.avghr > 0 && ['Easy', 'Recovery'].includes(ses.tag) && L.avghr > (ses.tag === 'Recovery' ? S.recoveryCap : S.easyCap)) f.push(['volume', 'TOO HARD TODAY', 'Average ' + L.avghr + ' on an easy day. Walk more next time.']);
  const runHR = (A?.activities || []).filter(a => a[1] === 'Run' && a[4]).slice(0, 3).map(a => +a[4]);
  if (runHR.length) { const m = runHR.reduce((s, v) => s + v, 0) / runHR.length; if (m > S.easyCap) f.push(['volume', 'TOO HARD', 'Last ' + runHR.length + ' runs averaged ' + Math.round(m) + ' bpm. Easy cap is ' + S.easyCap + '.']); }
  const K = P.weeks.map(w => w.km), i = wi.wk - 1;
  if (i > 0 && K[i] > Math.max(K[i - 1], K[i - 2] || 0) * 1.1) f.push(['volume', 'VOLUME', 'Plan jumps over 10% this week. Hold last week\'s km if legs are heavy.']);
  return f;
}

/* ---------- render: today ---------- */
function renderToday(wi) {
  const ses = session(wi.wk, dow);
  const race = parseDay(S.raceDate);
  const dleft = Math.max(0, Math.round((race - today) / DAY));
  $('days').textContent = dleft; $('cdLbl').textContent = 'days to ' + S.raceName;
  $('revBar').style.width = Math.round(wi.wk / wi.n * 100) + '%';
  const ph = P.phases[wi.w.phase];
  $('lbl').textContent = (wi.before ? 'STARTS ' + fmtShort(wi.start) + ' · ' : '') + (wi.after ? 'RACE DONE · ' : '') + 'WEEK ' + wi.wk + ' OF ' + wi.n + ' · ' + ph.name.toUpperCase() + (S.name ? ' · ' + S.name.toUpperCase() : '');
  $('oTitle').textContent = ses.title;
  $('oBody').textContent = ses.body;
  $('oSteps').innerHTML = ses.steps.map(s => '<li>' + esc(s) + '</li>').join('') +
    '<li><b>Fixes:</b> ' + esc(ses.fixes.map(id => (P.weaknesses.find(x => x.id === id) || {}).name).filter(Boolean).join(' · ')) + '</li>';
  const f = flags(wi, ses), L = store.log[todayKey] || {};
  const clear = !f.length;
  const shown = clear ? [['clear', 'CLEAR', L.sleep ? 'No flags. Execute.' : 'Log your morning check to run the readiness scan.']] : f;
  $('flags').innerHTML = shown.map(x => `<div class="flag ${clear ? 'ok' : ''}"><b>${esc(x[1])}</b><span>${esc(x[2])}</span></div>`).join('');
  const vk = clear ? ([1, 4].includes(dow) ? 'steady' : 'clear') : f[0][0];
  const v = P.verses[vk] || P.verses.clear;
  $('vText').textContent = v[0]; $('vRef').textContent = v[1] + ' NLT'; $('vWhy').textContent = v[2];
}

/* ---------- render: week ---------- */
function renderWeek(wi) {
  const ph = P.phases[wi.w.phase];
  $('wkHead').textContent = 'Week ' + wi.wk + ' · ' + wi.w.km + ' km · ' + ph.name;
  const order = [1, 2, 3, 4, 5, 6, 0];
  $('week').innerHTML = order.map(d => `<div class="day ${d === dow ? 'today' : ''}"><b>${DOW[d]}</b><span>${esc(session(wi.wk, d).tag)}</span></div>`).join('');
  $('dayList').innerHTML = order.map(d => {
    const s = session(wi.wk, d);
    const fx = s.fixes.map(id => (P.weaknesses.find(x => x.id === id) || {}).name).filter(Boolean).join(' · ');
    return `<div class="dcard ${d === dow ? 'today' : ''}"><div class="h">${esc(DOW[d] + ' · ' + s.title)}<span>${esc(s.tag)}</span></div><p>${esc(s.body)}</p><div class="fx">Fixes: ${esc(fx)}</div></div>`;
  }).join('');
  $('easyRule').innerHTML = `<b>${esc(ph.name)}:</b> ${esc(ph.easyRule)}<p class="note" style="margin:6px 0 0">Easy cap ${S.easyCap} · recovery cap ${S.recoveryCap} · max ${S.maxHR}. Progress shows as faster pace at the same heart rate, never as a higher cap.</p>`;
  $('strHead').textContent = 'Strength circuit · ' + ph.strength + ' · Mon + Thu';
  $('strList').innerHTML = (P.strength[ph.strength] || []).map(c => `<li>${esc(c[0])}<span>${esc(c[1])}</span></li>`).join('');
  $('warmup').textContent = 'Warm-up before every run: ' + P.warmup;
  const start = parseDay(S.startMonday);
  $('plan').innerHTML = P.weeks.map((w, i) => `<tr class="${i + 1 === wi.wk ? 'cur' : ''}"><td>${w.wk}</td><td>${fmtShort(new Date(start.getTime() + i * WEEK))}</td><td class="n">${w.km}</td><td class="n">${esc(w.long)}</td><td>${esc(w.wed)}</td></tr>`).join('');
}

/* ---------- render: weakness fixes (coach numbers + your own logs) ---------- */
function localMetrics() {
  const keys = Object.keys(store.log).sort().filter(k => parseDay(k) > new Date(today - 7 * DAY));
  const logs = keys.map(k => ({k, ...store.log[k]}));
  const out = {};
  const sl = logs.map(l => l.sleep).filter(x => x > 0);
  if (sl.length >= 3) out.sleep = (sl.reduce((a, b) => a + b, 0) / sl.length).toFixed(1) + ' h (your 7-day log)';
  const easy = logs.filter(l => [2, 5].includes(parseDay(l.k).getDay()) && l.avghr > 0).map(l => l.avghr);
  if (easy.length) out.easy = Math.round(easy.reduce((a, b) => a + b, 0) / easy.length) + ' bpm (your log)';
  const mon = new Date(today); mon.setDate(mon.getDate() - ((dow + 6) % 7));
  const strDone = Object.keys(store.log).filter(k => parseDay(k) >= mon && [1, 4].includes(parseDay(k).getDay()) && store.log[k].done === 'y').length;
  if (strDone) out.str = strDone + ' this week (your log)';
  return out;
}
function renderFix() {
  const lm = localMetrics();
  $('fixes').innerHTML = P.weaknesses.map(w => {
    const a = (A?.weakness || {})[w.id] || {}; const st = a.status || '—';
    const latest = lm[w.id] || a.latest || '—';
    const ck = parseDay(w.check), dd = Math.round((ck - today) / DAY);
    return `<div class="fix ${esc(st)}"><div class="h"><b>${esc(w.name)}</b><span class="pill ${esc(st)}">${esc(st)}</span></div>
      <dl><dt>Now</dt><dd>${esc(latest)}</dd><dt>Goal</dt><dd>${esc(w.goal)}</dd><dt>Fix</dt><dd>${esc(w.fix)}</dd><dt>Check</dt><dd>${fmtShort(ck)}${dd >= 0 ? ' · ' + dd + ' days' : ' · due'}</dd></dl></div>`;
  }).join('');
}

/* ---------- render: data ---------- */
function renderData() {
  if (!A) { $('dataNote').textContent = 'No coach data loaded. The app runs on your check-ins only.'; return; }
  const k = A.kpi || {};
  const wk = weekInfo();
  $('kKm').textContent = k.runKmWeek ?? '—'; $('kKmL').textContent = 'run km this wk (plan ' + wk.w.km + ')';
  $('k5k').textContent = k.best5k ?? '—';
  $('kHR').textContent = k.avgRunHR ?? '—'; $('kHR').style.color = k.avgRunHR > S.easyCap ? 'var(--red)' : '';
  $('kHRL').textContent = 'avg run HR (cap ' + S.easyCap + ')';
  $('acts').innerHTML = (A.activities || []).map(a => `<tr><td>${esc(a[0])}</td><td>${esc(a[1])}</td><td class="n">${Number(a[2]).toFixed(2)}</td><td class="n">${esc(a[3])}</td><td class="n" style="${a[4] > S.easyCap ? 'color:var(--red)' : ''}">${esc(a[4])}</td></tr>`).join('');
  const upd = A.updated ? new Date(A.updated) : null;
  $('dataNote').textContent = (A.source || 'Coach data') + (upd ? ' · updated ' + upd.toLocaleString('en-GB', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}) : '') + '. Refreshed every Sunday night.';
  const F = A.fiveK || [];
  if (F.length) { const mx = Math.max(...F.map(f => f[1])); $('fiveK').innerHTML = F.map(f => `<div class="hbar"><span>${esc(f[0])}</span><div class="tr"><i style="width:${Math.round(f[1] / mx * 100)}%"></i></div><span>${mmss(f[1])}</span></div>`).join('') + '<div class="note">Shorter bar = faster.</div>'; }
  const SP = A.splits?.laps || [];
  if (SP.length) { $('splitT').textContent = 'Pace per km, ' + (A.splits.d || 'last run'); const mx = Math.max(...SP.map(s => s[1])); $('splits').innerHTML = SP.map(s => `<div class="hbar"><span>km ${s[0]}</span><div class="tr"><i class="${s[2] > S.easyCap ? 'hot' : ''}" style="width:${Math.round(s[1] / mx * 100)}%"></i></div><span>${mmss(s[1])}</span></div>`).join('') + '<div class="note">Red = heart rate over your easy cap.</div>'; }
  const R = A.runsHR || [], cols = ['#555', '#9a9a9a', '#D40000'].slice(-R.length);
  $('hrLeg').innerHTML = R.map((r, i) => `<span><i style="background:${cols[i]}"></i>${esc(r.d)}</span>`).join('') + '<span><i style="background:var(--red);height:1px"></i>Easy cap</span>';
  const hs = $('hrSvg');
  const draw = () => {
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
  hrDraw = draw;
  if (!hrObs && window.ResizeObserver) { hrObs = new ResizeObserver(() => hrDraw && hrDraw()); hrObs.observe(hs); }
  draw();
}
function renderHist() {
  const done = {y: 'Done', n: 'Missed', r: 'Rest', '': '—'};
  const ks = Object.keys(store.log).sort().reverse().slice(0, 14);
  $('hist').innerHTML = ks.length ? ks.map(k => { const l = store.log[k]; return `<tr><td>${fmtShort(parseDay(k))}</td><td class="n">${esc(l.sleep || '—')}</td><td class="n">${esc(l.bb || '—')}</td><td class="n">${esc(l.rhr || '—')}</td><td>${esc(done[l.done || ''])}</td></tr>`; }).join('') : '<tr><td colspan="5" class="note">No check-ins yet.</td></tr>';
}

/* ---------- render: races ---------- */
function renderRaces() {
  const ev = (A?.events || []).slice().sort((a, b) => a.date < b.date ? -1 : 1);
  $('events').innerHTML = ev.length ? ev.map(e => {
    const d = parseDay(e.date), dd = Math.round((d - today) / DAY);
    return `<div class="ev ${dd < 0 ? 'past' : ''}"><div class="dt"><b>${d.getDate()}</b><span>${d.toLocaleDateString('en-GB', {month: 'short'})} ${String(d.getFullYear()).slice(2)}</span></div>
      <div><div class="nm">${esc(e.name)}</div><div class="st">${esc(e.type)} · ${esc(e.status)}${dd >= 0 ? ' · ' + dd + ' days' : ''}</div><p>${esc(e.note)}</p></div></div>`;
  }).join('') : '<p class="note">No races loaded yet.</p>';
}

/* ---------- settings ---------- */
const SET = [
  ['Max HR and zones set on the watch', 'Garmin Connect › Device › User Settings › Heart Rate Zones. Strava › Settings › My Performance.'],
  ['Watch alert: heart rate over your easy cap', 'Run › Settings › Alerts › Heart Rate › High. The watch buzzes when you go too hard.'],
  ['Auto Lap 1 km and Auto Pause on', 'Run › Settings › Laps and Auto Pause.'],
  ['Metronome or cadence app ready', 'Check Run › Settings › Metronome on the watch. If missing, use a phone metronome app at 158.'],
  ['Wear the watch to bed every night', 'Sleep Score and Body Battery need overnight data.'],
  ['Strava phone app: stop recording runs', 'The watch sends every run. Phone recordings make duplicates.'],
  ['Strava privacy: hide home start/end', 'Strava › Settings › Privacy Controls › Map Visibility.'],
  ['Add running shoes in Strava', 'Retire them at 600–800 km.'],
  ['App on Home Screen', 'Safari › Share › Add to Home Screen.']
];
function renderSettings() {
  $('sName').value = S.name; $('sRace').value = S.raceName; $('sRaceDate').value = S.raceDate; $('sStart').value = S.startMonday;
  $('sMax').value = S.maxHR; $('sRest').value = S.restHR; $('sCap').value = S.easyCap; $('sRec').value = S.recoveryCap; $('sUrl').value = S.dataUrl;
  const hrr = S.maxHR - S.restHR;
  $('capHint').textContent = 'Coach guide: easy cap ≈ 60–70% of heart-rate reserve = ' + Math.round(S.restHR + hrr * .6) + '–' + Math.round(S.restHR + hrr * .7) + ' bpm (Zone 2 tops at ' + Math.round(S.maxHR * .7) + ').';
  $('setup').innerHTML = SET.map((s, i) => `<label class="chk" for="s${i}"><input type="checkbox" id="s${i}" ${store.setup[i] ? 'checked' : ''}><span>${esc(s[0])}<em>${esc(s[1])}</em></span></label>`).join('');
  $('ver').textContent = 'Version ' + APP_VERSION + ' · plan ' + (P.version || '');
  $('credit').textContent = P.credit || '';
}

/* ---------- events ---------- */
function bind() {
  const L = store.log[todayKey];
  if (L) { $('sleep').value = L.sleep ?? ''; $('bb').value = L.bb ?? ''; $('rhr').value = L.rhr ?? ''; $('sscore').value = L.sscore ?? ''; $('sore').value = L.sore ? '1' : ''; $('done').value = L.done || ''; $('bed').value = L.bed || '21:30'; $('avghr').value = L.avghr ?? ''; }
  const num = id => { const v = parseFloat($(id).value); return isNaN(v) ? null : v; };
  $('ci').addEventListener('submit', e => {
    e.preventDefault();
    store.log[todayKey] = {sleep: num('sleep'), bb: num('bb'), rhr: num('rhr'), sscore: num('sscore'), sore: !!$('sore').value, done: $('done').value, bed: $('bed').value, avghr: num('avghr')};
    save(); $('saved').textContent = 'Logged.'; renderAll();
  });
  $('clr').addEventListener('click', () => { delete store.log[todayKey]; save(); $('ci').reset(); $('saved').textContent = 'Cleared.'; renderAll(); });
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.t)));
  $('setup').addEventListener('change', e => { store.setup[e.target.id.slice(1)] = e.target.checked; save(); });
  $('setForm').addEventListener('submit', e => {
    e.preventDefault();
    store.settings = {name: $('sName').value.trim(), raceName: $('sRace').value.trim(), raceDate: $('sRaceDate').value, startMonday: $('sStart').value,
      maxHR: +$('sMax').value, restHR: +$('sRest').value, easyCap: +$('sCap').value, recoveryCap: +$('sRec').value, dataUrl: $('sUrl').value.trim()};
    save(); $('sSaved').textContent = 'Saved.'; boot(false);
  });
  $('sReset').addEventListener('click', () => { store.settings = {}; save(); $('sSaved').textContent = 'Coach defaults restored.'; boot(false); });
  $('bExport').addEventListener('click', async () => {
    const blob = new Blob([JSON.stringify({app: 'run121', v: APP_VERSION, exported: new Date().toISOString(), data: store}, null, 1)], {type: 'application/json'});
    const name = 'run121-backup-' + todayKey + '.json';
    try { const file = new File([blob], name, {type: 'application/json'}); if (navigator.canShare && navigator.canShare({files: [file]})) { await navigator.share({files: [file], title: 'RUN 12:1 backup'}); $('bMsg').textContent = 'Backup shared.'; return; } } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); $('bMsg').textContent = 'Backup saved.';
  });
  $('bImport').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => { try { const j = JSON.parse(r.result); if (j.app !== 'run121' || !j.data) throw 0; store = j.data; store.log = store.log || {}; store.setup = store.setup || {}; store.settings = store.settings || {}; save(); $('bMsg').textContent = 'Restored.'; boot(false); } catch (_) { $('bMsg').textContent = 'Not a RUN 12:1 backup file.'; } };
    r.readAsText(f);
  });
  $('bUpdate').addEventListener('click', async () => {
    $('uMsg').textContent = 'Checking…';
    try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch (e) {}
    await boot(false); $('uMsg').textContent = 'Up to date. Plan ' + (P.version || '') + '.';
  });
}
function showTab(t) {
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 't-' + t; });
  document.querySelectorAll('.tabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.t === t));
  if (t === 'data') renderData();
  try { sessionStorage.setItem('run121.tab', t); } catch (e) {}
  window.scrollTo(0, 0);
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; setTimeout(() => { t.hidden = true; }, 3500); }

function renderAll() {
  const wi = weekInfo();
  renderToday(wi); renderWeek(wi); renderFix(); renderRaces(); renderHist(); renderSettings();
  if (!$('t-data').hidden) renderData();
}
async function boot(first) {
  P = await getJSON('data/program.json', 'run121.program');
  if (!P) { $('oTitle').textContent = 'Open once online to load your plan.'; return; }
  S = settings();
  A = S.dataUrl ? await getJSON(S.dataUrl, 'run121.athlete') : null;
  renderAll();
  if (first) { bind(); let t = 'today'; try { t = sessionStorage.getItem('run121.tab') || 'today'; } catch (e) {} showTab(t); }
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  let reloaded = false; const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloaded || !hadController) return; reloaded = true; try { sessionStorage.setItem('run121.updated', '1'); } catch (e) {} location.reload(); });
}
boot(true).then(() => { try { if (sessionStorage.getItem('run121.updated')) { sessionStorage.removeItem('run121.updated'); toast('Updated to the latest version.'); } } catch (e) {} });
})();
