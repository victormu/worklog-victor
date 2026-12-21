/**
 * Worklog <-> Google Sheets sync.
 * Paste into Extensions > Apps Script of your spreadsheet, then
 * Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 * Copy the /exec URL into Worklog > Perfil > Sincronização.
 */
const TOKEN = '__TOKEN__'; // must match the token shown in the app

const HOURS = 'Hours';
const CLIENTS = 'Clients';
const PROFILE = 'Profile';
const META = 'Meta';

const HOURS_HEAD = ['Date', 'Hours', 'Client / project', 'Notes', 'ID', 'Client ID'];
const CLIENT_FIELDS = ['id', 'name', 'contact', 'address', 'currency', 'rate', 'weekly_min', 'period_days',
  'anchor', 'first_invoice_number', 'prefix', 'due_days', 'description', 'color', 'archived'];
const PROFILE_FIELDS = ['name', 'location', 'email', 'payment_method', 'payment_details'];

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: 'bad json' });
  }
  if (req.token !== TOKEN) return reply({ ok: false, error: 'invalid token' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (req.action === 'pull') return reply({ ok: true, data: readAll() });
    if (req.action === 'push') {
      writeAll(req.data);
      return reply({ ok: true });
    }
    return reply({ ok: false, error: 'unknown action' });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/** Manual edits in the spreadsheet mark the data as newer than the app's copy. */
function onEdit(e) {
  if (e && e.range.getSheet().getName() !== META) setMeta('updated_at', Date.now());
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet(name, head) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (head) sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function rows(sh) {
  const n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues();
}

const tz = () => SpreadsheetApp.getActive().getSpreadsheetTimeZone();
function ymd(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz(), 'yyyy-MM-dd');
  const s = String(v || '').trim();
  const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // 14/12/2026
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}
function toDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function getMeta(key) {
  const r = rows(sheet(META, ['key', 'value'])).find((x) => x[0] === key);
  return r ? r[1] : '';
}
function setMeta(key, value) {
  const sh = sheet(META, ['key', 'value']);
  const all = rows(sh);
  const i = all.findIndex((x) => x[0] === key);
  if (i >= 0) sh.getRange(i + 2, 2).setValue(value);
  else sh.appendRow([key, value]);
}

function readAll() {
  const clients = rows(sheet(CLIENTS, CLIENT_FIELDS))
    .filter((r) => r[1])
    .map((r) => {
      const c = {};
      CLIENT_FIELDS.forEach((f, i) => (c[f] = r[i]));
      return {
        ...c,
        id: String(c.id || Utilities.getUuid()),
        name: String(c.name), contact: String(c.contact), address: String(c.address),
        currency: String(c.currency || 'USD'), prefix: String(c.prefix), description: String(c.description),
        color: String(c.color || '#0a84ff'),
        rate: Number(c.rate) || 0, weekly_min: Number(c.weekly_min) || 0,
        period_days: Number(c.period_days) === 7 ? 7 : 14,
        anchor: ymd(c.anchor) || '2026-01-05',
        first_invoice_number: Number(c.first_invoice_number) || 1,
        due_days: Number(c.due_days) || 0,
        archived: c.archived === true || String(c.archived).toLowerCase() === 'true',
      };
    });

  const byName = {};
  clients.forEach((c) => (byName[c.name.toLowerCase()] = c));
  const entries = [];
  rows(sheet(HOURS, HOURS_HEAD)).forEach((r) => {
    const date = ymd(r[0]);
    const hours = Number(r[1]);
    if (!date || !(hours > 0)) return;
    const name = String(r[2] || '').trim();
    let clientId = String(r[5] || '');
    if (!clients.some((c) => c.id === clientId)) {
      // Rows typed by hand: match the client by name, creating it if new.
      const key = name.toLowerCase() || 'sem empresa';
      if (!byName[key]) {
        byName[key] = {
          id: Utilities.getUuid(), name: name || 'Sem empresa', contact: '', address: '', currency: 'USD',
          rate: 0, weekly_min: 0, period_days: 14, anchor: date, first_invoice_number: 1, prefix: 'INV-',
          due_days: 2, description: 'Services', color: '#0a84ff', archived: false,
        };
        clients.push(byName[key]);
      }
      clientId = byName[key].id;
    }
    entries.push({
      id: String(r[4] || Utilities.getUuid()), client_id: clientId, date,
      seconds: Math.round(hours * 3600), notes: String(r[3] || ''),
    });
  });

  const profile = {};
  const prof = rows(sheet(PROFILE, ['field', 'value']));
  PROFILE_FIELDS.forEach((f) => {
    const r = prof.find((x) => x[0] === f);
    profile[f] = r ? String(r[1]) : '';
  });

  const timerRaw = getMeta('timer');
  const hasData = clients.length > 0 || entries.length > 0;
  return {
    profile, clients, entries,
    timer: timerRaw ? JSON.parse(timerRaw) : null,
    updated_at: Number(getMeta('updated_at')) || (hasData ? 1 : 0),
  };
}

function writeAll(d) {
  // Pushes can arrive out of order; never let an older copy overwrite a newer one.
  if (Number(d.updated_at) < (Number(getMeta('updated_at')) || 0)) return;
  const names = {};
  d.clients.forEach((c) => (names[c.id] = c.name));

  const cs = sheet(CLIENTS, CLIENT_FIELDS);
  replaceRows(cs, d.clients.map((c) => CLIENT_FIELDS.map((f) => (f === 'anchor' ? toDate(c.anchor) : c[f]))));

  const hs = sheet(HOURS, HOURS_HEAD);
  hs.getRange(1, 1, 1, HOURS_HEAD.length).setValues([HOURS_HEAD]).setFontWeight('bold');
  const entries = [...d.entries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  replaceRows(hs, entries.map((e) => [
    toDate(e.date), Math.round((e.seconds / 3600) * 10000) / 10000, names[e.client_id] || '', e.notes, e.id, e.client_id,
  ]));

  const ps = sheet(PROFILE, ['field', 'value']);
  replaceRows(ps, PROFILE_FIELDS.map((f) => [f, (d.profile && d.profile[f]) || '']));

  setMeta('timer', d.timer ? JSON.stringify(d.timer) : '');
  setMeta('updated_at', d.updated_at);
}

/** Replaces data rows (keeps the header and formatting). */
function replaceRows(sh, values) {
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, Math.max(sh.getLastColumn(), 1)).clearContent();
  if (values.length) sh.getRange(2, 1, values.length, values[0].length).setValues(values);
}
