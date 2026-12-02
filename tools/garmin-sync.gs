/**
 * RUN 12:1 — Garmin daily sync (Google Apps Script, bound to the Playbook spreadsheet).
 * Pulls sleep, Body Battery, resting HR, stress, steps, intensity minutes and VO2 max
 * from the Garmin Connect Personal API into the private tab "Garmin Daily" every morning and evening.
 *
 * ONE-TIME SETUP (owner only):
 *  1. Project Settings (gear icon) › Script properties › Add: GARMIN_API_KEY = your Personal API key.
 *     Never paste the key anywhere else (no chat, no sheet cells, no code).
 *  2. Run setup() once and approve the permissions.
 *  3. Deploy › New deployment › Web app › Execute as: Me · Who has access: Anyone › Deploy.
 *  4. Run writeSyncLink() — it writes your private app sync link into the Monitor tab.
 * The app only receives the 14-day readiness numbers, and only with the secret token.
 */
const TZ = 'Asia/Manila';
const TAB = 'Garmin Daily';
const BASE = 'https://personal.connectapi.garmin.com';
const HEAD = ['Date', 'Sleep h', 'Sleep score', 'Deep h', 'REM h', 'Awake min', 'BB at wake', 'BB high', 'BB low',
  'Resting HR', 'RHR 7d avg', 'Avg stress', 'Steps', 'Moderate min', 'Vigorous min', 'VO2 max', 'SpO2 sleep avg', 'Synced at', 'Status'];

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
  const j = JSON.parse(r.getContentText());
  t = j.access_token || j.accessToken || j.token;
  if (!t) throw new Error('No access token in Garmin reply. Fields: ' + Object.keys(j).join(', '));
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
  const score = sl.sleepScores && sl.sleepScores.overall ? sl.sleepScores.overall.value : '';
  return [d, r1_((sl.sleepTimeSeconds || 0) / 3600) || '', score, r1_((sl.deepSleepSeconds || 0) / 3600) || '', r1_((sl.remSleepSeconds || 0) / 3600) || '',
    sl.awakeSleepSeconds != null ? Math.round(sl.awakeSleepSeconds / 60) : '',
    us.bodyBatteryAtWakeTime ?? '', us.bodyBatteryHighestValue ?? '', us.bodyBatteryLowestValue ?? '',
    us.restingHeartRate ?? '', us.lastSevenDaysAvgRestingHeartRate ?? '', us.averageStressLevel ?? '',
    us.totalSteps ?? '', us.moderateIntensityMinutes ?? '', us.vigorousIntensityMinutes ?? '', r1_(vo2), r1_(sl.averageSpO2Value),
    Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), 'OK'];
}

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(props_().getProperty('SHEET_ID'));
  let sh = ss.getSheetByName(TAB);
  if (!sh) sh = ss.insertSheet(TAB);
  if (sh.getRange(1, 1).getValue() !== 'Date') { sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}

function upsert_(row) {
  const sh = sheet_();
  const n = sh.getLastRow();
  const dates = n > 1 ? sh.getRange(2, 1, n - 1, 1).getDisplayValues().map(r => r[0]) : [];
  const i = dates.indexOf(row[0]);
  const target = i >= 0 ? i + 2 : n + 1;
  sh.getRange(target, 1).setNumberFormat('@');
  sh.getRange(target, 1, 1, row.length).setValues([row]);
}

function syncDays_(days) {
  const now = new Date();
  for (let k = days - 1; k >= 0; k--) {
    const d = ymd_(new Date(now.getTime() - k * 864e5));
    try { upsert_(fetchDay_(d)); }
    catch (e) { upsert_([d].concat(new Array(HEAD.length - 3).fill('')).concat([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), 'ERROR: ' + String(e.message).slice(0, 180)])); }
  }
  const sh = sheet_();
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, HEAD.length).sort({column: 1, ascending: false});
}

/** Runs automatically at about 5:30 AM and 9:00 PM Manila time. */
function dailySync() { syncDays_(2); }

/** Fill the last 30 days (safe to run again). */
function backfill30() { syncDays_(30); }

function setup() {
  props_().setProperty('SHEET_ID', SpreadsheetApp.getActiveSpreadsheet().getId());
  if (!props_().getProperty('APP_TOKEN')) props_().setProperty('APP_TOKEN', Utilities.getUuid());
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'dailySync') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailySync').timeBased().atHour(5).nearMinute(30).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('dailySync').timeBased().atHour(21).nearMinute(0).everyDays(1).inTimezone(TZ).create();
  sheet_();
  syncDays_(14);
  Logger.log('Setup done. Next: Deploy › New deployment › Web app (Execute as Me, Anyone), then run writeSyncLink().');
}

/** Private link for the RUN 12:1 app: paste it in the app › More › Garmin sync. */
function writeSyncLink() {
  const url = ScriptApp.getService().getUrl();
  if (!url) throw new Error('Deploy as a Web app first.');
  const link = 'https://jaysimogan.github.io/run121/#sync=' + encodeURIComponent(url + '|' + props_().getProperty('APP_TOKEN'));
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mon = ss.getSheetByName('Monitor');
  if (mon) mon.getRange('B33').setValue(link);
  Logger.log('Sync link written to Monitor!B33');
}

/** Web app: returns the last 14 days of readiness numbers to the app, only with the secret token. */
function doGet(e) {
  const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  if (!e || !e.parameter || e.parameter.t !== props_().getProperty('APP_TOKEN')) return out({error: 'unauthorized'});
  const sh = SpreadsheetApp.openById(props_().getProperty('SHEET_ID')).getSheetByName(TAB);
  const n = sh.getLastRow();
  const rows = n > 1 ? sh.getRange(2, 1, Math.min(n - 1, 40), HEAD.length).getDisplayValues() : [];
  const num = v => v === '' ? null : Number(v);
  const hist = rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && r[18] === 'OK').slice(0, 14)
    .map(r => ({date: r[0], sleep: num(r[1]), sscore: num(r[2]), bb: num(r[6]), rhr: num(r[9]), rhr7: num(r[10]), stress: num(r[11]), vig: num(r[14]), vo2: num(r[15])}));
  return out({updated: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), today: hist[0] || null, history: hist});
}
