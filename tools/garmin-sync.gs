/**
 * RUN 12:1 — Garmin daily sync (Google Apps Script, bound to the Playbook spreadsheet).
 * Pulls sleep, Body Battery, resting HR, stress, steps, intensity minutes and VO2 max
 * from the Garmin Connect Personal API into the private tab "Garmin Daily" every morning and evening.
 *
 * ONE-TIME SETUP (owner only):
 *  1. Project Settings (gear icon) › Script properties › Add: GARMIN_API_KEY = your Personal API key.
 *     Never paste the key anywhere else (no chat, no sheet cells, no code).
 *  2. Run backfill30() — fills the last 30 days. (setup() and the Web app deployment are already done.)
 * Also syncs water you log on the watch or in Garmin Connect (Water ml, goal, sweat loss).
 * The app only receives the 14-day readiness numbers, and only with the secret token.
 */
const TZ = 'Asia/Manila';
const TAB = 'Garmin Daily';
const SHEET = '1Hw4_H8tAuvHaBurknbkCFAcaerQg6p33dvm7aOM1284'; // RUN 12:1 Playbook (not secret)
const book_ = () => SpreadsheetApp.openById(props_().getProperty('SHEET_ID') || SHEET);
const BASE = 'https://personal.connectapi.garmin.com';
const EXEC = 'PASTE_YOUR_WEB_APP_EXEC_URL'; // set in the live script only
const HEAD = ['Date', 'Sleep h', 'Sleep score', 'Deep h', 'REM h', 'Awake min', 'BB at wake', 'BB high', 'BB low',
  'Resting HR', 'RHR 7d avg', 'Avg stress', 'Steps', 'Moderate min', 'Vigorous min', 'VO2 max', 'SpO2 sleep avg', 'Synced at', 'Status',
  'Water ml', 'Water goal ml', 'Sweat loss ml', 'Sleep min'];

function props_() { return PropertiesService.getScriptProperties(); }

function token_() {
  const cache = CacheService.getScriptCache();
  let t = cache.get('garminToken');
  if (t) return t;
  const key = props_().getProperty('GARMIN_API_KEY');
  if (!key) throw new Error('Missing GARMIN_API_KEY in Project Settings › Script properties.');
  const r = UrlFetchApp.fetch(BASE + '/personalapitoken-service/personal-api/personal-api-key/token', {
    method: 'post', headers: {Authorization: 'ApiKey ' + key}, muteHttpExceptions: true});
  if (r.getResponseCode() !== 200) throw new Error('Garmin token failed: HTTP ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 200));
  const body = r.getContentText().trim();
  if (body.charAt(0) === '{') { const j = JSON.parse(body); t = j.access_token || j.accessToken || j.token; if (!t) throw new Error('No access token in Garmin reply. Fields: ' + Object.keys(j).join(', ')); }
  else t = body.replace(/^"|"$/g, ''); // Garmin returns the token as plain text
  cache.put('garminToken', t, 6 * 3600); // tokens last 24 h; refresh every 6 h
  return t;
}

function get_(path) {
  const r = UrlFetchApp.fetch(BASE + path, {headers: {Authorization: 'Bearer ' + token_(), Accept: 'application/json'}, muteHttpExceptions: true});
  const code = r.getResponseCode();
  if (code === 204 || code === 404) return null;
  if (code === 401) { CacheService.getScriptCache().remove('garminToken'); }
  if (code !== 200) throw new Error(path.split('?')[0] + ' → HTTP ' + code + ' ' + r.getContentText().slice(0, 160));
  const s = r.getContentText();
  return s ? JSON.parse(s) : null;
}

const r1_ = x => (x == null || x === '' || isNaN(x)) ? '' : Math.round(x * 10) / 10;
const ymd_ = d => Utilities.formatDate(d, TZ, 'yyyy-MM-dd');

function fetchDay_(d) {
  const us = get_('/usersummary-service/usersummary/daily?calendarDate=' + d) || {};
  const slRaw = get_('/sleep-service/sleep/dailySleep?date=' + d) || {};
  const sl = slRaw.dailySleepDTO || slRaw;
  let vo2 = '';
  try {
    const v = get_('/metrics-service/metrics/maxmet/daily/' + d + '/' + d);
    const g = Array.isArray(v) && v[0] && v[0].generic;
    if (g) vo2 = g.vo2MaxPreciseValue || g.vo2MaxValue || '';
  } catch (e) { /* VO2 max only appears on days it changes */ }
  let hy = {};
  try { hy = get_('/usersummary-service/usersummary/hydration/daily/' + d) || {}; } catch (e) { /* hydration not logged */ }
  const score = sl.sleepScores && sl.sleepScores.overall ? sl.sleepScores.overall.value : '';
  return [d, r1_((sl.sleepTimeSeconds || 0) / 3600) || '', score, r1_((sl.deepSleepSeconds || 0) / 3600) || '', r1_((sl.remSleepSeconds || 0) / 3600) || '',
    sl.awakeSleepSeconds != null ? Math.round(sl.awakeSleepSeconds / 60) : '',
    us.bodyBatteryAtWakeTime ?? '', us.bodyBatteryHighestValue ?? '', us.bodyBatteryLowestValue ?? '',
    us.restingHeartRate ?? '', us.lastSevenDaysAvgRestingHeartRate ?? '', us.averageStressLevel >= 0 ? us.averageStressLevel : '',
    us.totalSteps ?? '', us.moderateIntensityMinutes ?? '', us.vigorousIntensityMinutes ?? '', r1_(vo2), r1_(sl.averageSpO2Value),
    Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), 'OK',
    hy.valueInML != null ? Math.round(hy.valueInML) : '', hy.goalInML != null ? Math.round(hy.goalInML) : '', hy.sweatLossInML != null ? Math.round(hy.sweatLossInML) : '', sl.sleepTimeSeconds ? Math.floor(sl.sleepTimeSeconds / 60) : ''];
}

function sheet_() {
  const ss = book_();
  let sh = ss.getSheetByName(TAB);
  if (!sh) sh = ss.insertSheet(TAB);
  if (sh.getMaxColumns() < HEAD.length) sh.insertColumnsAfter(sh.getMaxColumns(), HEAD.length - sh.getMaxColumns());
  if (sh.getRange(1, HEAD.length).getValue() !== HEAD[HEAD.length - 1]) { sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}

const hasData_ = r => r.slice(1, 17).concat(r.slice(19, 22)).some(v => v !== '' && v != null);

function upsert_(row) {
  const sh = sheet_();
  const n = sh.getLastRow();
  const dates = n > 1 ? sh.getRange(2, 1, n - 1, 1).getDisplayValues().map(r => r[0]) : [];
  const i = dates.indexOf(row[0]);
  const target = i >= 0 ? i + 2 : n + 1;
  // 14 Dec fix: never wipe a good day with blanks when the watch has not synced yet.
  // 23 Dec fix: a Garmin server error must not wipe a good day either (13 Dec was lost this way).
  if (!hasData_(row)) {
    if (String(row[18]).indexOf('ERROR') !== 0) row[18] = 'WAITING: watch not synced yet';
    if (i >= 0) { const old = sh.getRange(target, 1, 1, HEAD.length).getDisplayValues()[0]; if (hasData_(old)) return; }
  }
  sh.getRange(target, 1).setNumberFormat('@');
  sh.getRange(target, 1, 1, row.length).setValues([row]);
}

function syncDays_(days) {
  const now = new Date();
  for (let k = days - 1; k >= 0; k--) {
    const d = ymd_(new Date(now.getTime() - k * 864e5));
    if (days > 7) Utilities.sleep(2500); // Garmin allows about 100 requests a minute
    try { upsert_(fetchDay_(d)); }
    catch (e) { upsert_([d].concat(new Array(16).fill('')).concat([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), 'ERROR: ' + String(e.message).slice(0, 180), '', '', '', ''])); }
  }
  const sh = sheet_();
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, HEAD.length).sort({column: 1, ascending: false});
}

const MED = 'PASTE_PRIVATE_HEALTH_SUMMARY_LINK'; // Decision 22: private link, shown only on Jay's phone
const mmss_ = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');

/** Decision 13: last runs, walks and rides from Garmin, stored privately in the 'Garmin Runs' tab. */
function runs_() {
  const all = get_('/activitylist-service/activities/search/activities?start=0&limit=100') || [], L = all.slice(0, 20);
  const acts = [], runs = {};
  L.forEach(a => {
    const t = ((a.activityType && a.activityType.typeKey) || '').toLowerCase();
    const type = /run/.test(t) ? 'Run' : /walk|hik/.test(t) ? 'Walk' : /cycl|bik|ride/.test(t) ? 'Ride' : /strength/.test(t) ? 'Strength' : (t || 'Other');
    const start = String(a.startTimeLocal || ''); if (!start) return;
    const date = start.slice(0, 10), dt = new Date(start.replace(' ', 'T'));
    const d = Utilities.formatDate(dt, TZ, 'd MMM');
    const km = Math.round((a.distance || 0) / 10) / 100, sec = Math.round(a.duration || a.movingDuration || 0); // total time, same as Garmin Connect's Avg Pace
    const pace = type === 'Ride' ? (km && sec ? (km / (sec / 3600)).toFixed(1) + ' km/h' : '') : (km ? mmss_(sec / km) + ' /km' : '');
    let cad = ''; // running cadence, read from the watch file below (Garmin's list value also counts standing still)
    const hr = a.averageHR ? Math.round(a.averageHR) : '';
    const detail = type === 'Run' && Object.keys(runs).length < 3;
    let laps = [], main = null, q = false; // main = run part only; q = speed session (it has recovery laps)
    if (detail) { try { const w = fitRun_(a.activityId); laps = w.km.map(x => x.slice(0, 3)); cad = w.cad; main = w.main; q = w.q; } catch (e) { Logger.log('watch file ' + date + ': ' + e.message); } }
    acts.push([d, type, km, pace, hr, cad, sec, '', '', type === 'Run' ? date : ''].concat(main || q ? [{m: main, q: q}] : []));
    if (detail) {
      runs[date] = {d: d, when: Utilities.formatDate(dt, TZ, 'h:mm a'), km: km, time: sec, pace: pace.replace(' /km', ''), hr: hr, max: a.maxHR ? Math.round(a.maxHR) : '', cad: cad, re: '', temp: '', feels: '', hum: '', laps: laps, main: main, q: q,
        read: 'Live from your Garmin (private). Coach read follows with the daily review.'};
    }
  });
  const ss = book_(); let sh = ss.getSheetByName('Garmin Runs'); if (!sh) sh = ss.insertSheet('Garmin Runs');
  sh.getRange('A1:B1').setValues([['Updated ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), JSON.stringify({acts: acts.slice(0, 9), runs: runs, vo2a: vo2Tab_(all)})]]);
}

/** 24 Dec: Garmin keeps a VO2 max (whole number) on every run and walk. All of them go to the 'VO2 Max' tab; the app gets those since 19 Nov 2026. */
function vo2Tab_(all) {
  const rows = [], feed = [], day = {}, d = book_().getSheetByName(TAB);
  if (d && d.getLastRow() > 1) d.getRange(2, 1, d.getLastRow() - 1, 16).getDisplayValues().forEach(r => { if (Number(r[15]) > 0) day[r[0]] = Number(r[15]); });
  all.forEach(a => {
    const t = ((a.activityType && a.activityType.typeKey) || '').toLowerCase(), s = String(a.startTimeLocal || '');
    const type = /treadmill/.test(t) ? 'Treadmill run' : /run/.test(t) ? 'Run' : /walk|hik/.test(t) ? 'Walk' : ''; if (!type || !s) return;
    const date = s.slice(0, 10), km = Math.round((a.distance || 0) / 10) / 100, hr = a.averageHR ? Math.round(a.averageHR) : '', v = a.vO2MaxValue || '';
    rows.push([date, s.slice(11, 16), type, km, Math.round((a.duration || 0) / 60), hr, a.maxHR ? Math.round(a.maxHR) : '', v, day[date] || '', v ? '' : 'Garmin gave no number for this one']);
    if (date >= '2026-11-19') feed.push([date, type, km, hr, v]);
  });
  const sh = book_().getSheetByName('VO2 Max');
  if (sh && rows.length) {
    const old = Math.max(sh.getLastRow() - 3, 0); if (old > rows.length) sh.getRange(4 + rows.length, 1, old - rows.length, 10).clearContent();
    sh.getRange(4, 1, rows.length, 2).setNumberFormat('@'); sh.getRange(4, 1, rows.length, 10).setValues(rows);
  }
  return feed.slice(0, 150);
}

/** Runs automatically at about 5 AM, 7 AM, 9 AM, 7 PM and 9 PM Manila time (see setTriggers). */
// Re-reads the last 4 days so late watch syncs fill in.
function dailySync() { syncDays_(4); try { runs_(); } catch (e) { Logger.log('runs_: ' + e.message); } }

/** Re-read the last 7 days now (use after the watch has synced). */
function refresh7() { syncDays_(7); try { runs_(); } catch (e) { Logger.log('runs_: ' + e.message); } }

/** Fill the last 30 days (safe to run again). */
function backfill30() { syncDays_(30); try { runs_(); } catch (e) { Logger.log('runs_: ' + e.message); } }

/** Re-read every day since the first record, 4 Nov 2026 (safe to run again; good days are never wiped). */
function refreshAll() { syncDays_(Math.floor((Date.now() - new Date('2026-11-04T00:00:00+08:00').getTime()) / 864e5) + 1); try { runs_(); } catch (e) { Logger.log('runs_: ' + e.message); } }

/** Sync times (24 Dec: Jay runs at 5:30 AM). 5 AM = readiness before the run; 7 and 9 AM = the run itself. Safe to run again. */
function setTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'dailySync') ScriptApp.deleteTrigger(t); });
  [5, 7, 9, 19, 21].forEach(h => ScriptApp.newTrigger('dailySync').timeBased().atHour(h).nearMinute(0).everyDays(1).inTimezone(TZ).create());
  Logger.log('Triggers now: ' + ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction()).join(', '));
}

function setup() {
  props_().setProperty('SHEET_ID', SHEET);
  if (!props_().getProperty('APP_TOKEN')) props_().setProperty('APP_TOKEN', Utilities.getUuid());
  setTriggers();
  sheet_();
  writeSyncLink();
  if (!props_().getProperty('GARMIN_API_KEY')) { Logger.log('Triggers ready. Last step: add GARMIN_API_KEY in Project Settings › Script properties, then run backfill30().'); return; }
  syncDays_(14);
  Logger.log('Setup done. Garmin Daily is filling.');
}

/** Private link for the RUN 12:1 app: paste it in the app › More › Garmin sync. */
function writeSyncLink() {
  // The editor reports the /dev test URL; the phone needs the public /exec deployment URL.
  const url = EXEC;
  const link = 'https://jaysimogan.github.io/run121/#sync=' + encodeURIComponent(url + '|' + props_().getProperty('APP_TOKEN'));
  const ss = book_();
  const mon = ss.getSheetByName('Monitor');
  if (mon) mon.getRange('B37').setValue(link);
  Logger.log('Sync link written to Monitor!B37');
}

/** Pain photo upload: run pairPain once, within 1 hour of setup() in the pain photo script. The code goes straight into Script properties and is never shown. */
function pairPain() {
  const url = 'PASTE_THE_PAIN_PHOTO_WEB_APP_URL'; // set in the live script only
  const r = UrlFetchApp.fetch(url, {method: 'post', contentType: 'application/json', payload: JSON.stringify({pair: true}), muteHttpExceptions: true});
  let o = {}; try { o = JSON.parse(r.getContentText()); } catch (e) {}
  if (!o.ok || !o.token) throw new Error('Not paired (HTTP ' + r.getResponseCode() + '). Run setup() in the pain photo script, then pairPain again.');
  props_().setProperties({PAIN_URL: url, PAIN_TOKEN: o.token});
  Logger.log('Paired: true');
}
function painUp_() { const u = props_().getProperty('PAIN_URL'), t = props_().getProperty('PAIN_TOKEN'); return u && t ? {url: u, token: t} : null; }

/** Web app: returns the last 14 days of readiness numbers to the app, only with the secret token. */
function doGet(e) {
  const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  if (!e || !e.parameter || e.parameter.t !== props_().getProperty('APP_TOKEN')) return out({error: 'unauthorized'});
  const sh = book_().getSheetByName(TAB);
  const n = sh.getLastRow();
  const rows = n > 1 ? sh.getRange(2, 1, Math.min(n - 1, 180), Math.min(HEAD.length, sh.getLastColumn())).getDisplayValues() : [];
  const num = v => v === '' ? null : Number(v);
  const hist = rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && r[18] === 'OK').slice(0, 14)
    .map(r => ({date: r[0], sleep: num(r[1]), sscore: num(r[2]), bb: num(r[6]), rhr: num(r[9]), rhr7: num(r[10]), stress: num(r[11]), vig: num(r[14]), vo2: num(r[15]),
      water: num(r[19] ?? ''), wgoal: num(r[20] ?? ''), sweat: num(r[21] ?? ''), smin: num(r[22] ?? ''), bbh: num(r[7])}));
  const vo2s = rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && Number(r[15]) > 0).map(r => [r[0], Number(r[15])]).reverse();
  let R = {}; try { const rs = book_().getSheetByName('Garmin Runs'); if (rs) R = JSON.parse(rs.getRange('B1').getValue() || '{}'); } catch (e) {}
  return out({updated: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), today: hist[0] || null, history: hist, vo2s: vo2s,
    acts: R.acts || [], runs: R.runs || {}, vo2a: R.vo2a || [], painUp: painUp_(), med: /^https:\/\//.test(MED) ? MED : ''});
}

/** Garmin's personal key has no splits address (404), so per-km splits and running cadence come from the original watch file. */
function fitRun_(id) {
  const res = UrlFetchApp.fetch(BASE + '/download-service/files/activity/' + id, {headers: {Authorization: 'Bearer ' + token_()}, muteHttpExceptions: true});
  if (res.getResponseCode() !== 200) throw new Error('watch file HTTP ' + res.getResponseCode());
  const f = Utilities.unzip(res.getBlob().setContentType('application/zip')).filter(x => /\.fit$/i.test(x.getName()))[0];
  if (!f) throw new Error('no .fit in the watch file');
  const b = f.getBytes(), u8 = i => b[i] & 255, defs = {}, recs = [], laps = [], steps = {}; // steps: kind of each workout step (0 run, 2 warm-up, 3 cooldown, 4 recovery)
  const num = (i, n, big) => { let v = 0, bad = true; for (let k = 0; k < n; k++) { const x = u8(big ? i + k : i + n - 1 - k); if (x !== 255) bad = false; v = v * 256 + x; } return bad ? null : v; };
  let p = u8(0); const end = p + num(4, 4, false);
  while (p < end) {
    const h = u8(p++);
    if (!(h & 128) && (h & 64)) {
      const big = u8(p + 1) === 1, g = num(p + 2, 2, big), n = u8(p + 4), fl = []; p += 5; let size = 0;
      for (let k = 0; k < n; k++, p += 3) { fl.push([u8(p), size, u8(p + 1)]); size += u8(p + 1); }
      if (h & 32) { const m = u8(p++); for (let k = 0; k < m; k++, p += 3) size += u8(p + 1); }
      defs[h & 15] = {g: g, big: big, size: size, fl: fl}; continue;
    }
    const d = defs[(h & 128) ? (h >> 5) & 3 : h & 15]; if (!d) throw new Error('watch file not readable at ' + p);
    if (d.g === 27) { const z = {}; d.fl.forEach(x => { if (x[2] <= 4) z[x[0]] = num(p + x[1], x[2], d.big); }); steps[z[254]] = z[7]; }
    if (d.g === 20 || d.g === 19) {
      const o = {}; d.fl.forEach(x => { if (x[2] <= 4) o[x[0]] = num(p + x[1], x[2], d.big); });
      if (d.g === 20) recs.push([o[253], o[5] == null ? null : o[5] / 100, o[3], o[4] == null ? null : 2 * (o[4] + (o[53] || 0) / 128)]);
      else laps.push([Math.round((o[8] || 0) / 1000), Math.round((o[9] || 0) / 100), steps[o[71]], o[2], o[253]]);
    }
    p += d.size;
  }
  // 26 Dec: a workout's warm-up (2) and cooldown (3) laps are left out, so pace, heart rate and cadence are the run part only.
  const wu = laps.filter(l => l[2] === 2), cd = laps.filter(l => l[2] === 3), cut = wu.length + cd.length > 0;
  const from = wu.length ? Math.max.apply(null, wu.map(l => l[4])) : 0, to = cd.length ? Math.min.apply(null, cd.map(l => l[3])) : Infinity;
  const part = cut ? recs.filter(r => r[0] != null && r[1] != null && r[0] >= from && r[0] <= to).map(r => [r[0], r[1], r[2], r[3]]) : recs;
  if (cut && part.length) { const base = part[0][1]; part.forEach(r => { r[1] -= base; }); }
  const km = []; let t = 0, hs = 0, hn = 0, cs = 0, cn = 0, CS = 0, CN = 0, HS = 0, HN = 0, top = 0, mark = 0, total = 0, prev = null;
  const push = dist => { km.push([Math.round(t), hn ? Math.round(hs / hn) : 0, cn ? Math.round(cs / cn) : 0, Math.round(dist)]); t = hs = hn = cs = cn = 0; };
  part.forEach(r => {
    if (r[0] == null) return;
    const dt = prev ? r[0] - prev[0] : 0, live = dt > 0 && dt <= 10; // longer gap = watch paused
    const dist = r[1] == null ? (prev ? prev[1] : 0) : r[1];
    if (live) {
      total += dt; let use = dt, next = mark + 1000;
      if (dist >= next && dist > prev[1]) { const bit = dt * (next - prev[1]) / (dist - prev[1]); t += bit; push(1000); mark = next; use = dt - bit; }
      t += use;
      if (r[2]) { hs += r[2] * dt; hn += dt; HS += r[2] * dt; HN += dt; top = Math.max(top, r[2]); }
      if (r[3] >= 60) { cs += r[3] * dt; cn += dt; CS += r[3] * dt; CN += dt; }
    }
    prev = [r[0], dist];
  });
  if (prev && prev[1] - mark > 800) push(prev[1] - mark);
  const D = prev ? prev[1] / 1000 : 0, main = cut && D > 0.2 && HN ? {km: Math.round(D * 100) / 100, time: Math.round(total), pace: mmss_(total / D), hr: Math.round(HS / HN), max: top} : null;
  return {km: km, cad: CN ? Math.round(CS / CN) : '', total: Math.round(total), laps: laps, n: recs.length, main: main, q: laps.some(l => l[2] === 1 || l[2] === 4)};
}
