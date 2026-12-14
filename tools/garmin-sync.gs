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
  'Water ml', 'Water goal ml', 'Sweat loss ml'];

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
    us.restingHeartRate ?? '', us.lastSevenDaysAvgRestingHeartRate ?? '', us.averageStressLevel ?? '',
    us.totalSteps ?? '', us.moderateIntensityMinutes ?? '', us.vigorousIntensityMinutes ?? '', r1_(vo2), r1_(sl.averageSpO2Value),
    Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), 'OK',
    hy.valueInML != null ? Math.round(hy.valueInML) : '', hy.goalInML != null ? Math.round(hy.goalInML) : '', hy.sweatLossInML != null ? Math.round(hy.sweatLossInML) : ''];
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
  if (!hasData_(row) && String(row[18]).indexOf('ERROR') !== 0) {
    row[18] = 'WAITING: watch not synced yet';
    if (i >= 0) { const old = sh.getRange(target, 1, 1, HEAD.length).getDisplayValues()[0]; if (hasData_(old)) return; }
  }
  sh.getRange(target, 1).setNumberFormat('@');
  sh.getRange(target, 1, 1, row.length).setValues([row]);
}

function syncDays_(days) {
  const now = new Date();
  for (let k = days - 1; k >= 0; k--) {
    const d = ymd_(new Date(now.getTime() - k * 864e5));
    try { upsert_(fetchDay_(d)); }
    catch (e) { upsert_([d].concat(new Array(16).fill('')).concat([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), 'ERROR: ' + String(e.message).slice(0, 180), '', '', ''])); }
  }
  const sh = sheet_();
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, HEAD.length).sort({column: 1, ascending: false});
}

const MED = 'PASTE_PRIVATE_HEALTH_SUMMARY_LINK'; // Decision 22: private link, shown only on Jay's phone
const mmss_ = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');

/** Decision 13: last runs, walks and rides from Garmin, stored privately in the 'Garmin Runs' tab. */
function runs_() {
  const L = get_('/activitylist-service/activities/search/activities?start=0&limit=20') || [];
  const acts = [], runs = {};
  L.forEach(a => {
    const t = ((a.activityType && a.activityType.typeKey) || '').toLowerCase();
    const type = /run/.test(t) ? 'Run' : /walk|hik/.test(t) ? 'Walk' : /cycl|bik|ride/.test(t) ? 'Ride' : /strength/.test(t) ? 'Strength' : (t || 'Other');
    const start = String(a.startTimeLocal || ''); if (!start) return;
    const date = start.slice(0, 10), dt = new Date(start.replace(' ', 'T'));
    const d = Utilities.formatDate(dt, TZ, 'd MMM');
    const km = Math.round((a.distance || 0) / 10) / 100, sec = Math.round(a.duration || a.movingDuration || 0); // total time, same as Garmin Connect's Avg Pace
    const pace = type === 'Ride' ? (km && sec ? (km / (sec / 3600)).toFixed(1) + ' km/h' : '') : (km ? mmss_(sec / km) + ' /km' : '');
    const cad = ''; // Garmin list cadence differs from Strava's moving cadence; Strava stays the cadence source
    const hr = a.averageHR ? Math.round(a.averageHR) : '';
    acts.push([d, type, km, pace, hr, cad, sec, '', '', type === 'Run' ? date : '']);
    if (type === 'Run' && Object.keys(runs).length < 3) {
      let laps = [];
      try { const sp = get_('/activity-service/activity/' + a.activityId + '/splits'); laps = ((sp && sp.lapDTOs) || []).filter(l => l.distance > 800).map(l => [Math.round(l.duration), Math.round(l.averageHR || 0), Math.round(l.averageRunCadence || 0)]); } catch (e) {}
      runs[date] = {d: d, when: Utilities.formatDate(dt, TZ, 'h:mm a'), km: km, time: sec, pace: pace.replace(' /km', ''), hr: hr, max: a.maxHR ? Math.round(a.maxHR) : '', cad: cad, re: '', temp: '', feels: '', hum: '', laps: laps,
        read: 'Live from your Garmin (private). Coach read follows with the daily review.'};
    }
  });
  const ss = book_(); let sh = ss.getSheetByName('Garmin Runs'); if (!sh) sh = ss.insertSheet('Garmin Runs');
  sh.getRange('A1:B1').setValues([['Updated ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), JSON.stringify({acts: acts.slice(0, 9), runs: runs})]]);
}

/** Runs automatically at about 5:30 AM and 9:00 PM Manila time. */
// Re-reads the last 4 days so late watch syncs fill in.
function dailySync() { syncDays_(4); try { runs_(); } catch (e) { Logger.log('runs_: ' + e.message); } }

/** Re-read the last 7 days now (use after the watch has synced). */
function refresh7() { syncDays_(7); try { runs_(); } catch (e) { Logger.log('runs_: ' + e.message); } }

/** Fill the last 30 days (safe to run again). */
function backfill30() { syncDays_(30); try { runs_(); } catch (e) { Logger.log('runs_: ' + e.message); } }

function setup() {
  props_().setProperty('SHEET_ID', SHEET);
  if (!props_().getProperty('APP_TOKEN')) props_().setProperty('APP_TOKEN', Utilities.getUuid());
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'dailySync') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailySync').timeBased().atHour(5).nearMinute(30).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('dailySync').timeBased().atHour(21).nearMinute(0).everyDays(1).inTimezone(TZ).create();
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
  if (mon) mon.getRange('B33').setValue(link);
  Logger.log('Sync link written to Monitor!B33');
}

/** Web app: returns the last 14 days of readiness numbers to the app, only with the secret token. */
function doGet(e) {
  const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  if (!e || !e.parameter || e.parameter.t !== props_().getProperty('APP_TOKEN')) return out({error: 'unauthorized'});
  const sh = book_().getSheetByName(TAB);
  const n = sh.getLastRow();
  const rows = n > 1 ? sh.getRange(2, 1, Math.min(n - 1, 40), Math.min(HEAD.length, sh.getLastColumn())).getDisplayValues() : [];
  const num = v => v === '' ? null : Number(v);
  const hist = rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && r[18] === 'OK').slice(0, 14)
    .map(r => ({date: r[0], sleep: num(r[1]), sscore: num(r[2]), bb: num(r[6]), rhr: num(r[9]), rhr7: num(r[10]), stress: num(r[11]), vig: num(r[14]), vo2: num(r[15]),
      water: num(r[19] ?? ''), wgoal: num(r[20] ?? ''), sweat: num(r[21] ?? '')}));
  let R = {}; try { const rs = book_().getSheetByName('Garmin Runs'); if (rs) R = JSON.parse(rs.getRange('B1').getValue() || '{}'); } catch (e) {}
  return out({updated: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), today: hist[0] || null, history: hist,
    acts: R.acts || [], runs: R.runs || {}, med: /^https:\/\//.test(MED) ? MED : ''});
}
