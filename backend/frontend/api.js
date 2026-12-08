/* ===========================================================
   ELDERCARE — API client
   Every read/write goes through the backend over HTTPS.
   sessionStorage holds ONLY the JWT + basic user info for this
   browser tab's session — never medical records, never the DB.
   =========================================================== */

const SESSION_KEY = 'eldercare_session'; // { token, user }

const Auth = {
  async getSetupStatus() {
    const res = await fetch(`${API_BASE_URL}/auth/setup-status`);
    const data = await res.json().catch(() => ({}));
    return data;
  },
  async setupAdmin(details) {
    let res;
    try {
      res = await fetch(`${API_BASE_URL}/auth/setup-admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      });
    } catch (err) {
      throw new Error('Could not reach the ELDERCARE server. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Administrator setup failed.');
    if (!data.token || !data.user) {
      throw new Error('The server returned an incomplete setup response. Please try again.');
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
    return data.user;
  },
  async login(identifier, password) {
    let res;
    try {
      res = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
    } catch (err) {
      throw new Error('Could not reach the ELDERCARE server. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Login failed (HTTP ${res.status}).`);
    if (!data.token || !data.user) {
      throw new Error('The server returned an incomplete login response. Please try again or contact support.');
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
    return data.user;
  },
  current() {
    try {
      const session = JSON.parse(sessionStorage.getItem(SESSION_KEY));
      return (session && session.token && session.user) ? session.user : null;
    } catch (e) { return null; }
  },
  token() {
    try { return JSON.parse(sessionStorage.getItem(SESSION_KEY))?.token || null; }
    catch (e) { return null; }
  },
  async logout() {
    const token = Auth.token();
    sessionStorage.removeItem(SESSION_KEY);
    if (token) {
      try {
        await fetch(`${API_BASE_URL}/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          keepalive: true
        });
      } catch (_) {}
    }
    window.location.href = 'index.html';
  },
  requireLogin() {
    const u = Auth.current();
    if (!u) { window.location.href = 'index.html'; return null; }
    return u;
  },
  async requestPasswordReset(email) {
    let res;
    try {
      res = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
    } catch (err) {
      throw new Error('Could not reach the ELDERCARE server. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
    return data;
  },
  async validateResetToken(token) {
    let res;
    try {
      res = await fetch(`${API_BASE_URL}/auth/reset-password/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
    } catch (err) {
      throw new Error('Could not reach the ELDERCARE server. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.valid) {
      throw new Error(data.error || 'This password reset link is invalid or has expired.');
    }
    return data;
  },
  async resetPassword(token, newPassword, confirmPassword) {
    let res;
    try {
      res = await fetch(`${API_BASE_URL}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword, confirmPassword }),
      });
    } catch (err) {
      throw new Error('Could not reach the ELDERCARE server. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Password reset failed (HTTP ${res.status}).`);
    return data;
  }
};

// Central fetch wrapper: attaches JWT, parses JSON, surfaces errors,
// and forces re-login on an expired/invalid token (401).
async function apiFetch(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const token = Auth.token();
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch (networkErr) {
    throw new Error('Could not reach the ELDERCARE server. Check your internet connection.');
  }

  if (res.status === 401) {
    sessionStorage.removeItem(SESSION_KEY);
    window.location.href = 'index.html?expired=1';
    throw new Error('Session expired.');
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : null;

  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status}).`);
  return data;
}

const API = {
  residents: {
    list: (search) => apiFetch(`/residents${search ? `?search=${encodeURIComponent(search)}` : ''}`),
    get: (id) => apiFetch(`/residents/${id}`),
    create: (body) => apiFetch('/residents', { method: 'POST', body: JSON.stringify(body) }),
    update: (id, body) => apiFetch(`/residents/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
    remove: (id) => apiFetch(`/residents/${id}`, { method: 'DELETE' }),
  },
  medications: {
    list: (residentId) => apiFetch(`/medications${residentId ? `?resident_id=${residentId}` : ''}`),
    create: (body) => apiFetch('/medications', { method: 'POST', body: JSON.stringify(body) }),
    update: (id, body) => apiFetch(`/medications/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
    remove: (id) => apiFetch(`/medications/${id}`, { method: 'DELETE' }),
  },
  medicationLogs: {
    list: (residentId) => apiFetch(`/medication-logs${residentId ? `?resident_id=${residentId}` : ''}`),
    todaySchedule: () => apiFetch('/medication-logs/today/schedule'),
    create: (body) => apiFetch('/medication-logs', { method: 'POST', body: JSON.stringify(body) }),
  },
  healthReadings: {
    list: (residentId) => apiFetch(`/health-readings${residentId ? `?resident_id=${residentId}` : ''}`),
    create: (body) => apiFetch('/health-readings', { method: 'POST', body: JSON.stringify(body) }),
  },
  medicalHistory: {
    list: (residentId) => apiFetch(`/medical-history${residentId ? `?resident_id=${residentId}` : ''}`),
    create: (body) => apiFetch('/medical-history', { method: 'POST', body: JSON.stringify(body) }),
  },
  emergencyAlerts: {
    list: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return apiFetch(`/emergency-alerts${qs ? `?${qs}` : ''}`);
    },
    create: (body) => apiFetch('/emergency-alerts', { method: 'POST', body: JSON.stringify(body) }),
    resolve: (id) => apiFetch(`/emergency-alerts/${id}/resolve`, { method: 'PUT' }),
  },
  notifications: {
    list: (unreadOnly) => apiFetch(`/notifications${unreadOnly ? '?unread=true' : ''}`),
    markRead: (id) => apiFetch(`/notifications/${id}/read`, { method: 'PUT' }),
    markAllRead: () => apiFetch('/notifications/read-all', { method: 'PUT' }),
    createStreamTicket: () => apiFetch('/notifications/stream-ticket', { method: 'POST' }),
  },
  users: {
    list: () => apiFetch('/users'),
    create: (body) => apiFetch('/users', { method: 'POST', body: JSON.stringify(body) }),
    update: (id, body) => apiFetch(`/users/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
    remove: (id) => apiFetch(`/users/${id}`, { method: 'DELETE' }),
  },
};

/* ---------------- small shared helpers ---------------- */
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtTime(isoOrDate) {
  const d = new Date(isoOrDate);
  return isNaN(d) ? '—' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function fmtDate(isoOrDate) {
  const d = new Date(isoOrDate);
  return isNaN(d) ? '—' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function toast(msg, isError) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.style.background = isError ? '#c0392b' : '';
  t.classList.add('show');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}
