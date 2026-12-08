/**
 * Local facility date/time formatting helpers.
 * Ensures scheduled_time comparisons, medication_logs.actual_date, and
 * actual_time always reflect the same local calendar day and clock time.
 */

function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getLocalTimeString(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function toSqlUtcDatetime(date = new Date()) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function parseYmdUtcMs(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!m) return NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) {
    return NaN;
  }
  return ms;
}

function isValidCalendarDate(ymd) {
  return Number.isFinite(parseYmdUtcMs(ymd));
}

function formatDateOnly(val) {
  if (val === undefined || val === null || val === '') return '';
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : getLocalDateString(val);
  }
  const str = String(val).trim();
  const ymd = /^(\d{4}-\d{2}-\d{2})/.exec(str);
  if (ymd) return ymd[1];
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str.slice(0, 10) : getLocalDateString(parsed);
}

function isMedicationDueOnDate(med, dateStr, { includeAsNeeded = false } = {}) {
  const startStr = formatDateOnly(med.start_date);
  const endStr = med.end_date ? formatDateOnly(med.end_date) : '';
  if (!startStr || startStr > dateStr || (endStr && endStr < dateStr)) {
    return false;
  }
  const freq = String(med.frequency || '').trim().toLowerCase();
  if (freq === 'as needed') {
    return includeAsNeeded;
  }
  if (freq === 'weekly') {
    const startMs = parseYmdUtcMs(startStr);
    const curMs = parseYmdUtcMs(dateStr);
    if (!Number.isFinite(startMs) || !Number.isFinite(curMs)) return false;
    const diffDays = Math.round((curMs - startMs) / (24 * 60 * 60 * 1000));
    return diffDays >= 0 && diffDays % 7 === 0;
  }
  return true;
}

module.exports = {
  getLocalDateString,
  getLocalTimeString,
  toSqlUtcDatetime,
  formatDateOnly,
  isValidCalendarDate,
  isMedicationDueOnDate
};
