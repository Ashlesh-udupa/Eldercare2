/* ===========================================================
   ELDERCARE — Healthcare Operations Platform
   Every view fetches live data from the backend API on open;
   there is no local database — the server is the source of truth.
   =========================================================== */

const user = Auth.requireLogin();
let currentView = null;
let residentCache = {}; // id -> resident, refreshed by loadResidents()

const NOTIF_ICON_URI = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%230F6E66'/%3E%3Cpath d='M28 16h8v12h12v8H36v12h-8V36H16v-8h12V16z' fill='%23fff'/%3E%3C/svg%3E";

const ICONS = {
  overview: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
  residents: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  staff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  prescriptions: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12h6"/><path d="M12 9v6"/><rect x="4" y="3" width="16" height="18" rx="2"/></svg>',
  prescribe: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12h6"/><path d="M12 9v6"/><rect x="4" y="3" width="16" height="18" rx="2"/></svg>',
  medlogs: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 20.5 19 12a4.95 4.95 0 1 0-7-7L3.5 13.5a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>',
  administer: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 20.5 19 12a4.95 4.95 0 1 0-7-7L3.5 13.5a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>',
  readings: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
  recordreading: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
  history: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
  emergency: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  notifications: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
};

const NAV = {
  ADMINISTRATOR: [
    { id: 'overview', label: 'Executive Overview', ico: ICONS.overview },
    { id: 'residents', label: 'Residents', ico: ICONS.residents },
    { id: 'staff', label: 'Staff Directory', ico: ICONS.staff },
    { id: 'prescriptions', label: 'Prescriptions', ico: ICONS.prescriptions },
    { id: 'medlogs', label: 'Medication Logs', ico: ICONS.medlogs },
    { id: 'readings', label: 'Health Readings', ico: ICONS.readings },
    { id: 'history', label: 'Medical Records', ico: ICONS.history },
    { id: 'emergency', label: 'Emergency Centre', ico: ICONS.emergency },
    { id: 'notifications', label: 'Notifications', ico: ICONS.notifications },
  ],
  CARETAKER: [
    { id: 'overview', label: 'Daily Care Workspace', ico: ICONS.overview },
    { id: 'administer', label: 'Medication Schedule', ico: ICONS.administer },
    { id: 'residents', label: 'Resident Profiles', ico: ICONS.residents },
    { id: 'recordreading', label: 'Record Vitals', ico: ICONS.recordreading },
    { id: 'emergency', label: 'Emergency Alerts', ico: ICONS.emergency },
    { id: 'notifications', label: 'Notifications', ico: ICONS.notifications },
  ],
  DOCTOR: [
    { id: 'overview', label: 'Clinical Overview', ico: ICONS.overview },
    { id: 'residents', label: 'Patient Roster', ico: ICONS.residents },
    { id: 'prescribe', label: 'Prescriptions', ico: ICONS.prescribe },
    { id: 'readings', label: 'Vitals & Trends', ico: ICONS.readings },
    { id: 'history', label: 'Medical History', ico: ICONS.history },
    { id: 'emergency', label: 'Emergency Centre', ico: ICONS.emergency },
    { id: 'notifications', label: 'Clinical Alerts', ico: ICONS.notifications },
  ]
};

const ROLE_LABEL = { ADMINISTRATOR: 'Administrator', CARETAKER: 'Caretaker', DOCTOR: 'Doctor' };
const ROLE_ENV_NAME = {
  ADMINISTRATOR: 'Facility Management',
  CARETAKER: 'Daily Care Workspace',
  DOCTOR: 'Clinical Workspace'
};

function initials(name) {
  return (name || '?').trim().split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase() || '?';
}

function localDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function debounce(fn, waitMs = 240) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), waitMs);
  };
}

function closeMobileDrawer() {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('drawerBackdrop');
  const btn = document.getElementById('mobileMenuBtn');
  if (sb) sb.classList.remove('open');
  if (bd) bd.classList.remove('show');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function openMobileDrawer() {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('drawerBackdrop');
  const btn = document.getElementById('mobileMenuBtn');
  if (sb) sb.classList.add('open');
  if (bd) bd.classList.add('show');
  if (btn) btn.setAttribute('aria-expanded', 'true');
}

function buildSidebar() {
  const items = NAV[user.role] || [];
  const sb = document.getElementById('sidebar');
  const cmdNav = document.getElementById('cmdNavInner');
  const roleLabel = ROLE_LABEL[user.role] || user.role;

  const chip = document.getElementById('workspaceChip');
  const chipLabel = document.getElementById('workspaceChipLabel');
  if (chip) chip.className = `workspace-chip role-${user.role}`;
  if (chipLabel) chipLabel.textContent = `${roleLabel} — ${ROLE_ENV_NAME[user.role] || 'Workspace'}`;

  const uInit = document.getElementById('cmdUserInitials');
  const uName = document.getElementById('cmdUserName');
  if (uInit) uInit.textContent = initials(user.name);
  if (uName) uName.textContent = user.name;

  const bellBtn = document.getElementById('headerBellBtn');
  const bellWrap = document.getElementById('headerBellWrap');
  const popover = document.getElementById('notifPopover');
  const closePopover = () => {
    if (popover) popover.classList.remove('open');
    if (bellBtn) bellBtn.setAttribute('aria-expanded', 'false');
  };
  if (bellBtn && popover) {
    bellBtn.onclick = async (e) => {
      e.stopPropagation();
      const willOpen = !popover.classList.contains('open');
      popover.classList.toggle('open', willOpen);
      bellBtn.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) await renderNotifPopover();
    };
    document.addEventListener('click', (e) => {
      if (popover.classList.contains('open') && bellWrap && !bellWrap.contains(e.target)) closePopover();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closePopover();
    });
  }
  const popAllBtn = document.getElementById('popoverViewAllBtn');
  if (popAllBtn) popAllBtn.onclick = () => { closePopover(); switchView('notifications'); };
  const popEmergBtn = document.getElementById('popoverEmergencyBtn');
  if (popEmergBtn) popEmergBtn.onclick = () => { closePopover(); switchView('emergency'); };
  const popMarkAll = document.getElementById('popoverMarkAllBtn');
  if (popMarkAll) popMarkAll.onclick = async () => {
    try {
      await API.notifications.markAllRead();
      await updateUnreadCount();
      await renderNotifPopover();
      if (currentView === 'notifications') renderNotifications();
    } catch (err) { toast(err.message, true); }
  };

  const doLogout = () => {
    cleanupStreams();
    Auth.logout();
  };
  const topLogout = document.getElementById('topLogoutBtn');
  if (topLogout) topLogout.onclick = doLogout;

  if (cmdNav) {
    cmdNav.innerHTML = items.map(it => `
      <button type="button" class="nav-btn" data-view="${it.id}">
        <span class="nav-ico" aria-hidden="true">${it.ico}</span>
        <span>${escapeHtml(it.label)}</span>
        ${it.id === 'notifications' ? `<span id="topNotifBadge" class="notif-badge hidden">0</span>` : ''}
      </button>`).join('');
    cmdNav.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));
  }

  sb.innerHTML = `
    <div class="sidebar-head">
      <div class="brand-lockup">
        <div class="brand-mark teal" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        </div>
        <div>
          <div class="brand-name">ELDERCARE</div>
          <div class="brand-sub">Clinical Care OS</div>
        </div>
      </div>
    </div>
    <div class="nav-group">
      <div class="nav-label">${escapeHtml(roleLabel)}</div>
      ${items.map(it => `
        <button type="button" class="nav-btn" data-view="${it.id}">
          <span class="nav-ico" aria-hidden="true">${it.ico}</span>
          <span>${escapeHtml(it.label)}</span>
          ${it.id === 'notifications' ? `<span id="notifBadge" class="notif-badge hidden">0</span>` : ''}
        </button>`).join('')}
    </div>
    <div class="sidebar-foot">
      <div style="display:flex;align-items:center;gap:10px;">
        <div class="user-avatar" aria-hidden="true">${initials(user.name)}</div>
        <div>
          <div style="font-weight:700;font-size:13px;">${escapeHtml(user.name)}</div>
          <div class="help-text">${escapeHtml(roleLabel)}</div>
        </div>
      </div>
      <button type="button" class="btn btn-outline btn-sm" style="width:100%" id="logoutBtn">Sign out</button>
    </div>
  `;

  sb.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => {
    closeMobileDrawer();
    switchView(b.dataset.view);
  }));
  document.getElementById('logoutBtn').addEventListener('click', doLogout);

  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const backdrop = document.getElementById('drawerBackdrop');
  if (mobileMenuBtn) {
    mobileMenuBtn.onclick = () => {
      if (sb.classList.contains('open')) closeMobileDrawer();
      else openMobileDrawer();
    };
  }
  if (backdrop) backdrop.onclick = closeMobileDrawer;
}

function markActiveNav(view) {
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
}

let activeViewSeq = 0;

async function switchView(view) {
  const seq = ++activeViewSeq;
  currentView = view;
  markActiveNav(view);
  mount(`<div class="panel"><div class="empty-state">Loading view…</div></div>`);
  const map = {
    overview: renderOverview,
    residents: renderResidents,
    staff: renderStaff,
    prescriptions: renderPrescriptions,
    medlogs: renderMedLogs,
    readings: renderReadings,
    history: renderHistory,
    emergency: renderEmergency,
    notifications: renderNotifications,
    administer: renderAdminister,
    recordreading: renderRecordReading,
    prescribe: renderPrescribe,
  };
  try {
    await (map[view] || renderOverview)();
  } catch (err) {
    if (seq !== activeViewSeq) return;
    mount(`<div class="panel"><div class="err-msg" style="display:block;">${escapeHtml(err.message)}</div></div>`);
  }
}

let activeWaveRaf = null;
function stopActiveWave() {
  if (activeWaveRaf) {
    cancelAnimationFrame(activeWaveRaf);
    activeWaveRaf = null;
  }
}

function startPulseCanvas(canvasId, isHot = false) {
  stopActiveWave();
  const canvas = document.getElementById(canvasId);
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let phase = 0;

  function draw() {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    ctx.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const n = x / w;
      const base = Math.sin(n * 18 - phase) * 2.5;
      const qrs = Math.exp(-Math.pow(((n * 2.2 - (phase * 0.14) % 2.2) - 0.5) * 14, 2)) * 16;
      const qrs2 = Math.exp(-Math.pow(((n * 2.2 - (phase * 0.14) % 2.2) - 1.55) * 14, 2)) * 13;
      const y = h / 2 - (base + qrs * Math.sin(n * 42) + qrs2 * Math.sin(n * 38));
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = isHot ? '#D84C4C' : '#149A8E';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    if (!reduced && !document.hidden && document.getElementById(canvasId)) {
      phase += 0.06;
      activeWaveRaf = requestAnimationFrame(draw);
    }
  }
  draw();
}

function mount(html) {
  stopActiveWave();
  const host = document.getElementById('view');
  host.innerHTML = `<div class="ec-reveal">${html}</div>`;
}

document.getElementById('view').addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  if (button.dataset.openView) {
    switchView(button.dataset.openView);
  } else if (button.dataset.action === 'refresh-view') {
    switchView(currentView);
  } else if (button.dataset.medAction === 'log') {
    logDose(Number(button.dataset.medId), Number(button.dataset.resId), button.dataset.schedTime, button.dataset.status);
  } else if (button.dataset.medAction === 'skip') {
    openSkipModal(Number(button.dataset.medId), Number(button.dataset.resId), button.dataset.schedTime);
  }
});

function header(title, sub, extraActionsHtml = '') {
  return `<div class="page-head">
    <div>
      <h1>${escapeHtml(title)}</h1>
      <div class="sub">${escapeHtml(sub || '')}</div>
    </div>
    <div class="page-actions">
      ${extraActionsHtml}
      <button type="button" class="btn btn-outline btn-sm" data-action="refresh-view" aria-label="Refresh ${escapeHtml(title)}">Refresh</button>
    </div>
  </div>`;
}

function kpiCard(label, value, iconSvg, variant = '', foot = '') {
  return `<div class="kpi-card ${variant}">
    <div class="kpi-top">
      <span class="kpi-lbl">${escapeHtml(label)}</span>
      <span class="kpi-ico" aria-hidden="true">${iconSvg}</span>
    </div>
    <div class="kpi-num">${escapeHtml(String(value))}</div>
    ${foot ? `<div class="kpi-foot">${escapeHtml(foot)}</div>` : ''}
  </div>`;
}

async function loadResidents() {
  const list = await API.residents.list();
  residentCache = {};
  list.forEach(r => residentCache[r.resident_id] = r);
  return list;
}

function residentName(id) {
  return residentCache[id] ? residentCache[id].full_name : `Resident #${id}`;
}

function hasAllergyWarning(r) {
  const a = (r && r.allergies ? String(r.allergies).trim() : '');
  return Boolean(a && !/^none(\s+known|\s+recorded)?$/i.test(a));
}

/* ================= CLINICAL CHARTS & VITAL ANALYSIS ================= */
function renderComplianceVisual(schedule) {
  const total = schedule.length;
  const taken = schedule.filter(s => s.status === 'TAKEN').length;
  const pending = schedule.filter(s => s.status === 'PENDING').length;
  const missed = schedule.filter(s => s.status === 'MISSED').length;
  const skipped = schedule.filter(s => s.status === 'SKIPPED').length;
  const pct = total > 0 ? Math.round((taken / total) * 100) : 100;

  const r = 49;
  const c = 2 * Math.PI * r;
  const takenLen = total > 0 ? (taken / total) * c : c;
  const pendingLen = total > 0 ? (pending / total) * c : 0;
  const missedLen = total > 0 ? ((missed + skipped) / total) * c : 0;

  const wTaken = total > 0 ? (taken / total) * 100 : 100;
  const wPending = total > 0 ? (pending / total) * 100 : 0;
  const wMissed = total > 0 ? ((missed + skipped) / total) * 100 : 0;

  return `
    <div class="compliance-wrap">
      <div class="donut-box" role="img" aria-label="${pct}% medication adherence today">
        <svg viewBox="0 0 124 124" width="124" height="124" style="transform:rotate(-90deg);">
          <circle cx="62" cy="62" r="${r}" fill="none" stroke="rgba(128,128,128,0.22)" stroke-width="11"/>
          ${total > 0 && taken > 0 ? `<circle cx="62" cy="62" r="${r}" fill="none" stroke="#149A8E" stroke-width="11" stroke-dasharray="${takenLen} ${c}" stroke-dashoffset="0"/>` : ''}
          ${total > 0 && pending > 0 ? `<circle cx="62" cy="62" r="${r}" fill="none" stroke="#48C7B8" stroke-width="11" stroke-dasharray="${pendingLen} ${c}" stroke-dashoffset="${-takenLen}"/>` : ''}
          ${total > 0 && (missed + skipped) > 0 ? `<circle cx="62" cy="62" r="${r}" fill="none" stroke="#D84C4C" stroke-width="11" stroke-dasharray="${missedLen} ${c}" stroke-dashoffset="${-(takenLen + pendingLen)}"/>` : ''}
          ${total === 0 ? `<circle cx="62" cy="62" r="${r}" fill="none" stroke="rgba(128,128,128,0.28)" stroke-width="11"/>` : ''}
        </svg>
        <div class="donut-center">
          <span class="donut-pct num">${total > 0 ? `${pct}%` : '—'}</span>
          <span class="donut-sub">${total > 0 ? 'Adherence' : 'No doses'}</span>
        </div>
      </div>
      <div class="legend-list">
        <div class="legend-row">
          <span class="legend-key"><span class="legend-swatch" style="background:#149A8E;"></span>Administered (Taken)</span>
          <span class="legend-val">${taken}</span>
        </div>
        <div class="legend-row">
          <span class="legend-key"><span class="legend-swatch" style="background:#48C7B8;"></span>Pending Today</span>
          <span class="legend-val">${pending}</span>
        </div>
        <div class="legend-row">
          <span class="legend-key"><span class="legend-swatch" style="background:#D84C4C;"></span>Missed / Skipped</span>
          <span class="legend-val">${missed + skipped}</span>
        </div>
      </div>
    </div>
    <div class="bar-track" aria-hidden="true">
      <div class="bar-seg-taken" style="width:${wTaken}%"></div>
      <div class="bar-seg-pending" style="width:${wPending}%"></div>
      <div class="bar-seg-missed" style="width:${wMissed}%"></div>
    </div>
  `;
}

function renderClinicalChartSvg({ series, normalBand, unit = '' }) {
  const validPts = series.flatMap(s => s.values.filter(v => Number.isFinite(v)));
  const w = 320, h = 76, padL = 6, padR = 6, padT = 8, padB = 10;
  if (!validPts.length) {
    return `<svg class="spark-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><line x1="${padL}" y1="${h / 2}" x2="${w - padR}" y2="${h / 2}" stroke="#cad9d6" stroke-width="1.5" stroke-dasharray="4 4"/></svg>`;
  }
  const allVals = normalBand ? [...validPts, normalBand[0], normalBand[1]] : validPts;
  const min = Math.min(...allVals);
  const max = Math.max(...allVals);
  const span = (max - min) || 1;
  const yFor = val => padT + (1 - (val - min) / span) * (h - padT - padB);

  let bandSvg = '';
  if (normalBand) {
    const yTop = yFor(normalBand[1]);
    const yBot = yFor(normalBand[0]);
    bandSvg = `<rect x="${padL}" y="${Math.min(yTop, yBot).toFixed(1)}" width="${w - padL - padR}" height="${Math.max(4, Math.abs(yBot - yTop)).toFixed(1)}" fill="#177549" fill-opacity="0.08" rx="3"/>`;
  }

  const gridSvg = [0.25, 0.5, 0.75].map(f => {
    const y = (padT + f * (h - padT - padB)).toFixed(1);
    return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#e2eae8" stroke-width="1"/>`;
  }).join('');

  const seriesSvg = series.map(s => {
    const pts = [];
    const n = s.values.length;
    s.values.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      const x = n === 1 ? w / 2 : padL + (i / (n - 1)) * (w - padL - padR);
      const y = yFor(v);
      pts.push({ x, y, v });
    });
    if (!pts.length) return '';
    const line = pts.length > 1
      ? `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"/>`
      : '';
    const dots = pts.map((p, idx) =>
      `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${idx === pts.length - 1 ? 3.8 : 2.5}" fill="${s.color}" stroke="#ffffff" stroke-width="1.2"><title>${escapeHtml(s.label)}: ${p.v}${unit}</title></circle>`
    ).join('');
    return line + dots;
  }).join('');

  return `<svg class="spark-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${gridSvg}${bandSvg}${seriesSvg}</svg>`;
}

function renderVitalsTrendGrid(readings) {
  if (!readings || !readings.length) {
    return `<div class="empty-state">No health readings recorded yet for trend visualization.</div>`;
  }
  const chronological = [...readings].slice(0, 12).reverse();
  const sysVals = chronological.map(r => r.blood_pressure ? Number(String(r.blood_pressure).split('/')[0]) : NaN);
  const diaVals = chronological.map(r => r.blood_pressure ? Number(String(r.blood_pressure).split('/')[1]) : NaN);
  const hrVals = chronological.map(r => r.heart_rate != null ? Number(r.heart_rate) : NaN);
  const sugarVals = chronological.map(r => r.blood_sugar != null ? Number(r.blood_sugar) : NaN);
  const spo2Vals = chronological.map(r => r.spo2 != null ? Number(r.spo2) : NaN);
  const latest = chronological[chronological.length - 1];

  return `
    <div class="spark-grid">
      <div class="spark-card">
        <div class="spark-head">
          <div><div class="spark-lbl">Blood Pressure</div><div class="spark-ref">Normal 90/60 – 139/89 mmHg</div></div>
          <span class="spark-val mono">${escapeHtml(latest.blood_pressure || '—')}</span>
        </div>
        ${renderClinicalChartSvg({ series: [{ label: 'Systolic', values: sysVals, color: '#0f6e66' }, { label: 'Diastolic', values: diaVals, color: '#109e88' }], normalBand: [60, 139], unit: ' mmHg' })}
      </div>
      <div class="spark-card">
        <div class="spark-head">
          <div><div class="spark-lbl">Heart Rate</div><div class="spark-ref">Normal 55 – 100 bpm</div></div>
          <span class="spark-val mono">${latest.heart_rate != null ? `${latest.heart_rate} bpm` : '—'}</span>
        </div>
        ${renderClinicalChartSvg({ series: [{ label: 'Heart Rate', values: hrVals, color: '#0d6a7a' }], normalBand: [55, 100], unit: ' bpm' })}
      </div>
      <div class="spark-card">
        <div class="spark-head">
          <div><div class="spark-lbl">Blood Sugar</div><div class="spark-ref">Normal 70 – 179 mg/dL</div></div>
          <span class="spark-val mono">${latest.blood_sugar != null ? `${latest.blood_sugar} mg/dL` : '—'}</span>
        </div>
        ${renderClinicalChartSvg({ series: [{ label: 'Blood Sugar', values: sugarVals, color: '#a35b08' }], normalBand: [70, 179], unit: ' mg/dL' })}
      </div>
      <div class="spark-card">
        <div class="spark-head">
          <div><div class="spark-lbl">Oxygen SpO2</div><div class="spark-ref">Normal 94% – 100%</div></div>
          <span class="spark-val mono">${latest.spo2 != null ? `${latest.spo2}%` : '—'}</span>
        </div>
        ${renderClinicalChartSvg({ series: [{ label: 'SpO2', values: spo2Vals, color: '#177549' }], normalBand: [94, 100], unit: '%' })}
      </div>
    </div>
  `;
}

function analyzeVitalFlags(r) {
  const flags = [];
  if (r.blood_pressure) {
    const [sys, dia] = String(r.blood_pressure).split('/').map(Number);
    if (sys >= 180 || dia >= 110) flags.push({ field: 'BP', level: 'high' });
    else if (sys >= 140 || dia >= 90 || sys < 90 || dia < 60) flags.push({ field: 'BP', level: 'medium' });
  }
  if (r.heart_rate != null && r.heart_rate !== '') {
    const n = Number(r.heart_rate);
    if (n > 130 || n < 45) flags.push({ field: 'HR', level: 'high' });
    else if (n > 100 || n < 55) flags.push({ field: 'HR', level: 'medium' });
  }
  if (r.temperature != null && r.temperature !== '') {
    const n = Number(r.temperature);
    if (n >= 103) flags.push({ field: 'Temp', level: 'high' });
    else if (n >= 100.4 || n < 95) flags.push({ field: 'Temp', level: 'medium' });
  }
  if (r.blood_sugar != null && r.blood_sugar !== '') {
    const n = Number(r.blood_sugar);
    if (n >= 300 || n < 50) flags.push({ field: 'Sugar', level: 'high' });
    else if (n >= 180 || n < 70) flags.push({ field: 'Sugar', level: 'medium' });
  }
  if (r.spo2 != null && r.spo2 !== '') {
    const n = Number(r.spo2);
    if (n < 88) flags.push({ field: 'SpO2', level: 'high' });
    else if (n < 94) flags.push({ field: 'SpO2', level: 'medium' });
  }
  return flags;
}

/* ================= ROLE-BASED DASHBOARD ENVIRONMENTS ================= */
async function renderOverview() {
  const requests = {
    residents: loadResidents(),
    schedule: API.medicationLogs.todaySchedule(),
    activeAlerts: API.emergencyAlerts.list({ status: 'ACTIVE' }),
    notifications: API.notifications.list(),
  };
  const canViewClinicalRecords = user.role === 'ADMINISTRATOR' || user.role === 'DOCTOR';
  if (canViewClinicalRecords) {
    requests.medications = API.medications.list();
    requests.medicationLogs = API.medicationLogs.list();
    requests.readings = API.healthReadings.list();
    requests.history = API.medicalHistory.list();
  } else if (user.role === 'CARETAKER') {
    requests.medicationLogs = API.medicationLogs.list();
    requests.readings = API.healthReadings.list();
  }
  if (user.role === 'ADMINISTRATOR') requests.staff = API.users.list();

  const data = Object.fromEntries(await Promise.all(
    Object.entries(requests).map(async ([key, request]) => [key, await request])
  ));
  const { residents, schedule, activeAlerts, notifications } = data;
  const pending = schedule.filter(s => s.status === 'PENDING');
  const missed = schedule.filter(s => s.status === 'MISSED' || s.status === 'SKIPPED').length;
  const taken = schedule.filter(s => s.status === 'TAKEN').length;
  const adherencePct = schedule.length > 0 ? Math.round((taken / schedule.length) * 100) : 100;
  const unreadCount = notifications.filter(n => !n.is_read).length;

  // ------------------------------------------------------------------
  // 1. ADMINISTRATOR — FACILITY MANAGEMENT ARCHITECTURE
  // ------------------------------------------------------------------
  if (user.role === 'ADMINISTRATOR') {
    const staff = data.staff || [];
    const caretakers = staff.filter(s => s.role === 'CARETAKER' && s.status === 'ACTIVE').length;
    const doctors = staff.filter(s => s.role === 'DOCTOR' && s.status === 'ACTIVE').length;
    const activeStaff = staff.filter(s => s.status === 'ACTIVE').length;
    const topHeader = document.getElementById('topHeader');
    if (topHeader) topHeader.classList.toggle('emergency-hot', activeAlerts.length > 0);

    mount(`
      ${header('Facility Governance', `Architectural Operations Overview — ${escapeHtml(user.name)}`, `
        <button type="button" class="btn btn-secondary btn-sm" data-open-view="residents">+ Manage Residents</button>
        <button type="button" class="btn btn-primary btn-sm" data-open-view="staff">+ Manage Staff</button>
      `)}
      ${activeAlerts.length ? `
        <div class="urgent-strip">
          <div>
            <div class="urgent-strip-title">${activeAlerts.length} Active Emergency Alert${activeAlerts.length > 1 ? 's Require' : ' Requires'} Attention</div>
            <div class="urgent-strip-sub">${escapeHtml(activeAlerts[0].emergency_type)} — ${escapeHtml(activeAlerts[0].resident_name)} (Room ${escapeHtml(activeAlerts[0].room_number || 'N/A')})</div>
          </div>
          <button type="button" class="btn btn-danger-solid btn-sm" data-open-view="emergency">Open Emergency Centre</button>
        </div>
      ` : ''}

      <section class="ec-dark-monolith" aria-label="Facility Telemetry Stage">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <span class="ec-idx-tag teal">01 // ADHERENCE TELEMETRY</span>
            <button type="button" class="btn btn-outline btn-xs" style="background:transparent;color:#F4F2EC;border-color:rgba(255,255,255,0.28);" data-open-view="medlogs">Audit Logs</button>
          </div>
          ${renderComplianceVisual(schedule)}
          <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--charcoal-line);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
            <div class="mono" style="font-size:11.5px;color:#9EB0AD;">
              <span>Prescriptions: <b style="color:#fff;">${data.medications.length}</b></span> &middot;
              <span>Vitals: <b style="color:#fff;">${data.readings.length}</b></span> &middot;
              <span>Records: <b style="color:#fff;">${data.history.length}</b></span>
            </div>
            <canvas id="adminPulseCanvas" width="180" height="30" aria-hidden="true"></canvas>
          </div>
        </div>

        <div class="ec-monolith-metrics">
          <div class="ec-metric-cell">
            <div class="ec-metric-label">Residents Enrolled</div>
            <div class="ec-metric-val">${residents.length}</div>
            <div class="ec-metric-foot">${residents.filter(hasAllergyWarning).length} with allergy alerts</div>
          </div>
          <div class="ec-metric-cell">
            <div class="ec-metric-label">Active Care Team</div>
            <div class="ec-metric-val">${activeStaff}</div>
            <div class="ec-metric-foot">${doctors} doctor(s) &middot; ${caretakers} caretaker(s)</div>
          </div>
          <div class="ec-metric-cell">
            <div class="ec-metric-label">Dose Adherence</div>
            <div class="ec-metric-val ok">${schedule.length ? `${adherencePct}%` : '—'}</div>
            <div class="ec-metric-foot">${taken}/${schedule.length} taken &middot; ${missed} missed/skip</div>
          </div>
          <div class="ec-metric-cell">
            <div class="ec-metric-label">Active Emergencies</div>
            <div class="ec-metric-val ${activeAlerts.length ? 'bad' : 'ok'}">${activeAlerts.length}</div>
            <div class="ec-metric-foot">${unreadCount} unread facility alert(s)</div>
          </div>
        </div>
      </section>

      <div class="grid-asym">
        <div class="panel">
          <div class="panel-head">
            <h3>Resident Directory <span class="sub">(${residents.length})</span></h3>
            <button type="button" class="btn btn-outline btn-sm" data-open-view="residents">View all</button>
          </div>
          ${overviewResidentsTable(residents.slice(0, 5))}
        </div>
        <div class="panel">
          <div class="panel-head">
            <h3>Emergency &amp; Notification Timeline</h3>
            <button type="button" class="btn btn-outline btn-sm" data-open-view="notifications">View all (${notifications.length})</button>
          </div>
          ${notificationsTimeline(notifications.slice(0, 4))}
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-head">
            <h3>Staff Roster <span class="sub">(${staff.length})</span></h3>
            <button type="button" class="btn btn-outline btn-sm" data-open-view="staff">Manage staff</button>
          </div>
          ${overviewStaff(staff.slice(0, 5))}
        </div>
        ${overviewPanel('Active Emergency Centre', 'emergency', activeAlerts.length, emergencyTable(activeAlerts.slice(0, 5), true))}
      </div>
    `);
    startPulseCanvas('adminPulseCanvas', activeAlerts.length > 0);
    return;
  }

  // ------------------------------------------------------------------
  // 2. CARETAKER — DAILY CARE SHIFT WORKSPACE
  // ------------------------------------------------------------------
  if (user.role === 'CARETAKER') {
    const topHeader = document.getElementById('topHeader');
    if (topHeader) topHeader.classList.toggle('emergency-hot', activeAlerts.length > 0);

    const recentActivities = [
      ...(data.medicationLogs || []).slice(0, 3).map(l => ({
        title: `${l.medicine_name} marked ${l.status} for ${l.resident_name || residentName(l.resident_id)}`,
        meta: `Logged by ${l.given_by_name || 'Staff'} at ${(l.actual_time || '').slice(0, 5)}`,
        level: l.status === 'TAKEN' ? 'low' : 'medium'
      })),
      ...(data.readings || []).slice(0, 2).map(r => ({
        title: `Vitals recorded for ${r.resident_name || residentName(r.resident_id)}`,
        meta: `${r.blood_pressure ? `BP ${r.blood_pressure} ` : ''}${r.spo2 ? `SpO2 ${r.spo2}% ` : ''}· ${fmtTime(r.recorded_at)}`,
        level: analyzeVitalFlags(r).length ? 'high' : 'low'
      }))
    ];

    mount(`
      ${header('Daily Care Shift Workspace', `Active Caretaker: ${escapeHtml(user.name)} — ${localDateStr()}`, `
        <button type="button" class="btn btn-secondary btn-sm" data-open-view="recordreading">+ Record Vitals</button>
        <button type="button" class="btn btn-danger-solid btn-sm" data-open-view="emergency">&#9888; Emergency Alert</button>
      `)}

      <div class="shift-strip">
        <div>
          <span class="ec-idx-tag teal" style="margin-bottom:6px;">SHIFT FOCUS</span>
          <div class="shift-strip-title">${pending.length ? `Next Care Task: ${pending.length} Medication Dose${pending.length > 1 ? 's' : ''} Pending Today` : 'All Scheduled Doses Are Completed'}</div>
          <div class="shift-strip-sub">${taken} administered, ${missed} missed/skipped across ${residents.length} resident(s) under care.</div>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-primary btn-sm" data-open-view="administer">Open Full Schedule</button>
          <button type="button" class="btn btn-outline btn-sm" data-open-view="recordreading">Enter Health Reading</button>
        </div>
      </div>

      <div class="ec-shift-counters" aria-label="Shift counters">
        <div class="ec-counter-cell">
          <div class="ec-counter-label">Pending Doses</div>
          <div class="ec-counter-num ${pending.length ? 'warn' : 'ok'}">${pending.length}</div>
          <div class="ec-counter-sub">Ready for administration</div>
        </div>
        <div class="ec-counter-cell">
          <div class="ec-counter-label">Administered Today</div>
          <div class="ec-counter-num ok">${taken}</div>
          <div class="ec-counter-sub">Confirmed as taken</div>
        </div>
        <div class="ec-counter-cell">
          <div class="ec-counter-label">Missed / Skipped</div>
          <div class="ec-counter-num ${missed ? 'warn' : ''}">${missed}</div>
          <div class="ec-counter-sub">Escalated to clinicians</div>
        </div>
        <div class="ec-counter-cell">
          <div class="ec-counter-label">Active Emergencies</div>
          <div class="ec-counter-num ${activeAlerts.length ? 'bad' : 'ok'}">${activeAlerts.length}</div>
          <div class="ec-counter-sub">${residents.length} resident(s) on floor</div>
        </div>
      </div>

      <div class="grid-asym">
        <div class="panel">
          <div class="panel-head">
            <h3>Medication Administration Queue <span class="sub">(${pending.length} pending)</span></h3>
            <button type="button" class="btn btn-outline btn-sm" data-open-view="administer">Full schedule (${schedule.length})</button>
          </div>
          ${renderDoseQueueCards(pending.length ? pending.slice(0, 6) : schedule.slice(0, 6))}
        </div>
        <div class="panel">
          <div class="panel-head">
            <h3>Reminders &amp; Recent Care Activity</h3>
            <button type="button" class="btn btn-outline btn-sm" data-open-view="notifications">Alerts (${unreadCount})</button>
          </div>
          ${recentActivities.length
            ? `<div class="timeline">${recentActivities.map(a => `
                <div class="timeline-item ${a.level}">
                  <span class="timeline-dot" aria-hidden="true"></span>
                  <div>
                    <div style="font-size:13px;font-weight:600;color:var(--ink);">${escapeHtml(a.title)}</div>
                    <div class="help-text">${escapeHtml(a.meta)}</div>
                  </div>
                </div>`).join('')}</div>`
            : `<div class="empty-state">No recent care activities logged today yet.</div>`}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>Resident Care Profiles &amp; Allergy Warnings <span class="sub">(${residents.length})</span></h3>
          <button type="button" class="btn btn-outline btn-sm" data-open-view="residents">All Residents</button>
        </div>
        ${renderResidentCardsGrid(residents.slice(0, 6), false)}
      </div>
    `);
    return;
  }

  // ------------------------------------------------------------------
  // 3. DOCTOR — CLINICAL TELEMETRY & DIAGNOSTIC WORKSPACE
  // ------------------------------------------------------------------
  const recentReadings = data.readings || [];
  const flaggedReadings = recentReadings.filter(r => analyzeVitalFlags(r).length > 0);
  const topHeader = document.getElementById('topHeader');
  if (topHeader) topHeader.classList.toggle('emergency-hot', activeAlerts.length > 0);

  mount(`
    ${header('Clinical Overview', `Attending Physician: ${escapeHtml(/^dr\.?\s/i.test(user.name) ? user.name : `Dr. ${user.name}`)}`, `
      <button type="button" class="btn btn-secondary btn-sm" data-open-view="history">Patient History</button>
      <button type="button" class="btn btn-primary btn-sm" data-open-view="prescribe">+ Prescribe Medication</button>
    `)}

    ${activeAlerts.length ? `
      <div class="urgent-strip">
        <div>
          <div class="urgent-strip-title">${activeAlerts.length} Urgent Patient Emergency${activeAlerts.length > 1 ? ' Alerts' : ' Alert'} Active</div>
          <div class="urgent-strip-sub">${escapeHtml(activeAlerts[0].emergency_type)} — ${escapeHtml(activeAlerts[0].resident_name)} (Room ${escapeHtml(activeAlerts[0].room_number || 'N/A')})</div>
        </div>
        <button type="button" class="btn btn-danger-solid btn-sm" data-open-view="emergency">Respond / Resolve</button>
      </div>
    ` : ''}

    <section class="ec-clinical-stage" aria-label="Physician Telemetry Stage">
      <div class="ec-clinical-head">
        <div>
          <span class="ec-idx-tag ${activeAlerts.length || flaggedReadings.length ? '' : 'teal'}">CLINICAL TELEMETRY STAGE</span>
          <div class="mono" style="font-size:12px;color:#B0C0BE;margin-top:8px;">
            Patients: <b style="color:#fff;">${residents.length}</b> &middot;
            Active Rx: <b style="color:#fff;">${data.medications.length}</b> &middot;
            Flagged Vitals: <b style="color:${flaggedReadings.length ? '#F27474' : '#47C7B8'};">${flaggedReadings.length}</b> &middot;
            Unread Alerts: <b style="color:${unreadCount ? '#F27474' : '#47C7B8'};">${unreadCount}</b>
          </div>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline btn-sm" style="background:transparent;color:#F4F2EC;border-color:rgba(255,255,255,0.26);" data-open-view="readings">Full Vital Trends</button>
        </div>
      </div>

      <div class="ec-ecg-banner">
        <div>
          <div class="mono" style="font-size:10.5px;letter-spacing:0.08em;color:#8FA3A0;text-transform:uppercase;">Ward Telemetry Rhythm</div>
          <div style="font-size:13.5px;font-weight:700;color:#F4F2EC;margin-top:2px;">
            ${flaggedReadings.length ? `${flaggedReadings.length} Abnormal Vital Reading(s) Flagged for Physician Review` : `All ${recentReadings.length} Recorded Vitals Within Normal Clinical Bounds`}
          </div>
        </div>
        <canvas id="doctorEcgCanvas" width="320" height="46" aria-hidden="true"></canvas>
      </div>

      <div class="ec-dark-panel-grid">
        <div class="ec-dark-subpanel">
          <div class="panel-head">
            <h3>Recent Vitals &amp; Critical Indicators</h3>
            <button type="button" class="btn btn-outline btn-xs" style="background:transparent;color:#F4F2EC;border-color:rgba(255,255,255,0.26);" data-open-view="readings">Trends &amp; Charts</button>
          </div>
          ${compactVitalsSummaryTable(recentReadings.slice(0, 5))}
        </div>
        <div class="ec-dark-subpanel">
          <div class="panel-head">
            <h3>Urgent Patient Alerts</h3>
            <button type="button" class="btn btn-outline btn-xs" style="background:transparent;color:#F4F2EC;border-color:rgba(255,255,255,0.26);" data-open-view="notifications">All Alerts (${notifications.length})</button>
          </div>
          ${notificationsTimeline(notifications.slice(0, 5))}
        </div>
      </div>
    </section>

    <div class="grid-2">
      ${overviewPanel('Active Prescriptions', 'prescribe', data.medications.length, overviewPrescriptions(data.medications.slice(0, 5)))}
      ${overviewPanel('Recent Medical History', 'history', data.history.length, historyTable(data.history.slice(0, 5)))}
    </div>
  `);
  startPulseCanvas('doctorEcgCanvas', flaggedReadings.length > 0 || activeAlerts.length > 0);
}

function renderDoseQueueCards(list) {
  if (!list.length) {
    return `<div class="empty-state">No scheduled medications pending for today. Prescriptions added by doctors will appear here.</div>`;
  }
  return `<div class="dose-list">${list.map(s => `
    <div class="dose-card">
      <div class="dose-card-main">
        <div class="dose-card-top">
          <span class="dose-time-pill">${escapeHtml((s.scheduled_time || '').slice(0, 5))}</span>
          <span class="dose-card-title">${escapeHtml(s.medicine_name)} · ${escapeHtml(s.dosage)}</span>
          <span class="room-pill">Room ${escapeHtml(s.room_number || '—')}</span>
          <span class="badge badge-${s.status.toLowerCase()}">${escapeHtml(s.status)}</span>
        </div>
        <div class="dose-card-meta">
          <b>${escapeHtml(s.resident_name || residentName(s.resident_id))}</b> · ${escapeHtml(s.dose_quantity || '1 Dose')} · ${escapeHtml(s.before_after_food || 'Not Applicable')}
        </div>
        ${s.special_instructions ? `<div class="dose-card-instr">${escapeHtml(s.special_instructions)}</div>` : ''}
      </div>
      <div class="dose-card-actions">
        ${s.status === 'PENDING' ? `
          <button type="button" class="btn btn-primary btn-sm" data-med-action="log" data-med-id="${s.medication_id}" data-res-id="${s.resident_id}" data-sched-time="${escapeHtml(s.scheduled_time)}" data-status="TAKEN">✓ Taken</button>
          <button type="button" class="btn btn-outline btn-sm" data-med-action="log" data-med-id="${s.medication_id}" data-res-id="${s.resident_id}" data-sched-time="${escapeHtml(s.scheduled_time)}" data-status="MISSED">Missed</button>
          <button type="button" class="btn btn-danger btn-sm" data-med-action="skip" data-med-id="${s.medication_id}" data-res-id="${s.resident_id}" data-sched-time="${escapeHtml(s.scheduled_time)}">Skip</button>
        ` : `<span class="help-text">Logged by <b>${escapeHtml(s.given_by_name || 'Staff')}</b> at ${escapeHtml((s.actual_time || '').slice(0, 5))}</span>`}
      </div>
    </div>`).join('')}</div>`;
}

function renderResidentCardsGrid(list, canManage) {
  if (!list.length) return `<div class="empty-state">No residents registered yet.</div>`;
  return `<div class="card-grid">${list.map(r => `
    <div class="profile-card">
      <div class="profile-card-head">
        <div class="avatar-circle">${initials(r.full_name)}</div>
        <div style="min-width:0;flex:1;">
          <div class="profile-card-name">${escapeHtml(r.full_name)}</div>
          <div class="profile-card-sub">${r.age} yrs · ${escapeHtml(r.gender)} · <span class="room-pill">Room ${escapeHtml(r.room_number)}</span></div>
        </div>
      </div>
      ${hasAllergyWarning(r)
        ? `<div class="allergy-alert-box">Allergy Warning: ${escapeHtml(r.allergies)}</div>`
        : `<div class="help-text">Allergies: None known</div>`}
      <div class="profile-card-meta">
        <div><b>Conditions:</b> ${escapeHtml(r.medical_conditions || 'None recorded')}</div>
        <div><b>Emergency Contact:</b> ${escapeHtml(r.emergency_contact || 'Not listed')}</div>
      </div>
      <div class="profile-card-foot">
        <button type="button" class="btn btn-secondary btn-xs" onclick="viewResident(${r.resident_id})">View Profile</button>
        ${canManage ? `<button type="button" class="btn btn-outline btn-xs" onclick="openEditResidentModal(${r.resident_id})">Edit</button>` : ''}
        ${canManage ? `<button type="button" class="btn btn-danger btn-xs" onclick="deleteResident(${r.resident_id})">Delete</button>` : ''}
      </div>
    </div>
  `).join('')}</div>`;
}

function notificationsTimeline(list) {
  if (!list.length) return `<div class="empty-state">No alerts or notifications at this time.</div>`;
  return `<div class="timeline">${list.map(n => `
    <div class="timeline-item ${n.severity === 'HIGH' ? 'high' : 'medium'} ${n.is_read ? 'resolved' : ''}">
      <span class="timeline-dot" aria-hidden="true"></span>
      <div style="flex:1;min-width:0;">
        <div style="font-size:13px;font-weight:600;color:var(--ink);">${escapeHtml(n.message)}</div>
        <div class="help-text">${escapeHtml((n.type || '').replace(/_/g, ' '))} &middot; ${fmtTime(n.created_at)}</div>
      </div>
      <span class="badge badge-${n.is_read ? 'resolved' : n.severity === 'HIGH' ? 'high' : 'medium'}">${n.is_read ? 'Read' : 'Unread'}</span>
    </div>`).join('')}</div>`;
}

function overviewPanel(title, view, count, content, shown = 5) {
  const visibleCount = Math.min(count, shown);
  const moreRecords = count > visibleCount
    ? `<div class="help-text" style="margin-top:8px;">Showing ${visibleCount} of ${count} records. Select “View all” for the complete list.</div>`
    : '';
  return `<div class="panel">
    <div class="panel-head">
      <h3>${escapeHtml(title)} <span class="sub">(${count})</span></h3>
      <button type="button" class="btn btn-outline btn-sm" data-open-view="${view}">View all</button>
    </div>
    ${content}${moreRecords}
  </div>`;
}

function overviewResidentsTable(residents) {
  if (!residents.length) return `<div class="empty-state">No residents registered yet.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Resident</th><th>Room</th><th>Conditions</th><th>Allergies</th></tr></thead>
    <tbody>${residents.map(r => `<tr>
      <td><b>${escapeHtml(r.full_name)}</b><div class="help-text">${escapeHtml(r.age)} yrs · ${escapeHtml(r.gender)}</div></td>
      <td><span class="room-pill">${escapeHtml(r.room_number)}</span></td>
      <td>${escapeHtml(r.medical_conditions || '—')}</td>
      <td>${hasAllergyWarning(r) ? `<span class="badge badge-allergy">${escapeHtml(r.allergies)}</span>` : '<span class="help-text">None known</span>'}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function overviewPrescriptions(medications) {
  if (!medications.length) return `<div class="empty-state">No prescriptions on record.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Resident</th><th>Medicine</th><th>Dosage</th><th>Time</th><th>Dates</th></tr></thead>
    <tbody>${medications.map(m => `<tr>
      <td><b>${escapeHtml(residentName(m.resident_id))}</b></td>
      <td><b>${escapeHtml(m.medicine_name)}</b><div class="help-text">${escapeHtml(m.prescription_purpose || m.special_instructions || '')}</div></td>
      <td>${escapeHtml(m.dosage)} (${escapeHtml(m.dose_quantity || '1 Dose')})</td>
      <td class="mono">${escapeHtml((m.scheduled_time || '').slice(0, 5))}</td>
      <td class="mono">${fmtDate(m.start_date)}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function overviewStaff(staff) {
  if (!staff.length) return `<div class="empty-state">No staff accounts on record.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Member</th><th>Role</th><th>Status</th></tr></thead>
    <tbody>${staff.map(s => `<tr>
      <td><b>${escapeHtml(s.name)}</b><div class="help-text mono">${escapeHtml(s.email || '—')}</div></td>
      <td><span class="badge badge-role">${escapeHtml(ROLE_LABEL[s.role] || s.role)}</span></td>
      <td>${s.status === 'ACTIVE' ? '<span class="badge badge-taken">Active</span>' : '<span class="badge badge-missed">Inactive</span>'}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

/* ================= RESIDENTS DIRECTORY ================= */
async function renderResidents() {
  const residents = await loadResidents();
  const canManage = user.role === 'ADMINISTRATOR';
  mount(`
    ${header('Resident Directory', `${residents.length} resident(s) on record`, canManage ? `<button type="button" class="btn btn-primary btn-sm" id="addResidentBtn">+ Add Resident</button>` : '')}
    <div class="panel">
      <div class="panel-head">
        <h3>Residents <span class="sub" id="resCountLbl">(${residents.length})</span></h3>
        <div class="toolbar">
          <input id="residentSearch" class="search-input" type="search" placeholder="Search name, room, condition…" aria-label="Search residents">
          <select id="residentAllergyFilter" class="filter-select" aria-label="Filter by allergy">
            <option value="">All Residents</option>
            <option value="ALLERGY">With Allergies Only</option>
          </select>
          <div class="pill-tabs" id="resLayoutTabs">
            <button type="button" class="pill-tab active" data-layout="cards">Cards</button>
            <button type="button" class="pill-tab" data-layout="table">Table</button>
          </div>
        </div>
      </div>
      <div id="residentHost"></div>
    </div>
  `);

  let layoutMode = 'cards';
  let currentList = residents;

  function renderHost() {
    const filterAllergy = document.getElementById('residentAllergyFilter').value;
    const filtered = filterAllergy === 'ALLERGY' ? currentList.filter(hasAllergyWarning) : currentList;
    document.getElementById('resCountLbl').textContent = `(${filtered.length})`;
    if (layoutMode === 'cards') {
      document.getElementById('residentHost').innerHTML = renderResidentCardsGrid(filtered, canManage);
    } else {
      document.getElementById('residentHost').innerHTML = filtered.length ? `
        <div class="table-wrap"><table>
          <thead><tr><th>ID</th><th>Name</th><th>Age / Gender</th><th>Room</th><th>Conditions</th><th>Allergies</th><th style="min-width:170px;">Actions</th></tr></thead>
          <tbody>${filtered.map(p => `
            <tr>
              <td class="mono" style="color:var(--muted);">#${p.resident_id}</td>
              <td><b>${escapeHtml(p.full_name)}</b></td>
              <td>${p.age} yrs &middot; ${escapeHtml(p.gender)}</td>
              <td><span class="room-pill">${escapeHtml(p.room_number)}</span></td>
              <td>${escapeHtml(p.medical_conditions || '—')}</td>
              <td>${hasAllergyWarning(p) ? `<span class="badge badge-allergy">${escapeHtml(p.allergies)}</span>` : '<span class="help-text">None known</span>'}</td>
              <td><div class="action-btns">
                <button type="button" class="btn btn-secondary btn-xs" onclick="viewResident(${p.resident_id})">View</button>
                ${canManage ? `<button type="button" class="btn btn-outline btn-xs" onclick="openEditResidentModal(${p.resident_id})">Edit</button><button type="button" class="btn btn-danger btn-xs" onclick="deleteResident(${p.resident_id})">Delete</button>` : ''}
              </div></td>
            </tr>`).join('')}</tbody>
        </table></div>` : `<div class="empty-state">No matching residents found.</div>`;
    }
  }

  renderHost();
  document.getElementById('residentSearch').addEventListener('input', debounce(async (e) => {
    try {
      const host = document.getElementById('residentHost');
      if (!host) return;
      currentList = await API.residents.list(e.target.value.trim());
      if (!document.getElementById('residentHost')) return;
      renderHost();
    } catch (err) { toast(err.message, true); }
  }, 220));
  document.getElementById('residentAllergyFilter').addEventListener('change', renderHost);
  document.getElementById('resLayoutTabs').addEventListener('click', e => {
    const btn = e.target.closest('.pill-tab');
    if (!btn) return;
    layoutMode = btn.dataset.layout;
    document.querySelectorAll('#resLayoutTabs .pill-tab').forEach(b => b.classList.toggle('active', b === btn));
    renderHost();
  });
  if (canManage) document.getElementById('addResidentBtn').addEventListener('click', openAddResidentModal);
}

async function viewResident(id) {
  try {
    const r = await API.residents.get(id);
    const canManage = user.role === 'ADMINISTRATOR';
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <h3 style="margin:0;">Resident Medical Profile</h3>
        <span class="badge badge-role">ID #${r.resident_id}</span>
      </div>
      <div class="detail-card">
        <div class="detail-grid">
          <div><div class="detail-label">Full Name</div><div class="detail-val">${escapeHtml(r.full_name)}</div></div>
          <div><div class="detail-label">Room Number</div><div class="detail-val"><span class="room-pill">${escapeHtml(r.room_number)}</span></div></div>
          <div><div class="detail-label">Age &amp; Gender</div><div class="detail-val">${r.age} yrs (${escapeHtml(r.gender)})</div></div>
          <div><div class="detail-label">Blood Group</div><div class="detail-val mono">${escapeHtml(r.blood_group || 'Not recorded')}</div></div>
          <div class="full"><div class="detail-label">Emergency Contact</div><div class="detail-val">${escapeHtml(r.emergency_contact || 'None recorded')}</div></div>
        </div>
      </div>
      <div class="detail-card">
        <div class="detail-label">Medical Conditions</div>
        <div class="detail-val" style="margin-bottom:10px;">${escapeHtml(r.medical_conditions || 'None recorded')}</div>
        <div class="detail-label">Allergies</div>
        <div class="detail-val" style="margin-bottom:10px;">${hasAllergyWarning(r) ? `<span class="badge badge-allergy">${escapeHtml(r.allergies)}</span>` : 'None known'}</div>
        <div class="detail-label">Previous Medical History</div>
        <div class="detail-val" style="margin-bottom:10px;">${escapeHtml(r.previous_medical_history || 'None recorded')}</div>
        <div class="detail-label">Current Health Notes</div>
        <div class="detail-val">${escapeHtml(r.health_notes || 'None recorded')}</div>
      </div>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
        ${canManage ? `<button type="button" class="btn btn-primary" onclick="openEditResidentModal(${r.resident_id})">Edit Resident</button>` : ''}
        <button type="button" class="btn btn-outline" onclick="closeModal()">Close</button>
      </div>
    `, true);
  } catch (err) { toast(err.message, true); }
}

async function openEditResidentModal(id) {
  try {
    const r = await API.residents.get(id);
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <h3 style="margin:0;">Edit Resident</h3>
        <span class="badge badge-role">ID #${r.resident_id}</span>
      </div>
      <form id="editResidentForm">
        <div class="form-grid">
          <div class="field full"><label>Full Name *</label><input required id="epf_name" value="${escapeHtml(r.full_name)}"></div>
          <div class="field"><label>Age *</label><input required type="number" min="1" max="130" id="epf_age" value="${r.age}"></div>
          <div class="field"><label>Room Number *</label><input required id="epf_room" value="${escapeHtml(r.room_number)}"></div>
          <div class="field"><label>Gender *</label>
            <select id="epf_gender">
              <option ${r.gender === 'Female' ? 'selected' : ''}>Female</option>
              <option ${r.gender === 'Male' ? 'selected' : ''}>Male</option>
              <option ${r.gender === 'Other' ? 'selected' : ''}>Other</option>
            </select>
          </div>
          <div class="field"><label>Blood Group</label><input id="epf_blood" value="${escapeHtml(r.blood_group || '')}"></div>
          <div class="field full"><label>Emergency Contact</label><input id="epf_contact" value="${escapeHtml(r.emergency_contact || '')}"></div>
          <div class="field full"><label>Medical Conditions</label><input id="epf_conditions" value="${escapeHtml(r.medical_conditions || '')}"></div>
          <div class="field full"><label>Allergies</label><input id="epf_allergies" value="${escapeHtml(r.allergies || '')}"></div>
          <div class="field full"><label>Previous Medical History</label><input id="epf_history" value="${escapeHtml(r.previous_medical_history || '')}"></div>
          <div class="field full"><label>Current Health Notes</label><input id="epf_notes" value="${escapeHtml(r.health_notes || '')}"></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:16px;">
          <button type="submit" class="btn btn-primary">Update Resident</button>
          <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        </div>
      </form>
    `, true);

    document.getElementById('editResidentForm').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await API.residents.update(id, {
          full_name: document.getElementById('epf_name').value.trim(),
          age: Number(document.getElementById('epf_age').value),
          room_number: document.getElementById('epf_room').value.trim(),
          gender: document.getElementById('epf_gender').value,
          blood_group: document.getElementById('epf_blood').value.trim(),
          emergency_contact: document.getElementById('epf_contact').value.trim(),
          medical_conditions: document.getElementById('epf_conditions').value.trim() || 'None recorded',
          allergies: document.getElementById('epf_allergies').value.trim() || 'None known',
          previous_medical_history: document.getElementById('epf_history').value.trim(),
          health_notes: document.getElementById('epf_notes').value.trim(),
        });
        closeModal();
        toast('Resident updated successfully');
        renderResidents();
      } catch (err) { toast(err.message, true); }
    });
  } catch (err) { toast(err.message, true); }
}

function openAddResidentModal() {
  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
      <h3 style="margin:0;">Add Resident</h3>
      <span class="badge badge-role">New Enrollment</span>
    </div>
    <form id="residentForm">
      <div class="form-grid">
        <div class="field full"><label>Full Name *</label><input required id="pf_name" placeholder="Enter resident full name"></div>
        <div class="field"><label>Age *</label><input required type="number" min="1" max="130" id="pf_age" placeholder="e.g. 78"></div>
        <div class="field"><label>Room Number *</label><input required id="pf_room" placeholder="e.g. A-105"></div>
        <div class="field"><label>Gender *</label>
          <select id="pf_gender"><option>Female</option><option>Male</option><option>Other</option></select>
        </div>
        <div class="field"><label>Blood Group</label><input id="pf_blood" placeholder="e.g. B+, O+, AB-"></div>
        <div class="field full"><label>Emergency Contact</label><input id="pf_contact" placeholder="Name, relation &amp; phone number"></div>
        <div class="field full"><label>Medical Conditions</label><input id="pf_conditions" placeholder="e.g. Hypertension, Type 2 Diabetes"></div>
        <div class="field full"><label>Allergies</label><input id="pf_allergies" placeholder="e.g. Penicillin, Sulfa, None known"></div>
        <div class="field full"><label>Previous Medical History</label><input id="pf_history" placeholder="Previous surgeries, hospitalizations"></div>
        <div class="field full"><label>Current Health Notes</label><input id="pf_notes" placeholder="Dietary restrictions, mobility aids"></div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="submit" class="btn btn-primary">Save Resident</button>
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      </div>
    </form>
  `, true);

  document.getElementById('residentForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await API.residents.create({
        full_name: document.getElementById('pf_name').value.trim(),
        age: Number(document.getElementById('pf_age').value),
        room_number: document.getElementById('pf_room').value.trim(),
        gender: document.getElementById('pf_gender').value,
        blood_group: document.getElementById('pf_blood').value.trim(),
        emergency_contact: document.getElementById('pf_contact').value.trim(),
        medical_conditions: document.getElementById('pf_conditions').value.trim() || 'None recorded',
        allergies: document.getElementById('pf_allergies').value.trim() || 'None known',
        previous_medical_history: document.getElementById('pf_history').value.trim(),
        health_notes: document.getElementById('pf_notes').value.trim(),
      });
      closeModal();
      toast('Resident registered successfully');
      renderResidents();
    } catch (err) { toast(err.message, true); }
  });
}

function deleteResident(id) {
  const name = residentName(id);
  openConfirmModal(
    'Remove Resident Record',
    `Are you sure you want to permanently remove ${name} and all linked medication, vitals, history, and alert records?`,
    'Remove Resident',
    async () => {
      try { await API.residents.remove(id); toast('Resident removed'); renderResidents(); }
      catch (err) { toast(err.message, true); }
    }
  );
}

/* ================= STAFF DIRECTORY (admin) ================= */
let staffCache = [];
async function renderStaff() {
  const staff = await API.users.list();
  staffCache = staff;
  const admins = staff.filter(s => s.role === 'ADMINISTRATOR').length;
  const docs = staff.filter(s => s.role === 'DOCTOR').length;
  const cts = staff.filter(s => s.role === 'CARETAKER').length;
  const active = staff.filter(s => s.status === 'ACTIVE').length;

  mount(`
    ${header('Staff Directory', 'Manage facility personnel, clinical roles, and account access', `<button type="button" class="btn btn-primary btn-sm" id="addStaffBtn">+ Add Staff Account</button>`)}
    <div class="kpi-grid">
      ${kpiCard('Total Staff', staff.length, ICONS.staff, '', `${active} active accounts`)}
      ${kpiCard('Doctors', docs, ICONS.prescriptions, '', 'Prescribing clinicians')}
      ${kpiCard('Caretakers', cts, ICONS.administer, '', 'Bedside care team')}
      ${kpiCard('Administrators', admins, ICONS.residents, '', 'Facility operations')}
    </div>
    <div class="panel">
      <div class="panel-head">
        <h3>Team Directory <span class="sub" id="staffCountLbl">(${staff.length})</span></h3>
        <div class="toolbar">
          <input id="staffSearch" class="search-input" type="search" placeholder="Search name, email or mobile…">
          <select id="staffRoleFilter" class="filter-select" aria-label="Filter by role">
            <option value="">All Roles</option>
            <option value="ADMINISTRATOR">Administrator</option>
            <option value="DOCTOR">Doctor</option>
            <option value="CARETAKER">Caretaker</option>
          </select>
          <select id="staffStatusFilter" class="filter-select" aria-label="Filter by status">
            <option value="">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </select>
        </div>
      </div>
      <div id="staffCardsHost"></div>
    </div>
  `);

  function applyFilters() {
    const q = document.getElementById('staffSearch').value.trim().toLowerCase();
    const roleF = document.getElementById('staffRoleFilter').value;
    const statusF = document.getElementById('staffStatusFilter').value;
    const filtered = staffCache.filter(s => {
      if (roleF && s.role !== roleF) return false;
      if (statusF && s.status !== statusF) return false;
      if (q && !(`${s.name} ${s.email} ${s.mobile_number || ''}`).toLowerCase().includes(q)) return false;
      return true;
    });
    document.getElementById('staffCountLbl').textContent = `(${filtered.length})`;
    document.getElementById('staffCardsHost').innerHTML = filtered.length === 0
      ? '<div class="empty-state">No staff accounts match your filter criteria.</div>'
      : `<div class="card-grid">${filtered.map(s => `
        <div class="profile-card">
          <div class="profile-card-head">
            <div class="avatar-circle">${initials(s.name)}</div>
            <div style="min-width:0;flex:1;">
              <div class="profile-card-name">${escapeHtml(s.name)}</div>
              <div class="profile-card-sub" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px;">
                <span class="badge badge-role">${escapeHtml(ROLE_LABEL[s.role] || s.role)}</span>
                ${s.status === 'ACTIVE' ? '<span class="badge badge-taken">Active</span>' : '<span class="badge badge-missed">Inactive</span>'}
              </div>
            </div>
          </div>
          <div class="profile-card-meta">
            <div class="mono" style="font-size:12px;word-break:break-all;">${escapeHtml(s.email)}</div>
            <div class="mono" style="font-size:12px;">${escapeHtml(s.mobile_number || 'No mobile listed')}</div>
          </div>
          <div class="profile-card-foot">
            <button type="button" class="btn btn-outline btn-xs" onclick="openEditStaffModal(${s.user_id})">Edit Profile</button>
            ${s.user_id !== user.user_id ? `
              <button type="button" class="btn btn-secondary btn-xs" onclick="toggleStaffStatus(${Number(s.user_id)},'${escapeHtml(s.status)}')">${s.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</button>
              <button type="button" class="btn btn-danger btn-xs" onclick="deleteStaff(${Number(s.user_id)})">Remove</button>
            ` : '<span class="help-text">Current Session</span>'}
          </div>
        </div>
      `).join('')}</div>`;
  }

  applyFilters();
  document.getElementById('staffSearch').addEventListener('input', applyFilters);
  document.getElementById('staffRoleFilter').addEventListener('change', applyFilters);
  document.getElementById('staffStatusFilter').addEventListener('change', applyFilters);
  document.getElementById('addStaffBtn').addEventListener('click', openAddStaffModal);
}

function openAddStaffModal() {
  openModal(`
    <h3>Add Staff Account</h3>
    <form id="staffForm">
      <div class="field"><label>Full Name *</label><input required id="sf_name" placeholder="Enter full name"></div>
      <div class="field"><label>Email Address *</label><input required type="email" id="sf_email" placeholder="staff@facility.org"></div>
      <div class="field"><label>Mobile Number *</label><input required type="tel" id="sf_mobile" placeholder="10-15 digits or +countrycode (E.164)"></div>
      <div class="field"><label>Role *</label>
        <select id="sf_role">
          <option value="CARETAKER">Caretaker</option>
          <option value="DOCTOR">Doctor</option>
          <option value="ADMINISTRATOR">Administrator</option>
        </select>
      </div>
      <div class="field"><label>Password *</label>
        <div class="login-password">
          <input required type="password" id="sf_password" minlength="8" placeholder="Min 8 chars (A-z, 0-9, symbol)">
          <button type="button" id="toggleStaffPw" class="btn btn-outline btn-sm">Show</button>
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="submit" class="btn btn-primary">Create Account</button>
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      </div>
    </form>
  `);
  document.getElementById('toggleStaffPw').addEventListener('click', () => {
    const pw = document.getElementById('sf_password');
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    document.getElementById('toggleStaffPw').textContent = show ? 'Hide' : 'Show';
  });
  document.getElementById('staffForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const created = await API.users.create({
        name: document.getElementById('sf_name').value.trim(),
        email: document.getElementById('sf_email').value.trim(),
        mobile_number: document.getElementById('sf_mobile').value.trim(),
        password: document.getElementById('sf_password').value,
        role: document.getElementById('sf_role').value,
      });
      closeModal(); toast(created.warning || 'Staff account created successfully'); renderStaff();
    } catch (err) { toast(err.message, true); }
  });
}

function openEditStaffModal(id) {
  const s = staffCache.find(u => u.user_id === id);
  if (!s) return;
  const isSelf = s.user_id === user.user_id;
  openModal(`
    <h3>Edit Staff Profile</h3>
    <form id="editStaffForm">
      <div class="field"><label>Full Name *</label><input required id="esf_name" value="${escapeHtml(s.name)}"></div>
      <div class="field"><label>Email Address *</label><input required type="email" id="esf_email" value="${escapeHtml(s.email)}"></div>
      <div class="field"><label>Mobile Number *</label><input required type="tel" id="esf_mobile" value="${escapeHtml(s.mobile_number || '')}"></div>
      <div class="field"><label>Role *</label>
        <select id="esf_role" ${isSelf ? 'disabled' : ''}>
          <option value="ADMINISTRATOR" ${s.role === 'ADMINISTRATOR' ? 'selected' : ''}>Administrator</option>
          <option value="CARETAKER" ${s.role === 'CARETAKER' ? 'selected' : ''}>Caretaker</option>
          <option value="DOCTOR" ${s.role === 'DOCTOR' ? 'selected' : ''}>Doctor</option>
        </select>
        ${isSelf ? '<div class="help-text">Your own Administrator role cannot be changed here.</div>' : ''}
      </div>
      <div class="field"><label>Reset Password (optional)</label>
        <input type="password" id="esf_password" minlength="8" placeholder="Leave blank to keep existing (min 8 chars if changing)">
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="submit" class="btn btn-primary">Save Changes</button>
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      </div>
    </form>
  `);
  document.getElementById('editStaffForm').addEventListener('submit', async e => {
    e.preventDefault();
    const payload = {
      name: document.getElementById('esf_name').value.trim(),
      email: document.getElementById('esf_email').value.trim(),
      mobile_number: document.getElementById('esf_mobile').value.trim(),
    };
    if (!isSelf) payload.role = document.getElementById('esf_role').value;
    const newPw = document.getElementById('esf_password').value;
    if (newPw) payload.password = newPw;
    try {
      await API.users.update(id, payload);
      closeModal(); toast('Staff profile updated'); renderStaff();
    } catch (err) { toast(err.message, true); }
  });
}

async function toggleStaffStatus(id, currentStatus) {
  try {
    await API.users.update(id, { status: currentStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' });
    toast('Account status updated');
    renderStaff();
  } catch (err) { toast(err.message, true); }
}

function deleteStaff(id) {
  const s = staffCache.find(u => u.user_id === id);
  openConfirmModal(
    'Remove Staff Account',
    `Remove ${s ? s.name : 'this staff member'} from the directory? Active sessions will be invalidated.`,
    'Remove Account',
    async () => {
      try { await API.users.remove(id); toast('Account removed'); renderStaff(); }
      catch (err) { toast(err.message, true); }
    }
  );
}

/* ================= ADMINISTER MEDICATION (caretaker) ================= */
async function renderAdminister() {
  await loadResidents();
  const schedule = await API.medicationLogs.todaySchedule();
  mount(`
    ${header('Medication Schedule', "Today's medication queue — mark every dose Taken, Missed, or Skipped")}
    <div class="panel">
      <div class="panel-head">
        <div class="pill-tabs" id="schedTabs">
          <button type="button" class="pill-tab active" data-filter="ALL">All (${schedule.length})</button>
          <button type="button" class="pill-tab" data-filter="PENDING">Pending (${schedule.filter(s => s.status === 'PENDING').length})</button>
          <button type="button" class="pill-tab" data-filter="TAKEN">Taken (${schedule.filter(s => s.status === 'TAKEN').length})</button>
          <button type="button" class="pill-tab" data-filter="OTHER">Missed / Skipped (${schedule.filter(s => s.status === 'MISSED' || s.status === 'SKIPPED').length})</button>
        </div>
        <div class="toolbar">
          <input id="schedSearch" class="search-input" type="search" placeholder="Search resident or medicine…">
        </div>
      </div>
      <div id="schedTableHost">${renderDoseQueueCards(schedule)}</div>
    </div>
  `);

  let activeFilter = 'ALL';
  function refreshTable() {
    const q = document.getElementById('schedSearch').value.trim().toLowerCase();
    const filtered = schedule.filter(s => {
      if (activeFilter === 'PENDING' && s.status !== 'PENDING') return false;
      if (activeFilter === 'TAKEN' && s.status !== 'TAKEN') return false;
      if (activeFilter === 'OTHER' && s.status !== 'MISSED' && s.status !== 'SKIPPED') return false;
      if (q && !(`${s.resident_name || residentName(s.resident_id)} ${s.medicine_name} ${s.room_number || ''}`).toLowerCase().includes(q)) return false;
      return true;
    });
    document.getElementById('schedTableHost').innerHTML = renderDoseQueueCards(filtered);
  }

  document.getElementById('schedTabs').addEventListener('click', e => {
    const btn = e.target.closest('.pill-tab');
    if (!btn) return;
    activeFilter = btn.dataset.filter;
    document.querySelectorAll('#schedTabs .pill-tab').forEach(b => b.classList.toggle('active', b === btn));
    refreshTable();
  });
  document.getElementById('schedSearch').addEventListener('input', refreshTable);
}

async function logDose(medication_id, resident_id, scheduled_time, status, skip_reason) {
  try {
    await API.medicationLogs.create({ medication_id, resident_id, scheduled_time, status, skip_reason });
    toast(`Dose recorded as ${status}`);
    updateUnreadCount();
    if (currentView === 'overview') renderOverview();
    else renderAdminister();
  } catch (err) { toast(err.message, true); }
}

function openSkipModal(medication_id, resident_id, scheduled_time) {
  openModal(`
    <h3>Skip Reason Required</h3>
    <form id="skipForm">
      <div class="field"><label>Select clinical reason *</label>
        <select id="skipReason">
          <option>Resident refused medication</option>
          <option>Resident sleeping / resting</option>
          <option>Resident unavailable / away with family</option>
          <option>Doctor instruction to withhold dose</option>
          <option>Resident experiencing nausea / fasting</option>
          <option>Other clinical reason</option>
        </select>
      </div>
      <div class="field"><label>Additional Details (optional)</label>
        <input id="skipNotes" placeholder="e.g. resident requested dose later">
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="submit" class="btn btn-danger-solid">Confirm Skip</button>
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      </div>
    </form>
  `);
  document.getElementById('skipForm').addEventListener('submit', e => {
    e.preventDefault();
    const reason = document.getElementById('skipReason').value;
    const notes = document.getElementById('skipNotes').value.trim();
    const fullReason = notes ? `${reason} (${notes})` : reason;
    closeModal();
    logDose(medication_id, resident_id, scheduled_time, 'SKIPPED', fullReason);
  });
}

/* ================= RECORD HEALTH READING (caretaker) ================= */
async function renderRecordReading() {
  const residents = await loadResidents();
  const hasResidents = residents.length > 0;
  mount(`
    ${header('Record Health Reading', 'Vitals are screened automatically and flagged to doctors if outside normal ranges')}
    <div class="panel">
      ${!hasResidents ? `<div class="empty-state">No residents registered yet. Please ask an Administrator to register a resident before recording vitals.</div>` : `
      <div class="field" style="max-width:380px;"><label>Select Resident *</label>
        <select id="rr_patient">${residents.map(p => `<option value="${p.resident_id}">${escapeHtml(p.full_name)} (Room ${escapeHtml(p.room_number)})</option>`).join('')}</select>
      </div>
      <div class="form-grid cols-3">
        <div class="field"><label>Blood Pressure (mmHg)</label><input id="rr_bp" placeholder="e.g. 120/80"><div class="vital-hint">Normal: 90/60 – 139/89</div></div>
        <div class="field"><label>Heart Rate (bpm)</label><input id="rr_hr" type="number" placeholder="e.g. 72"><div class="vital-hint">Normal: 55 – 100 bpm</div></div>
        <div class="field"><label>Oxygen SpO2 (%)</label><input id="rr_spo2" type="number" min="30" max="100" placeholder="e.g. 98"><div class="vital-hint">Normal: 94% – 100%</div></div>
        <div class="field"><label>Blood Sugar (mg/dL)</label><input id="rr_sugar" type="number" step="0.1" placeholder="e.g. 110"><div class="vital-hint">Normal: 70 – 179 mg/dL</div></div>
        <div class="field"><label>Temperature (°F)</label><input id="rr_temp" type="number" step="0.1" placeholder="e.g. 98.6"><div class="vital-hint">Normal: 95.0 – 100.3 °F</div></div>
        <div class="field"><label>Weight (kg)</label><input id="rr_weight" type="number" step="0.1" placeholder="e.g. 64"></div>
      </div>
      <div class="field full"><label>Clinical Notes</label><input id="rr_notes" placeholder="Optional observations on symptoms, posture, or comfort"></div>
      <button type="button" class="btn btn-primary" id="rr_submit" style="margin-top:8px;">Save Vital Reading</button>
      `}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Recent Readings for Selected Resident</h3></div>
      <div id="rr_recent"></div>
    </div>
  `);

  if (hasResidents) {
    async function refreshRecent() {
      const patientEl = document.getElementById('rr_patient');
      const recentHost = document.getElementById('rr_recent');
      if (!patientEl || !recentHost) return;
      const pid = patientEl.value;
      if (!pid) {
        recentHost.innerHTML = '<div class="empty-state">No resident selected.</div>';
        return;
      }
      try {
        const list = await API.healthReadings.list(pid);
        const targetHost = document.getElementById('rr_recent');
        if (targetHost) targetHost.innerHTML = readingsTable(list.slice(0, 10));
      } catch (err) {
        const targetHost = document.getElementById('rr_recent');
        if (targetHost) targetHost.innerHTML = `<div class="err-msg" style="display:block;">${escapeHtml(err.message)}</div>`;
      }
    }
    document.getElementById('rr_patient').addEventListener('change', refreshRecent);
    refreshRecent();

    document.getElementById('rr_submit').addEventListener('click', async () => {
      const body = {
        resident_id: document.getElementById('rr_patient').value,
        blood_pressure: document.getElementById('rr_bp').value.trim() || null,
        blood_sugar: document.getElementById('rr_sugar').value || null,
        heart_rate: document.getElementById('rr_hr').value || null,
        temperature: document.getElementById('rr_temp').value || null,
        weight: document.getElementById('rr_weight').value || null,
        spo2: document.getElementById('rr_spo2').value || null,
        notes: document.getElementById('rr_notes').value.trim() || null,
      };
      if (!body.blood_pressure && !body.blood_sugar && !body.heart_rate && !body.temperature && !body.weight && !body.spo2) {
        toast('Enter at least one vital reading value', true);
        return;
      }
      try {
        const result = await API.healthReadings.create(body);
        toast(result.message, Boolean(result.flags && result.flags.length));
        ['rr_bp', 'rr_sugar', 'rr_hr', 'rr_temp', 'rr_weight', 'rr_spo2', 'rr_notes'].forEach(id => document.getElementById(id).value = '');
        refreshRecent();
      } catch (err) { toast(err.message, true); }
    });
  }
}

/* ================= PRESCRIPTIONS MANAGEMENT (doctor / admin) ================= */
let medsCache = [];
async function renderPrescribe() {
  const residents = await loadResidents();
  const hasResidents = residents.length > 0;
  const todayStr = localDateStr(new Date());
  mount(`
    ${header('Prescriptions', "Create, update, and manage residents' active clinical prescriptions")}
    <div class="panel">
      <div class="panel-head"><h3>Create Prescription</h3></div>
      ${!hasResidents ? `<div class="empty-state">No residents registered yet. Please ask an Administrator to register a resident before prescribing medication.</div>` : `
      <div class="form-grid cols-3">
        <div class="field"><label>Resident *</label>
          <select id="rx_patient">${residents.map(p => `<option value="${p.resident_id}">${escapeHtml(p.full_name)} — Room ${escapeHtml(p.room_number)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Medicine Name *</label><input id="rx_name" placeholder="e.g. Paracetamol, Metformin" required></div>
        <div class="field"><label>Purpose / Indication</label><input id="rx_purpose" placeholder="e.g. Pain relief, Type 2 Diabetes"></div>
        <div class="field"><label>Dosage *</label><input id="rx_dosage" placeholder="e.g. 500mg, 10ml" required></div>
        <div class="field"><label>Dose Quantity</label><input id="rx_dose" placeholder="e.g. 1 Tablet, 2 Puffs"></div>
        <div class="field"><label>Frequency *</label>
          <select id="rx_freq">
            <option>Once daily</option>
            <option>Twice daily</option>
            <option>Three times daily</option>
            <option>Weekly</option>
            <option>As needed</option>
          </select>
        </div>
        <div class="field"><label>Scheduled Time *</label><input type="time" id="rx_time" value="09:00" required></div>
        <div class="field"><label>Food Timing</label>
          <select id="rx_food">
            <option>After Food</option>
            <option>Before Food</option>
            <option>With Food</option>
            <option>Not Applicable</option>
          </select>
        </div>
        <div class="field"><label>Start Date *</label><input type="date" id="rx_start" value="${todayStr}" required></div>
        <div class="field"><label>End Date (optional)</label><input type="date" id="rx_end"></div>
        <div class="field"><label>Prescription Date *</label><input type="date" id="rx_pdate" value="${todayStr}" required></div>
        <div class="field"><label>Prescribed By</label><input disabled value="${escapeHtml(user.name)} (${escapeHtml(ROLE_LABEL[user.role] || user.role)})" class="mono"></div>
        <div class="field full"><label>Medical / Administration Instructions</label><input id="rx_instructions" placeholder="e.g. Check blood pressure before giving; take with full glass of water"></div>
      </div>
      <button type="button" class="btn btn-primary" id="rx_submit" style="margin-top:8px;">+ Save Prescription</button>
      `}
    </div>
    <div class="panel">
      <div class="panel-head">
        <h3>Prescription Registry</h3>
        <div class="toolbar">
          <input id="rx_search" class="search-input" type="search" placeholder="Filter by medicine or resident…">
        </div>
      </div>
      <div id="rx_list"></div>
    </div>
  `);

  if (hasResidents) {
    async function refreshList() {
      try {
        medsCache = await API.medications.list();
        if (document.getElementById('rx_list')) applyMedFilter();
      } catch (err) { toast(err.message, true); }
    }
    function applyMedFilter() {
      const rxListEl = document.getElementById('rx_list');
      if (!rxListEl) return;
      const q = (document.getElementById('rx_search')?.value || '').trim().toLowerCase();
      const filtered = medsCache.filter(m => !q || (`${residentName(m.resident_id)} ${m.medicine_name} ${m.prescription_purpose || ''}`).toLowerCase().includes(q));
      rxListEl.innerHTML = prescriptionsTable(filtered);
    }
    document.getElementById('rx_search').addEventListener('input', applyMedFilter);
    refreshList();

    document.getElementById('rx_submit').addEventListener('click', async () => {
      const name = document.getElementById('rx_name').value.trim();
      const dosage = document.getElementById('rx_dosage').value.trim();
      if (!name || !dosage) { toast('Enter medicine name and dosage', true); return; }
      try {
        await API.medications.create({
          resident_id: document.getElementById('rx_patient').value,
          medicine_name: name,
          prescription_purpose: document.getElementById('rx_purpose').value.trim(),
          dosage,
          dose_quantity: document.getElementById('rx_dose').value.trim() || '1 Dose',
          frequency: document.getElementById('rx_freq').value,
          scheduled_time: document.getElementById('rx_time').value,
          before_after_food: document.getElementById('rx_food').value,
          start_date: document.getElementById('rx_start').value || todayStr,
          end_date: document.getElementById('rx_end').value || null,
          prescription_date: document.getElementById('rx_pdate').value || todayStr,
          special_instructions: document.getElementById('rx_instructions').value.trim(),
        });
        toast('Medication prescribed successfully');
        ['rx_name', 'rx_purpose', 'rx_dosage', 'rx_dose', 'rx_instructions'].forEach(id => document.getElementById(id).value = '');
        refreshList();
      } catch (err) { toast(err.message, true); }
    });
  }
}

function prescriptionsTable(meds) {
  if (!meds.length) return `<div class="empty-state">No prescriptions on record.</div>`;
  const canEdit = user.role === 'DOCTOR';
  const canRemove = user.role === 'DOCTOR' || user.role === 'ADMINISTRATOR';
  return `<div class="table-wrap"><table><thead><tr><th>Resident</th><th>Medicine &amp; Instructions</th><th>Dosage</th><th>Frequency</th><th>Time</th><th>Food</th><th>Start</th><th>End</th>${canRemove ? '<th style="min-width:140px;">Actions</th>' : ''}</tr></thead>
    <tbody>${meds.map(m => `<tr>
      <td><b>${escapeHtml(residentName(m.resident_id))}</b></td>
      <td><b>${escapeHtml(m.medicine_name)}</b>${m.prescription_purpose ? ` <span class="help-text">(${escapeHtml(m.prescription_purpose)})</span>` : ''}${m.special_instructions ? `<div class="help-text">${escapeHtml(m.special_instructions)}</div>` : ''}</td>
      <td>${escapeHtml(m.dosage)} (${escapeHtml(m.dose_quantity || '1 Dose')})</td>
      <td>${escapeHtml(m.frequency)}</td>
      <td class="mono">${escapeHtml((m.scheduled_time || '').slice(0, 5))}</td>
      <td>${escapeHtml(m.before_after_food || 'Not Applicable')}</td>
      <td class="mono">${fmtDate(m.start_date)}</td>
      <td class="mono">${m.end_date ? fmtDate(m.end_date) : 'Ongoing'}</td>
      ${canRemove ? `<td><div class="action-btns">${canEdit ? `<button type="button" class="btn btn-outline btn-xs" onclick="openEditMedicationModal(${m.medication_id})">Edit</button>` : ''}<button type="button" class="btn btn-danger btn-xs" onclick="removeMedication(${m.medication_id})">Remove</button></div></td>` : ''}
    </tr>`).join('')}</tbody></table></div>`;
}

function openEditMedicationModal(id) {
  const m = medsCache.find(item => item.medication_id === id);
  if (!m) return;
  openModal(`
    <h3>Edit Prescription — ${escapeHtml(m.medicine_name)}</h3>
    <form id="editMedForm">
      <div class="form-grid">
        <div class="field full"><label>Resident</label><input disabled value="${escapeHtml(residentName(m.resident_id))}"></div>
        <div class="field"><label>Medicine Name *</label><input required id="em_name" value="${escapeHtml(m.medicine_name)}"></div>
        <div class="field"><label>Purpose</label><input id="em_purpose" value="${escapeHtml(m.prescription_purpose || '')}"></div>
        <div class="field"><label>Dosage *</label><input required id="em_dosage" value="${escapeHtml(m.dosage)}"></div>
        <div class="field"><label>Dose Quantity</label><input id="em_qty" value="${escapeHtml(m.dose_quantity || '')}"></div>
        <div class="field"><label>Frequency *</label>
          <select id="em_freq">
            ${['Once daily', 'Twice daily', 'Three times daily', 'Weekly', 'As needed'].map(f => `<option ${m.frequency === f ? 'selected' : ''}>${f}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Scheduled Time *</label><input type="time" required id="em_time" value="${escapeHtml((m.scheduled_time || '').slice(0, 5))}"></div>
        <div class="field"><label>Food Timing</label>
          <select id="em_food">
            ${['After Food', 'Before Food', 'With Food', 'Not Applicable'].map(f => `<option ${m.before_after_food === f ? 'selected' : ''}>${f}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Start Date *</label><input type="date" required id="em_start" value="${escapeHtml((m.start_date || '').slice(0, 10))}"></div>
        <div class="field"><label>End Date</label><input type="date" id="em_end" value="${escapeHtml((m.end_date || '').slice(0, 10))}"></div>
        <div class="field full"><label>Special Instructions</label><input id="em_instr" value="${escapeHtml(m.special_instructions || '')}"></div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="submit" class="btn btn-primary">Save Prescription</button>
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      </div>
    </form>
  `, true);

  document.getElementById('editMedForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await API.medications.update(id, {
        medicine_name: document.getElementById('em_name').value.trim(),
        prescription_purpose: document.getElementById('em_purpose').value.trim(),
        dosage: document.getElementById('em_dosage').value.trim(),
        dose_quantity: document.getElementById('em_qty').value.trim(),
        frequency: document.getElementById('em_freq').value,
        scheduled_time: document.getElementById('em_time').value,
        before_after_food: document.getElementById('em_food').value,
        start_date: document.getElementById('em_start').value,
        end_date: document.getElementById('em_end').value || null,
        special_instructions: document.getElementById('em_instr').value.trim(),
      });
      closeModal();
      toast('Prescription updated');
      if (currentView === 'prescribe') renderPrescribe();
      else renderPrescriptions();
    } catch (err) { toast(err.message, true); }
  });
}

function removeMedication(id) {
  openConfirmModal(
    'Discontinue Prescription',
    'Remove this prescription from the resident schedule? Existing medication logs remain preserved.',
    'Remove Prescription',
    async () => {
      try {
        await API.medications.remove(id);
        toast('Prescription removed');
        if (currentView === 'prescribe') renderPrescribe();
        else if (currentView === 'prescriptions') renderPrescriptions();
      } catch (err) { toast(err.message, true); }
    }
  );
}

/* ================= PATIENT MEDICAL PROFILE & HISTORY ================= */
async function renderHistory() {
  const residents = await loadResidents();
  const canAddHistory = user.role === 'DOCTOR' || user.role === 'ADMINISTRATOR';
  const hasResidents = residents.length > 0;
  mount(`
    ${header('Patient Medical Profile & History', 'Clinical profile, vital sign trends, prescriptions, and medical event timeline')}
    <div class="panel">
      ${!hasResidents ? `<div class="empty-state">No residents registered yet. Please add a resident first to view patient history.</div>` : `
      <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;margin-bottom:14px;">
        <div class="field" style="min-width:280px;margin:0;"><label>Select Resident *</label>
          <select id="hs_patient">${residents.map(p => `<option value="${p.resident_id}">${escapeHtml(p.full_name)} (Room ${escapeHtml(p.room_number)})</option>`).join('')}</select>
        </div>
        ${user.role === 'DOCTOR' ? `<button type="button" class="btn btn-primary btn-sm" data-open-view="prescribe">+ Prescribe Medication</button>` : ''}
      </div>
      <div id="hs_summary"></div>
      `}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Vital Signs Trend</h3></div>
      <div id="hs_trends"></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Medical History Timeline</h3>
        ${canAddHistory && hasResidents ? `<button type="button" class="btn btn-primary btn-sm" id="addHistoryBtn">+ Add Clinical Entry</button>` : ''}
      </div>
      <div id="hs_history"></div>
    </div>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>Medication Administration History</h3></div>
        <div id="hs_meds"></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Emergency History</h3></div>
        <div id="hs_emergencies"></div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Vitals Log</h3></div>
      <div id="hs_readings"></div>
    </div>
  `);

  if (hasResidents) {
    async function refresh() {
      const patientEl = document.getElementById('hs_patient');
      if (!patientEl) return;
      const pid = patientEl.value;
      if (!pid) return;
      const r = residentCache[pid];
      const summaryHost = document.getElementById('hs_summary');
      if (r && summaryHost) {
        summaryHost.innerHTML = `
          <div class="patient-banner" style="margin-bottom:0;">
            <div>
              <div class="patient-banner-id">
                <div class="patient-avatar-lg">${initials(r.full_name)}</div>
                <div>
                  <div style="font-size:18px;font-weight:700;color:var(--brand-950);">${escapeHtml(r.full_name)}</div>
                  <div style="font-size:12.5px;color:var(--muted);margin-top:2px;">ID #${r.resident_id} &middot; ${r.age} yrs (${escapeHtml(r.gender)}) &middot; <span class="room-pill">Room ${escapeHtml(r.room_number)}</span></div>
                </div>
              </div>
              <div style="margin-top:12px;">
                ${hasAllergyWarning(r)
                  ? `<div class="allergy-alert-box">Known Allergies: ${escapeHtml(r.allergies)}</div>`
                  : `<span class="badge badge-ok">No Known Allergies</span>`}
              </div>
            </div>
            <div class="patient-meta-grid">
              <div><div class="detail-label">Blood Group</div><div class="detail-val mono">${escapeHtml(r.blood_group || 'Not recorded')}</div></div>
              <div><div class="detail-label">Emergency Contact</div><div class="detail-val">${escapeHtml(r.emergency_contact || 'None recorded')}</div></div>
              <div><div class="detail-label">Chronic Conditions</div><div class="detail-val">${escapeHtml(r.medical_conditions || 'None recorded')}</div></div>
              <div><div class="detail-label">Health Notes</div><div class="detail-val">${escapeHtml(r.health_notes || 'None recorded')}</div></div>
            </div>
          </div>
        `;
      }
      try {
        const [meds, readings, hist, alerts] = await Promise.all([
          API.medicationLogs.list(pid),
          API.healthReadings.list(pid),
          API.medicalHistory.list(pid),
          API.emergencyAlerts.list({ resident_id: pid })
        ]);
        const trendsEl = document.getElementById('hs_trends');
        if (!trendsEl) return;
        trendsEl.innerHTML = renderVitalsTrendGrid(readings);
        document.getElementById('hs_meds').innerHTML = medLogsTable(meds);
        document.getElementById('hs_readings').innerHTML = readingsTable(readings);
        document.getElementById('hs_history').innerHTML = historyTimeline(hist);
        document.getElementById('hs_emergencies').innerHTML = emergencyTable(alerts, user.role === 'DOCTOR' || user.role === 'ADMINISTRATOR');
      } catch (err) { toast(err.message, true); }
    }
    document.getElementById('hs_patient').addEventListener('change', refresh);
    refresh();

    if (canAddHistory) {
      document.getElementById('addHistoryBtn').addEventListener('click', () => {
        openModal(`
          <h3>Add Clinical History Entry</h3>
          <form id="histForm">
            <div class="field"><label>Date *</label><input type="date" required id="hf_date"></div>
            <div class="field"><label>Condition / Clinical Event *</label><input required id="hf_condition" placeholder="e.g. Hypertension check, Flu recovery"></div>
            <div class="field full"><label>Clinical Observations / Treatment</label><input id="hf_desc" placeholder="Observations, interventions or doctor instructions"></div>
            <div style="display:flex;gap:10px;margin-top:16px;">
              <button type="submit" class="btn btn-primary">Save Entry</button>
              <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
            </div>
          </form>`);
        document.getElementById('hf_date').value = localDateStr(new Date());
        document.getElementById('histForm').addEventListener('submit', async e => {
          e.preventDefault();
          try {
            await API.medicalHistory.create({
              resident_id: document.getElementById('hs_patient').value,
              date: document.getElementById('hf_date').value,
              condition_name: document.getElementById('hf_condition').value.trim(),
              description: document.getElementById('hf_desc').value.trim(),
            });
            closeModal(); toast('Medical history entry added'); refresh();
          } catch (err) { toast(err.message, true); }
        });
      });
    }
  }
}

function historyTimeline(list) {
  if (!list.length) return `<div class="empty-state">No medical history recorded for this resident.</div>`;
  return `<div class="timeline">${list.map(h => `
    <div class="timeline-item">
      <span class="timeline-dot" aria-hidden="true"></span>
      <div style="flex:1;min-width:0;">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <b style="font-size:13.5px;color:var(--ink);">${escapeHtml(h.condition_name)}</b>
          <span class="mono help-text">${fmtDate(h.date)}</span>
        </div>
        <div style="font-size:12.5px;color:var(--ink-2);margin-top:3px;">${escapeHtml(h.description || 'No observations recorded.')}</div>
        <div class="help-text" style="margin-top:4px;">Recorded by ${escapeHtml(h.added_by_name || 'Clinician')}</div>
      </div>
    </div>
  `).join('')}</div>`;
}

function historyTable(list) {
  if (!list.length) return `<div class="empty-state">No medical history recorded yet.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Condition / Event</th><th>Description / Treatment</th><th>Added by</th></tr></thead>
    <tbody>${list.map(h => `<tr>
      <td class="mono">${fmtDate(h.date)}</td>
      <td><b>${escapeHtml(h.condition_name)}</b></td>
      <td>${escapeHtml(h.description || '—')}</td>
      <td>${escapeHtml(h.added_by_name || '—')}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

/* ================= MEDICATION LOGS & PRESCRIPTIONS (admin) ================= */
async function renderMedLogs() {
  await loadResidents();
  const logs = await API.medicationLogs.list();
  mount(`
    ${header('Medication Logs', 'Complete audit log of administered, missed, and skipped doses')}
    <div class="panel">
      <div class="panel-head">
        <div class="pill-tabs" id="logTabs">
          <button type="button" class="pill-tab active" data-filter="ALL">All (${logs.length})</button>
          <button type="button" class="pill-tab" data-filter="TAKEN">Taken (${logs.filter(l => l.status === 'TAKEN').length})</button>
          <button type="button" class="pill-tab" data-filter="MISSED">Missed (${logs.filter(l => l.status === 'MISSED').length})</button>
          <button type="button" class="pill-tab" data-filter="SKIPPED">Skipped (${logs.filter(l => l.status === 'SKIPPED').length})</button>
        </div>
        <input id="logSearch" class="search-input" type="search" placeholder="Search resident or medicine…">
      </div>
      <div id="logHost">${medLogsTable(logs)}</div>
    </div>
  `);
  let st = 'ALL';
  function apply() {
    const q = document.getElementById('logSearch').value.trim().toLowerCase();
    const filtered = logs.filter(l => {
      if (st !== 'ALL' && l.status !== st) return false;
      if (q && !(`${l.resident_name || residentName(l.resident_id)} ${l.medicine_name} ${l.given_by_name || ''}`).toLowerCase().includes(q)) return false;
      return true;
    });
    document.getElementById('logHost').innerHTML = medLogsTable(filtered);
  }
  document.getElementById('logTabs').addEventListener('click', e => {
    const btn = e.target.closest('.pill-tab');
    if (!btn) return;
    st = btn.dataset.filter;
    document.querySelectorAll('#logTabs .pill-tab').forEach(b => b.classList.toggle('active', b === btn));
    apply();
  });
  document.getElementById('logSearch').addEventListener('input', apply);
}

async function renderPrescriptions() {
  await loadResidents();
  medsCache = await API.medications.list();
  mount(`
    ${header('Prescriptions', 'Current resident medication prescriptions')}
    <div class="panel">
      <div class="panel-head">
        <h3>Active Prescriptions <span class="sub">(${medsCache.length})</span></h3>
        <input id="rxAdminSearch" class="search-input" type="search" placeholder="Filter by resident or medicine…">
      </div>
      <div id="rx_list">${prescriptionsTable(medsCache)}</div>
    </div>
  `);
  document.getElementById('rxAdminSearch').addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    const filtered = medsCache.filter(m => !q || (`${residentName(m.resident_id)} ${m.medicine_name}`).toLowerCase().includes(q));
    document.getElementById('rx_list').innerHTML = prescriptionsTable(filtered);
  });
}

/* ================= HEALTH READINGS & TRENDS ================= */
async function renderReadings() {
  const residents = await loadResidents();
  const allReadings = await API.healthReadings.list();
  mount(`
    ${header('Health Readings & Clinical Trends', 'Vital monitoring across residents with automated normal, review, and critical indicators')}
    <div class="panel">
      <div class="panel-head">
        <h3>Vital Signs Trend Charts</h3>
        <select id="rdResidentFilter" class="filter-select" aria-label="Filter readings by resident">
          <option value="">All Residents (${allReadings.length})</option>
          ${residents.map(r => `<option value="${r.resident_id}">${escapeHtml(r.full_name)} (Room ${escapeHtml(r.room_number)})</option>`).join('')}
        </select>
      </div>
      <div id="rdTrendsHost">${renderVitalsTrendGrid(allReadings)}</div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Recorded Vitals Log</h3></div>
      <div id="rdTableHost">${readingsTable(allReadings)}</div>
    </div>
  `);

  document.getElementById('rdResidentFilter').addEventListener('change', (e) => {
    const pid = e.target.value;
    const filtered = pid ? allReadings.filter(r => String(r.resident_id) === String(pid)) : allReadings;
    document.getElementById('rdTrendsHost').innerHTML = renderVitalsTrendGrid(filtered);
    document.getElementById('rdTableHost').innerHTML = readingsTable(filtered);
  });
}

/* ================= EMERGENCY ALERT CENTRE ================= */
async function renderEmergency() {
  await loadResidents();
  const canResolve = user.role === 'ADMINISTRATOR' || user.role === 'DOCTOR';
  const canCreate = user.role === 'CARETAKER';
  const alerts = await API.emergencyAlerts.list();
  const activeHigh = alerts.filter(a => a.status === 'ACTIVE' && a.priority === 'HIGH').length;
  const activeOther = alerts.filter(a => a.status === 'ACTIVE' && a.priority !== 'HIGH').length;
  const resolvedCount = alerts.filter(a => a.status === 'RESOLVED').length;

  mount(`
    ${header('Emergency Alert Centre', 'Real-time emergency dispatches, severity triage, and resolution log', canCreate ? `<button type="button" class="btn btn-danger-solid btn-sm" id="raiseAlertBtn">&#9888; Raise Emergency Alert</button>` : '')}
    <div class="kpi-grid">
      ${kpiCard('Total Alerts', alerts.length, ICONS.emergency, '', 'Facility incident record')}
      ${kpiCard('Active High Priority', activeHigh, ICONS.emergency, activeHigh ? 'bad' : 'ok', activeHigh ? 'Immediate clinical response' : 'No high-severity alerts')}
      ${kpiCard('Active Medium / Low', activeOther, ICONS.notifications, activeOther ? 'warn' : '', 'Active monitoring')}
      ${kpiCard('Resolved Incidents', resolvedCount, ICONS.staff, 'ok', 'Closed and archived')}
    </div>
    <div class="panel">
      <div class="panel-head">
        <div class="pill-tabs" id="emTabs">
          <button type="button" class="pill-tab active" data-filter="ALL">All (${alerts.length})</button>
          <button type="button" class="pill-tab" data-filter="ACTIVE">Active (${alerts.filter(a => a.status === 'ACTIVE').length})</button>
          <button type="button" class="pill-tab" data-filter="RESOLVED">Resolved (${resolvedCount})</button>
        </div>
      </div>
      <div id="emHost">${emergencyTable(alerts, canResolve)}</div>
    </div>
  `);

  document.getElementById('emTabs').addEventListener('click', e => {
    const btn = e.target.closest('.pill-tab');
    if (!btn) return;
    const f = btn.dataset.filter;
    document.querySelectorAll('#emTabs .pill-tab').forEach(b => b.classList.toggle('active', b === btn));
    const filtered = f === 'ALL' ? alerts : alerts.filter(a => a.status === f);
    document.getElementById('emHost').innerHTML = emergencyTable(filtered, canResolve);
  });

  if (canCreate) {
    document.getElementById('raiseAlertBtn').addEventListener('click', async () => {
      const residents = await loadResidents();
      if (!residents.length) {
        toast('No residents registered to raise alerts for', true);
        return;
      }
      openModal(`
        <h3 style="color:var(--danger);">Raise Emergency Alert</h3>
        <form id="emForm">
          <div class="field"><label>Resident *</label>
            <select id="em_patient">${residents.map(p => `<option value="${p.resident_id}">${escapeHtml(p.full_name)} (Room ${escapeHtml(p.room_number)})</option>`).join('')}</select>
          </div>
          <div class="field"><label>Emergency Type *</label>
            <select id="em_type">
              <option>Medical Emergency</option>
              <option>Fall / Injury</option>
              <option>Breathing Difficulty</option>
              <option>Chest Pain</option>
              <option>Unconsciousness</option>
              <option>Other</option>
            </select>
          </div>
          <div class="field"><label>Priority *</label>
            <select id="em_priority"><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select>
          </div>
          <div class="field full"><label>Situation Description *</label><input required id="em_desc" placeholder="Describe the current situation and immediate actions taken"></div>
          <div style="display:flex;gap:10px;margin-top:16px;">
            <button type="submit" class="btn btn-danger-solid">Dispatch Emergency Alert</button>
            <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
          </div>
        </form>`);
      document.getElementById('emForm').addEventListener('submit', async e => {
        e.preventDefault();
        try {
          const res = await API.emergencyAlerts.create({
            resident_id: document.getElementById('em_patient').value,
            emergency_type: document.getElementById('em_type').value,
            priority: document.getElementById('em_priority').value,
            description: document.getElementById('em_desc').value.trim(),
          });
          closeModal();
          const delivery = res.delivery;
          const deliveryStatus = delivery ? delivery.status : 'not_configured';
          const deliveryMessage = deliveryStatus === 'not_configured'
            ? 'Twilio is not configured; alert is active on staff dashboards.'
            : deliveryStatus === 'no_recipients'
              ? delivery.staff_count
                ? 'Active staff accounts need valid E.164 mobile numbers before Twilio can contact them.'
                : 'No active Administrator or Doctor accounts were found.'
              : deliveryStatus === 'submitted'
                ? `Twilio accepted ${delivery.sms.submitted} SMS and ${delivery.voice.submitted} call request(s) for ${delivery.recipient_count} staff member(s).${delivery.invalid_number_count ? ` ${delivery.invalid_number_count} staff account(s) skipped because the mobile number is not in E.164 format.` : ''} Delivery or answering is not guaranteed.`
                : 'Some SMS or call requests failed. The dashboard alert is still active.';
          const deliveryHasProblems = deliveryStatus !== 'submitted' || (delivery && delivery.invalid_number_count > 0);
          toast(!deliveryHasProblems
            ? 'Emergency alert recorded; Twilio requests submitted.'
            : `Emergency alert recorded. ${deliveryMessage}`, deliveryHasProblems);

          const nowStr = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          openModal(`
            <div class="alert-banner-sent">
              <h3 style="color:${deliveryHasProblems ? '#92400e' : '#084c37'};margin-bottom:10px;">EMERGENCY ALERT RECORDED</h3>
              <p style="margin:0 0 14px;font-size:13px;color:${deliveryHasProblems ? '#92400e' : '#084c37'};">
                The alert is saved and broadcast live to Administrators and Doctors. ${escapeHtml(deliveryMessage)}
              </p>
              <div class="detail-card" style="background:#fff;border-color:#bce5cf;margin-bottom:16px;">
                <div class="detail-grid">
                  <div><div class="detail-label">Resident</div><div class="detail-val">${escapeHtml(res.resident_name || residentName(res.resident_id))}</div></div>
                  <div><div class="detail-label">Emergency Type</div><div class="detail-val">${escapeHtml(res.emergency_type)}</div></div>
                  <div><div class="detail-label">Priority</div><div class="detail-val"><span class="badge badge-${res.priority === 'HIGH' ? 'high' : 'medium'}">${escapeHtml(res.priority)}</span></div></div>
                  <div><div class="detail-label">Time</div><div class="detail-val mono">${escapeHtml(nowStr)}</div></div>
                </div>
              </div>
              <button type="button" class="btn btn-primary" onclick="closeModal()" style="width:100%;">Acknowledge &amp; Close</button>
            </div>
          `);

          renderEmergency();
        } catch (err) { toast(err.message, true); }
      });
    });
  }
}

function emergencyTable(alerts, canResolve) {
  if (!alerts.length) return `<div class="empty-state">No emergency alerts recorded.</div>`;
  return `<div class="timeline">${alerts.map(a => `
    <div class="timeline-item ${a.priority === 'HIGH' ? 'high' : 'medium'} ${a.status === 'RESOLVED' ? 'resolved' : ''}">
      <span class="timeline-dot" aria-hidden="true"></span>
      <div style="flex:1;min-width:0;">
        <div style="font-size:13.5px;font-weight:700;color:var(--ink);">${escapeHtml(a.emergency_type)} — ${escapeHtml(a.resident_name || residentName(a.resident_id))} <span class="room-pill">Room ${escapeHtml(a.room_number || '—')}</span></div>
        <div class="help-text" style="margin-top:3px;">${escapeHtml(a.description || 'No description')} &middot; reported by ${escapeHtml(a.created_by_name || '—')} &middot; ${fmtTime(a.created_at)}</div>
        ${a.status === 'RESOLVED' ? `<div class="help-text" style="margin-top:3px;">Resolved by <b>${escapeHtml(a.resolved_by_name || 'Staff')}</b>${a.resolved_at ? ` &middot; ${fmtTime(a.resolved_at)}` : ''}</div>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="badge badge-${a.status === 'RESOLVED' ? 'resolved' : a.priority === 'HIGH' ? 'high' : 'medium'}">${a.status === 'RESOLVED' ? 'Resolved' : escapeHtml(a.priority)}</span>
        ${canResolve && a.status === 'ACTIVE' ? `<button type="button" class="btn btn-secondary btn-xs" onclick="resolveEmergency(${a.alert_id})">Resolve</button>` : ''}
      </div>
    </div>`).join('')}</div>`;
}

async function resolveEmergency(id) {
  try {
    await API.emergencyAlerts.resolve(id);
    toast('Emergency alert resolved');
    updateUnreadCount();
    if (currentView === 'history') renderHistory();
    else if (currentView === 'overview') renderOverview();
    else renderEmergency();
  } catch (err) { toast(err.message, true); }
}

/* ================= NOTIFICATIONS ================= */
async function renderNotifications() {
  const list = await API.notifications.list();
  const unreadCount = list.filter(n => !n.is_read).length;
  mount(`
    ${header('Notifications', 'Role-scoped clinical alerts, medication reminders, and escalations', unreadCount > 0 ? `<button type="button" class="btn btn-secondary btn-sm" id="markAllReadBtn">Mark all read (${unreadCount})</button>` : '')}
    <div class="panel">
      <div class="panel-head">
        <div class="pill-tabs" id="notifTabs">
          <button type="button" class="pill-tab active" data-filter="ALL">All (${list.length})</button>
          <button type="button" class="pill-tab" data-filter="UNREAD">Unread (${unreadCount})</button>
        </div>
      </div>
      <div id="notifPanel">${notificationsList(list)}</div>
    </div>
  `);

  document.getElementById('notifTabs').addEventListener('click', e => {
    const btn = e.target.closest('.pill-tab');
    if (!btn) return;
    const f = btn.dataset.filter;
    document.querySelectorAll('#notifTabs .pill-tab').forEach(b => b.classList.toggle('active', b === btn));
    document.getElementById('notifPanel').innerHTML = notificationsList(f === 'UNREAD' ? list.filter(n => !n.is_read) : list);
  });

  const markAllBtn = document.getElementById('markAllReadBtn');
  if (markAllBtn) {
    markAllBtn.addEventListener('click', async () => {
      try {
        await API.notifications.markAllRead();
        toast('All notifications marked read');
        updateUnreadCount();
        renderNotifications();
      } catch (err) { toast(err.message, true); }
    });
  }
}

function notificationsList(list) {
  if (!list.length) return `<div class="empty-state">No notifications in this view.</div>`;
  return `<div class="timeline">${list.map(n => `
    <div class="timeline-item ${n.severity === 'HIGH' ? 'high' : 'medium'} ${n.is_read ? 'resolved' : ''}">
      <span class="timeline-dot" aria-hidden="true"></span>
      <div style="flex:1;min-width:0;">
        <div style="font-size:13.5px;font-weight:600;color:var(--ink);">${escapeHtml(n.message)}</div>
        <div class="help-text">${escapeHtml((n.type || '').replace(/_/g, ' '))} &middot; ${fmtTime(n.created_at)}</div>
      </div>
      ${!n.is_read ? `<button type="button" class="btn btn-secondary btn-xs" onclick="markNotifRead(${n.notification_id})">Mark read</button>` : `<span class="badge badge-resolved">Read</span>`}
    </div>`).join('')}</div>`;
}

async function markNotifRead(id) {
  try { await API.notifications.markRead(id); updateUnreadCount(); renderNotifications(); }
  catch (err) { toast(err.message, true); }
}

/* ================= SHARED TABLE RENDERERS ================= */
function medLogsTable(logs) {
  if (!logs.length) return `<div class="empty-state">No medication administration activity yet.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Resident</th><th>Medicine</th><th>Status</th><th>Administered by</th><th>Date</th><th>Time</th><th>Skip Reason</th></tr></thead>
    <tbody>${logs.map(l => `<tr>
      <td><b>${escapeHtml(l.resident_name || residentName(l.resident_id))}</b></td>
      <td>${escapeHtml(l.medicine_name)}</td>
      <td><span class="badge badge-${l.status.toLowerCase()}">${escapeHtml(l.status)}</span></td>
      <td>${escapeHtml(l.given_by_name || '—')}</td>
      <td class="mono">${fmtDate(l.actual_date)}</td>
      <td class="mono">${escapeHtml((l.actual_time || '').slice(0, 5))}</td>
      <td>${escapeHtml(l.skip_reason || '—')}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function compactVitalsSummaryTable(list) {
  if (!list.length) return `<div class="empty-state">No health readings recorded yet.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Resident</th><th>BP / Pulse</th><th>Sugar / SpO2</th><th>Status</th><th>Recorded</th></tr></thead>
    <tbody>${list.map(r => {
      const flags = analyzeVitalFlags(r);
      const hasHigh = flags.some(f => f.level === 'high');
      const flagFields = new Set(flags.map(f => f.field));
      const bp = `<span class="mono ${flagFields.has('BP') ? 'vital-abnormal' : ''}">${escapeHtml(r.blood_pressure || '—')}</span>`;
      const hr = r.heart_rate != null ? ` · <span class="mono ${flagFields.has('HR') ? 'vital-abnormal' : ''}">${r.heart_rate} bpm</span>` : '';
      const sugar = `<span class="mono ${flagFields.has('Sugar') ? 'vital-abnormal' : ''}">${r.blood_sugar != null ? `${r.blood_sugar} mg/dL` : '—'}</span>`;
      const spo2 = r.spo2 != null ? ` · <span class="mono ${flagFields.has('SpO2') ? 'vital-abnormal' : ''}">${r.spo2}%</span>` : '';
      return `<tr>
        <td><b>${escapeHtml(r.resident_name || residentName(r.resident_id))}</b></td>
        <td>${bp}${hr}</td>
        <td>${sugar}${spo2}</td>
        <td>${flags.length ? `<span class="badge badge-${hasHigh ? 'high' : 'medium'}">${hasHigh ? 'Critical' : 'Review'}</span>` : '<span class="badge badge-ok">Normal</span>'}</td>
        <td class="mono">${fmtTime(r.recorded_at)}</td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

function readingsTable(list) {
  if (!list.length) return `<div class="empty-state">No health readings recorded yet.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Resident</th><th>BP</th><th>Blood Sugar</th><th>Pulse</th><th>Temp</th><th>SpO2</th><th>Status</th><th>Recorded by</th><th>Date / Time</th></tr></thead>
    <tbody>${list.map(r => {
      const flags = analyzeVitalFlags(r);
      const hasHigh = flags.some(f => f.level === 'high');
      const flagFields = new Set(flags.map(f => f.field));
      return `<tr>
        <td><b>${escapeHtml(r.resident_name || residentName(r.resident_id))}</b></td>
        <td class="mono ${flagFields.has('BP') ? 'vital-abnormal' : ''}">${escapeHtml(r.blood_pressure || '—')}</td>
        <td class="mono ${flagFields.has('Sugar') ? 'vital-abnormal' : ''}">${r.blood_sugar != null ? `${r.blood_sugar} mg/dL` : '—'}</td>
        <td class="mono ${flagFields.has('HR') ? 'vital-abnormal' : ''}">${r.heart_rate != null ? `${r.heart_rate} bpm` : '—'}</td>
        <td class="mono ${flagFields.has('Temp') ? 'vital-abnormal' : ''}">${r.temperature != null ? `${r.temperature} °F` : '—'}</td>
        <td class="mono ${flagFields.has('SpO2') ? 'vital-abnormal' : ''}">${r.spo2 != null ? `${r.spo2}%` : '—'}</td>
        <td>${flags.length ? `<span class="badge badge-${hasHigh ? 'high' : 'medium'}">${hasHigh ? 'Critical' : 'Review'}</span>` : '<span class="badge badge-ok">Normal</span>'}</td>
        <td>${escapeHtml(r.recorded_by_name || '—')}</td>
        <td class="mono">${fmtTime(r.recorded_at)}</td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

/* ================= MODAL & DIALOG HELPERS ================= */
function openModal(html, isLg = false) {
  const bg = document.getElementById('modalBg');
  const b = document.getElementById('modalBody');
  b.innerHTML = html;
  if (isLg) { b.classList.add('modal-lg'); } else { b.classList.remove('modal-lg'); }
  bg.classList.add('show');
  bg.setAttribute('aria-hidden', 'false');
}

function closeModal() {
  const bg = document.getElementById('modalBg');
  bg.classList.remove('show');
  bg.setAttribute('aria-hidden', 'true');
  document.getElementById('modalBody').classList.remove('modal-lg');
}

function openConfirmModal(title, message, confirmLabel, onConfirm) {
  openModal(`
    <h3>${escapeHtml(title)}</h3>
    <p style="font-size:13.5px;color:var(--ink-2);line-height:1.55;margin:0 0 18px;">${escapeHtml(message)}</p>
    <div style="display:flex;gap:10px;justify-content:flex-end;">
      <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button type="button" class="btn btn-danger-solid" id="confirmDialogYes">${escapeHtml(confirmLabel)}</button>
    </div>
  `);
  document.getElementById('confirmDialogYes').addEventListener('click', async () => {
    closeModal();
    await onConfirm();
  });
}

document.getElementById('modalBg').addEventListener('click', e => { if (e.target.id === 'modalBg') closeModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeModal();
    closeMobileDrawer();
  }
});

/* ================= REAL-TIME NOTIFICATIONS & SSE STREAM ================= */
let sseSource = null;
let sseReconnectTimer = null;
let sseReconnectDelay = 3000;
let pollTimer = null;
let activeReminderModals = new Set();
let activeEmergencyAlerts = new Map();

function cleanupStreams() {
  if (sseReconnectTimer) { clearTimeout(sseReconnectTimer); sseReconnectTimer = null; }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (sseSource) { try { sseSource.close(); } catch (_) {} sseSource = null; }
}

async function renderNotifPopover() {
  const host = document.getElementById('notifPopoverBody');
  if (!host) return;
  try {
    const items = await API.notifications.list(false);
    if (!items.length) {
      host.innerHTML = `<div class="empty-state" style="padding:20px;">No notifications yet.</div>`;
      return;
    }
    host.innerHTML = items.slice(0, 8).map(n => {
      const sev = n.severity === 'HIGH' ? 'high' : n.type === 'ABNORMAL_READING' ? 'medium' : 'pending';
      return `
        <div class="notif-item ${n.is_read ? '' : 'unread'} ${sev === 'high' ? 'high' : ''}">
          <div style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
              <span class="badge badge-${sev}">${escapeHtml((n.type || 'ALERT').replace(/_/g, ' '))}</span>
              ${!n.is_read ? '<span class="ec-idx-tag" style="padding:1px 5px;font-size:9px;">NEW</span>' : ''}
            </div>
            <div class="notif-title">${escapeHtml(n.message)}</div>
            <div class="notif-meta">${fmtTime(n.created_at)}</div>
          </div>
          ${!n.is_read ? `<button type="button" class="btn btn-outline btn-xs" onclick="popoverMarkOne(${n.notification_id})">Read</button>` : ''}
        </div>
      `;
    }).join('');
  } catch (err) {
    host.innerHTML = `<div class="err-msg" style="display:block;">${escapeHtml(err.message || 'Could not load notifications')}</div>`;
  }
}

async function popoverMarkOne(id) {
  try {
    await API.notifications.markRead(id);
    await updateUnreadCount();
    await renderNotifPopover();
    if (currentView === 'notifications') renderNotifications();
  } catch (err) { toast(err.message, true); }
}

async function updateUnreadCount() {
  try {
    const list = await API.notifications.list(true);
    const count = list.length;
    [document.getElementById('notifBadge'), document.getElementById('topNotifBadge'), document.getElementById('headerBellCount')].forEach(badge => {
      if (!badge) return;
      badge.textContent = count;
      if (count > 0) badge.classList.remove('hidden');
      else badge.classList.add('hidden');
    });
    const bellBtn = document.getElementById('headerBellBtn');
    if (bellBtn) bellBtn.classList.toggle('hot-bell', count > 0);
    const pop = document.getElementById('notifPopover');
    if (pop && pop.classList.contains('open')) renderNotifPopover();
  } catch (e) {}
}

function showBrowserNotification(title, body, tag) {
  if(!('Notification' in window)) return;
  if(Notification.permission === 'granted'){
    try {
      new Notification(title, {
        body,
        tag: tag || 'eldercare-alert',
        icon: NOTIF_ICON_URI
      });
    } catch (err) {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ title, body, tag });
      }
    }
  }
}

function requestNotificationPermissionOnce() {
  if(!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

document.addEventListener('click', () => requestNotificationPermissionOnce(), { once: true });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

function showMedicationReminderModal(reminder) {
  const meta = reminder.metadata || {};
  const medId = meta.medication_id || reminder.related_id;
  const key = `med_${medId}_${(meta.scheduled_time || '').slice(0, 5)}`;
  if (activeReminderModals.has(key)) return;
  activeReminderModals.add(key);

  const resName = meta.resident_name || 'Resident';
  const room = meta.room_number ? `Room ${meta.room_number}` : 'Room N/A';
  const medName = meta.medicine_name || 'Prescription';
  const dose = meta.dosage || meta.dose_quantity || '1 dose';
  const schedTime = (meta.scheduled_time || '').slice(0, 5);
  const instructions = meta.instructions || 'Administer according to prescription instructions.';

  showBrowserNotification(
    `Medication Reminder — ${medName}`,
    `${medName} (${dose}) scheduled at ${schedTime} for ${resName} (${room})`,
    key
  );

  const modalHtml = `
    <div class="reminder-modal-box">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <span style="color:var(--brand-700);">${ICONS.medlogs}</span>
        <h3 style="margin:0;color:var(--brand-950);">MEDICATION REMINDER</h3>
      </div>
      <p style="margin:0 0 14px;font-size:13px;color:var(--muted);">
        A scheduled medication dose is due now for administration.
      </p>

      <div class="detail-card">
        <div class="detail-grid">
          <div><div class="detail-label">Resident</div><div class="detail-val">${escapeHtml(resName)}</div></div>
          <div><div class="detail-label">Room</div><div class="detail-val"><span class="room-pill">${escapeHtml(room)}</span></div></div>
          <div><div class="detail-label">Medicine</div><div class="detail-val">${escapeHtml(medName)}</div></div>
          <div><div class="detail-label">Dose</div><div class="detail-val mono">${escapeHtml(dose)}</div></div>
          <div><div class="detail-label">Scheduled Time</div><div class="detail-val mono">${escapeHtml(schedTime)}</div></div>
          <div><div class="detail-label">Food Timing</div><div class="detail-val">${escapeHtml(meta.before_after_food || '—')}</div></div>
          <div class="full"><div class="detail-label">Instructions</div><div class="detail-val" style="font-weight:500;">${escapeHtml(instructions)}</div></div>
        </div>
      </div>

      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="button" class="btn btn-primary" id="remindMarkGivenBtn" style="flex:1;">MARK AS GIVEN</button>
        <button type="button" class="btn btn-secondary" id="remindViewMedBtn" style="flex:1;">VIEW SCHEDULE</button>
      </div>
      <div style="text-align:right;margin-top:10px;">
        <button type="button" class="btn btn-outline btn-sm" onclick="closeModal()">Dismiss</button>
      </div>
    </div>
  `;

  openModal(modalHtml);

  const markBtn = document.getElementById('remindMarkGivenBtn');
  if (markBtn) {
    markBtn.addEventListener('click', async () => {
      markBtn.disabled = true;
      markBtn.textContent = 'Saving…';
      try {
        await API.medicationLogs.create({
          medication_id: medId,
          resident_id: meta.resident_id,
          scheduled_time: meta.scheduled_time,
          status: 'TAKEN'
        });
        toast(`Medication ${medName} marked as TAKEN`);
        closeModal();
        activeReminderModals.delete(key);
        updateUnreadCount();
        if (currentView === 'administer') renderAdminister();
        if (currentView === 'overview') renderOverview();
      } catch (err) {
        toast(err.message, true);
        markBtn.disabled = false;
        markBtn.textContent = 'MARK AS GIVEN';
      }
    });
  }

  const viewBtn = document.getElementById('remindViewMedBtn');
  if (viewBtn) {
    viewBtn.addEventListener('click', () => {
      closeModal();
      switchView('administer');
    });
  }
}

function showEmergencyAlertModal(alertData) {
  const alertId = alertData.alert_id;
  activeEmergencyAlerts.set(alertId, alertData);

  const resName = alertData.resident_name || 'Resident';
  const room = alertData.room_number ? `Room ${alertData.room_number}` : 'Room N/A';
  const type = alertData.emergency_type || 'Emergency';
  const priority = alertData.priority || 'HIGH';
  const desc = alertData.description || 'Immediate attention required.';
  const createdBy = alertData.created_by_name || 'Caretaker';
  const time = alertData.created_at ? fmtTime(alertData.created_at) : 'Just now';

  showBrowserNotification(
    `EMERGENCY ALERT: ${type} — ${resName}`,
    `Priority: ${priority} | ${room} | Reported by ${createdBy}`,
    `emergency_${alertId}`
  );

  const modalHtml = `
    <div class="emergency-modal-box">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <span style="color:var(--danger);">${ICONS.emergency}</span>
        <h3 style="margin:0;color:var(--danger);">EMERGENCY ALERT</h3>
      </div>
      <p style="margin:0 0 14px;font-size:13px;color:var(--muted);">
        An urgent resident emergency has been raised and requires immediate response.
      </p>

      <div class="detail-card" style="background:#fdf0ef;border-color:#f5cac7;">
        <div class="detail-grid">
          <div><div class="detail-label">Resident</div><div class="detail-val">${escapeHtml(resName)}</div></div>
          <div><div class="detail-label">Room</div><div class="detail-val"><span class="room-pill">${escapeHtml(room)}</span></div></div>
          <div><div class="detail-label">Emergency Type</div><div class="detail-val">${escapeHtml(type)}</div></div>
          <div><div class="detail-label">Priority</div><div class="detail-val"><span class="badge badge-high">${escapeHtml(priority)}</span></div></div>
          <div><div class="detail-label">Created By</div><div class="detail-val">${escapeHtml(createdBy)}</div></div>
          <div><div class="detail-label">Time</div><div class="detail-val mono">${escapeHtml(time)}</div></div>
          <div class="full"><div class="detail-label">Description</div><div class="detail-val" style="color:#8e1e18;font-weight:600;">${escapeHtml(desc)}</div></div>
        </div>
      </div>

      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="button" class="btn btn-secondary" id="emViewAlertBtn" style="flex:1;">VIEW ALERT</button>
        ${(user.role === 'ADMINISTRATOR' || user.role === 'DOCTOR') ? `<button type="button" class="btn btn-danger-solid" id="emResolveAlertBtn" style="flex:1;">RESOLVE ALERT</button>` : ''}
      </div>
      <div style="text-align:right;margin-top:10px;">
        <button type="button" class="btn btn-outline btn-sm" onclick="closeModal()">Dismiss</button>
      </div>
    </div>
  `;

  openModal(modalHtml);

  const viewBtn = document.getElementById('emViewAlertBtn');
  if (viewBtn) {
    viewBtn.addEventListener('click', () => {
      closeModal();
      switchView('emergency');
    });
  }

  const resolveBtn = document.getElementById('emResolveAlertBtn');
  if (resolveBtn) {
    resolveBtn.addEventListener('click', async () => {
      resolveBtn.disabled = true;
      resolveBtn.textContent = 'Resolving…';
      try {
        await API.emergencyAlerts.resolve(alertId);
        toast('Emergency alert resolved');
        closeModal();
        activeEmergencyAlerts.delete(alertId);
        updateUnreadCount();
        if (currentView === 'emergency') renderEmergency();
      } catch (err) {
        toast(err.message, true);
        resolveBtn.disabled = false;
        resolveBtn.textContent = 'RESOLVE ALERT';
      }
    });
  }
}

/**
 * Initialize Server-Sent Events (SSE) stream for real-time notifications
 * using a short-lived, single-use stream ticket (never passes JWT in URL).
 */
async function initRealtimeStream() {
  const token = Auth.token();
  if (!token) return;

  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }

  if (sseSource) {
    try { sseSource.close(); } catch (e) {}
    sseSource = null;
  }

  let ticket;
  try {
    const res = await API.notifications.createStreamTicket();
    ticket = res && res.ticket;
  } catch (err) {
    sseReconnectDelay = Math.min(30000, sseReconnectDelay * 1.5);
    sseReconnectTimer = setTimeout(initRealtimeStream, sseReconnectDelay);
    return;
  }

  if (!ticket || !Auth.token()) return;

  const sseUrl = `${API_BASE_URL}/notifications/stream?ticket=${encodeURIComponent(ticket)}`;
  sseSource = new EventSource(sseUrl);

  sseSource.addEventListener('open', () => {
    sseReconnectDelay = 3000;
  });

  sseSource.addEventListener('abnormal_reading', (e) => {
    try {
      const data = JSON.parse(e.data);
      updateUnreadCount();
      if (data && data.resident_name) {
        toast(`Abnormal vital reading logged for ${data.resident_name}`, true);
      }
      if (currentView === 'readings') renderReadings();
      if (currentView === 'overview') renderOverview();
    } catch (err) {}
  });

  sseSource.addEventListener('session_revoked', () => {
    cleanupStreams();
    sessionStorage.removeItem(SESSION_KEY);
    window.location.href = 'index.html?expired=1';
  });

  sseSource.addEventListener('medication_reminder', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (user.role === 'CARETAKER') showMedicationReminderModal(data);
      updateUnreadCount();
      if (currentView === 'administer') renderAdminister();
      if (currentView === 'overview') renderOverview();
    } catch (err) {}
  });

  sseSource.addEventListener('emergency_alert', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (user.role === 'ADMINISTRATOR' || user.role === 'DOCTOR') showEmergencyAlertModal(data);
      updateUnreadCount();
      if (currentView === 'emergency') renderEmergency();
      if (currentView === 'overview') renderOverview();
    } catch (err) {}
  });

  sseSource.addEventListener('emergency_resolved', (e) => {
    try {
      const data = JSON.parse(e.data);
      activeEmergencyAlerts.delete(data.alert_id);
      const modalBg = document.getElementById('modalBg');
      if (modalBg && modalBg.classList.contains('show') && modalBg.querySelector('.emergency-modal-box')) {
        closeModal();
      }
      toast(`Emergency alert #${data.alert_id} was resolved by ${data.resolved_by}`);
      updateUnreadCount();
      if (currentView === 'emergency') renderEmergency();
      if (currentView === 'overview') renderOverview();
    } catch (err) {}
  });

  sseSource.addEventListener('medication_administered', (e) => {
    try {
      const data = JSON.parse(e.data);
      const key = `med_${data.medication_id}_${(data.scheduled_time || '').slice(0, 5)}`;
      activeReminderModals.delete(key);
      const modalBg = document.getElementById('modalBg');
      if (modalBg && modalBg.classList.contains('show') && modalBg.querySelector('.reminder-modal-box')) {
        closeModal();
      }
      updateUnreadCount();
      if (currentView === 'administer') renderAdminister();
      if (currentView === 'medlogs') renderMedLogs();
      if (currentView === 'overview') renderOverview();
    } catch (err) {}
  });

  sseSource.onerror = () => {
    try { sseSource.close(); } catch (e) {}
    sseSource = null;
    if (!Auth.token()) {
      cleanupStreams();
      return;
    }
    if (!sseReconnectTimer) {
      sseReconnectDelay = Math.min(30000, sseReconnectDelay * 1.5);
      sseReconnectTimer = setTimeout(initRealtimeStream, sseReconnectDelay);
    }
  };
}

// Background sync every 20s when tab is active
pollTimer = setInterval(async () => {
  if (!user || !Auth.token() || document.hidden) return;
  updateUnreadCount();
  if (user.role === 'CARETAKER') {
    try {
      const due = await apiFetch('/notifications/due-reminders');
      if (due && due.length > 0) {
        const modalBg = document.getElementById('modalBg');
        if (modalBg && !modalBg.classList.contains('show')) {
          for (const item of due) {
            const meta = typeof item.metadata === 'string' ? JSON.parse(item.metadata) : item.metadata;
            const medId = (meta && meta.medication_id) || item.related_id;
            const key = `med_${medId}_${((meta && meta.scheduled_time) || '').slice(0, 5)}`;
            if (!activeReminderModals.has(key)) {
              showMedicationReminderModal({ ...item, metadata: meta });
              break;
            }
          }
        }
      }
    } catch (e) {}
  }
}, 20000);

window.addEventListener('beforeunload', cleanupStreams);
window.addEventListener('pagehide', cleanupStreams);
window.addEventListener('online', () => {
  if (!Auth.token()) return;
  updateUnreadCount();
  if (!sseSource) {
    sseReconnectDelay = 3000;
    initRealtimeStream();
  }
});

/* ================= init ================= */
if (user) {
  buildSidebar();
  switchView((NAV[user.role] || NAV.CARETAKER)[0].id);
  updateUnreadCount();
  initRealtimeStream();
}
