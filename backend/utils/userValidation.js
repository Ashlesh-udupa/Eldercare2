/**
 * Shared validation and normalization helpers for staff user fields.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_RE = /^(\+[1-9]\d{7,14}|\d{10,15})$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;

function normalizeMobileNumber(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[\s\-().]/g, '');
}

function validateUserFields({ name, email, mobile_number }, { partial = false } = {}) {
  const result = {};

  if (!partial || name !== undefined) {
    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) return { error: 'Full name is required.' };
    if (cleanName.length > 120) return { error: 'Full name must not exceed 120 characters.' };
    result.name = cleanName;
  }

  if (!partial || email !== undefined) {
    const cleanEmail = typeof email === 'string' ? email.trim() : '';
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
      return { error: 'Please enter a valid email address.' };
    }
    if (cleanEmail.length > 160) return { error: 'Email address must not exceed 160 characters.' };
    result.email = cleanEmail;
  }

  if (!partial || mobile_number !== undefined) {
    const cleanMobile = normalizeMobileNumber(mobile_number);
    if (!cleanMobile || !MOBILE_RE.test(cleanMobile) || cleanMobile.length > 25) {
      return { error: 'Please enter a valid 10-15 digit mobile number or E.164 format (e.g. +14155552671).' };
    }
    result.mobile_number = cleanMobile;
  }

  return { data: result };
}

function isE164Mobile(mobile) {
  return E164_RE.test(String(mobile || '').trim());
}

function parsePositiveIntId(raw) {
  const str = String(raw ?? '').trim();
  if (!/^[1-9]\d{0,11}$/.test(str)) return null;
  const num = Number(str);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

module.exports = {
  EMAIL_RE,
  normalizeMobileNumber,
  validateUserFields,
  isE164Mobile,
  parsePositiveIntId
};
