/* ===========================================================
   ELDERCARE — dashboard logic (real backend API version)
   Every view fetches live data from the cloud API on open;
   there is no local database — the server is the source of truth.
   =========================================================== */

const user = Auth.requireLogin();
let currentView = null;
let residentCache = {}; // id -> resident, refreshed by loadResidents()

const NAV = {
  ADMINISTRATOR: [
    {id:'overview', label:'Overview', ico:'&#9632;'},
    {id:'residents', label:'Residents', ico:'&#9906;'},
    {id:'staff', label:'Staff Accounts', ico:'&#128100;'},
    {id:'medlogs', label:'Medication Logs', ico:'&#128138;'},
    {id:'readings', label:'Health Readings', ico:'&#128200;'},
    {id:'history', label:'Medical History', ico:'&#128220;'},
    {id:'emergency', label:'Emergency Alerts', ico:'&#9888;'},
    {id:'notifications', label:'Notifications', ico:'&#128276;'},
  ],
  CARETAKER: [
    {id:'overview', label:'Overview', ico:'&#9632;'},
    {id:'residents', label:'Residents', ico:'&#9906;'},
    {id:'administer', label:'Administer Medication', ico:'&#128138;'},
    {id:'recordreading', label:'Record Health Reading', ico:'&#128200;'},
    {id:'emergency', label:'Emergency Alerts', ico:'&#9888;'},
  ],
  DOCTOR: [
    {id:'overview', label:'Overview', ico:'&#9632;'},
    {id:'residents', label:'Residents', ico:'&#9906;'},
    {id:'prescribe', label:'Prescribe Medication', ico:'&#128137;'},
    {id:'history', label:'Patient History', ico:'&#128220;'},
    {id:'emergency', label:'Emergency Alerts', ico:'&#9888;'},
    {id:'notifications', label:'Notifications', ico:'&#128276;'},
  ]
};
const ROLE_LABEL = {ADMINISTRATOR:'Administrator', CARETAKER:'Caretaker', DOCTOR:'Doctor'};

function initials(name){ return (name||'?').split(' ').map(x=>x[0]).slice(0,2).join('').toUpperCase(); }

function buildSidebar(){
  const items = NAV[user.role] || [];
  const sb = document.getElementById('sidebar');
  sb.innerHTML = `
    <div class="brand">
      <div class="brand-mark">EC</div>
      <div>
        <div class="brand-name">ELDERCARE</div>
        <div class="brand-sub">Health Management</div>
      </div>
    </div>
    <div class="nav-group">
      <div class="nav-label">${escapeHtml(ROLE_LABEL[user.role]||user.role)}</div>
      ${items.map(it=>`
        <button class="nav-btn" data-view="${it.id}">
          <span class="nav-ico">${it.ico}</span>${it.label}
        </button>`).join('')}
    </div>
    <div class="sidebar-foot">
      <div class="user-chip">
        <div class="user-avatar">${initials(user.name)}</div>
        <div>
          <div class="user-name">${escapeHtml(user.name)}</div>
          <div class="user-role">${escapeHtml(ROLE_LABEL[user.role]||user.role)}</div>
        </div>
      </div>
      <button class="btn btn-outline btn-sm" style="width:100%" id="logoutBtn">Log out</button>
    </div>
  `;
  sb.querySelectorAll('.nav-btn').forEach(b=>b.addEventListener('click', ()=>switchView(b.dataset.view)));
  document.getElementById('logoutBtn').addEventListener('click', ()=> Auth.logout());
}

function markActiveNav(view){
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.toggle('active', b.dataset.view===view));
}

async function switchView(view){
  currentView = view;
  markActiveNav(view);
  mount(`<div class="empty-state">Loading…</div>`);
  const map = {
    overview: renderOverview,
    residents: renderResidents,
    staff: renderStaff,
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
    mount(`<div class="panel"><div class="err-msg" style="display:block;">${escapeHtml(err.message)}</div></div>`);
  }
}

function mount(html){ document.getElementById('view').innerHTML = html; }
function header(title, sub){
  return `<div class="topbar"><div><h1>${title}</h1><div class="sub">${sub||''}</div></div></div>`;
}
async function loadResidents(){
  const list = await API.residents.list();
  residentCache = {};
  list.forEach(r=>residentCache[r.resident_id]=r);
  return list;
}
function residentName(id){ return residentCache[id] ? residentCache[id].full_name : `Resident #${id}`; }

/* ================= OVERVIEW ================= */
async function renderOverview(){
  const [residents, schedule, activeAlerts] = await Promise.all([
    loadResidents(),
    API.medicationLogs.todaySchedule().catch(()=>[]),
    API.emergencyAlerts.list({status:'ACTIVE'}).catch(()=>[]),
  ]);
  const missed = schedule.filter(s=>s.status==='MISSED'||s.status==='SKIPPED').length;
  const taken = schedule.filter(s=>s.status==='TAKEN').length;

  let extraStat = `<div class="stat-card"><div class="stat-num">${residents.length}</div><div class="stat-lbl">Residents</div></div>`;
  if(user.role==='ADMINISTRATOR'){
    const staff = await API.users.list().catch(()=>[]);
    extraStat = `<div class="stat-card"><div class="stat-num">${staff.length}</div><div class="stat-lbl">Staff accounts</div></div>`;
  }

  mount(`
    ${header('Overview', 'Welcome back, ' + escapeHtml(user.name.split(' ')[0]) + '.')}
    <div class="stat-grid">
      <div class="stat-card"><div class="stat-num">${residents.length}</div><div class="stat-lbl">Total residents</div></div>
      <div class="stat-card"><div class="stat-num">${taken}</div><div class="stat-lbl">Doses given today</div></div>
      <div class="stat-card ${missed?'warn':''}"><div class="stat-num">${missed}</div><div class="stat-lbl">Missed / skipped today</div></div>
      <div class="stat-card ${activeAlerts.length?'bad':''}"><div class="stat-num">${activeAlerts.length}</div><div class="stat-lbl">Active emergency alerts</div></div>
      ${extraStat}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Active emergency alerts</h3></div>
      ${emergencyTable(activeAlerts.slice(0,5), false)}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Today's medication schedule</h3></div>
      ${scheduleTable(schedule.slice(0,8))}
    </div>
  `);
}

/* ================= RESIDENTS ================= */
async function renderResidents(){
  const residents = await loadResidents();
  const canManage = user.role==='ADMINISTRATOR';
  mount(`
    ${header('Residents', residents.length + ' resident(s) on record')}
    <div class="panel">
      <div class="panel-head">
        <h3>Resident roster</h3>
        <div style="display:flex;gap:10px;align-items:center;">
          <input id="residentSearch" placeholder="Search name or room…" style="padding:8px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;min-width:220px;">
          ${canManage ? `<button class="btn btn-primary" id="addResidentBtn" style="padding:8px 14px;font-size:13px;white-space:nowrap;">+ Add Resident</button>` : ''}
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th style="width:60px;">ID</th>
            <th>Name</th>
            <th>Age / Gender</th>
            <th>Room</th>
            <th>Conditions</th>
            <th>Allergies</th>
            <th style="min-width:160px;">Actions</th>
          </tr>
        </thead>
        <tbody id="residentRows"></tbody>
      </table>
    </div>
  `);

  function rows(list){
    return list.length ? list.map(p=>`
      <tr>
        <td class="mono" style="font-weight:600;color:var(--muted);">#${p.resident_id}</td>
        <td><b>${escapeHtml(p.full_name)}</b></td>
        <td>${p.age} yrs &middot; ${escapeHtml(p.gender)}</td>
        <td class="mono">${escapeHtml(p.room_number)}</td>
        <td>${escapeHtml(p.medical_conditions||'—')}</td>
        <td>${escapeHtml(p.allergies||'—')}</td>
        <td>
          <div class="action-btns">
            <button class="btn btn-secondary btn-sm" onclick="viewResident(${p.resident_id})">View</button>
            ${canManage ? `
              <button class="btn btn-outline btn-sm" onclick="openEditResidentModal(${p.resident_id})">Edit</button>
              <button class="btn btn-danger btn-sm" onclick="deleteResident(${p.resident_id})">Delete</button>
            ` : ''}
          </div>
        </td>
      </tr>`).join('') : `<tr class="empty-row"><td colspan="7">No residents registered yet. ${canManage ? 'Click "+ Add Resident" above to register a resident.' : ''}</td></tr>`;
  }

  document.getElementById('residentRows').innerHTML = rows(residents);
  document.getElementById('residentSearch').addEventListener('input', async (e)=>{
    const list = await API.residents.list(e.target.value.trim());
    document.getElementById('residentRows').innerHTML = rows(list);
  });
  if(canManage) document.getElementById('addResidentBtn').addEventListener('click', openAddResidentModal);
}

async function viewResident(id){
  try {
    const r = await API.residents.get(id);
    const canManage = user.role==='ADMINISTRATOR';
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <h3 style="margin:0;">Resident Profile</h3>
        <span class="badge badge-role">Resident ID: #${r.resident_id}</span>
      </div>
      <div class="detail-card">
        <div class="detail-grid">
          <div><div class="detail-label">Full Name</div><div class="detail-val">${escapeHtml(r.full_name)}</div></div>
          <div><div class="detail-label">Room Number</div><div class="detail-val mono">${escapeHtml(r.room_number)}</div></div>
          <div><div class="detail-label">Age & Gender</div><div class="detail-val">${r.age} yrs (${escapeHtml(r.gender)})</div></div>
          <div><div class="detail-label">Blood Group</div><div class="detail-val mono">${escapeHtml(r.blood_group||'Not recorded')}</div></div>
          <div class="full"><div class="detail-label">Emergency Contact</div><div class="detail-val">${escapeHtml(r.emergency_contact||'None recorded')}</div></div>
        </div>
      </div>
      <div class="detail-card">
        <div class="detail-label">Medical Conditions</div>
        <div class="detail-val" style="margin-bottom:10px;">${escapeHtml(r.medical_conditions||'None recorded')}</div>
        <div class="detail-label">Allergies</div>
        <div class="detail-val" style="margin-bottom:10px;">${escapeHtml(r.allergies||'None known')}</div>
        <div class="detail-label">Previous Medical History</div>
        <div class="detail-val" style="margin-bottom:10px;">${escapeHtml(r.previous_medical_history||'None recorded')}</div>
        <div class="detail-label">Current Health Notes</div>
        <div class="detail-val">${escapeHtml(r.health_notes||'None recorded')}</div>
      </div>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        ${canManage ? `<button class="btn btn-primary" onclick="openEditResidentModal(${r.resident_id})">Edit Resident</button>` : ''}
        <button class="btn btn-outline" onclick="closeModal()">Close</button>
      </div>
    `, true);
  } catch(err){ toast(err.message, true); }
}

async function openEditResidentModal(id){
  try {
    const r = await API.residents.get(id);
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <h3 style="margin:0;">Edit Resident</h3>
        <span class="badge badge-role">Resident ID: #${r.resident_id}</span>
      </div>
      <form id="editResidentForm">
        <div class="form-grid">
          <div class="field full"><label>Resident ID</label><input disabled value="#${r.resident_id}" class="mono"></div>
          <div class="field full"><label>Full Name *</label><input required id="epf_name" value="${escapeHtml(r.full_name)}"></div>
          <div class="field"><label>Age *</label><input required type="number" min="1" id="epf_age" value="${r.age}"></div>
          <div class="field"><label>Room Number *</label><input required id="epf_room" value="${escapeHtml(r.room_number)}"></div>
          <div class="field"><label>Gender *</label>
            <select id="epf_gender">
              <option ${r.gender==='Female'?'selected':''}>Female</option>
              <option ${r.gender==='Male'?'selected':''}>Male</option>
              <option ${r.gender==='Other'?'selected':''}>Other</option>
            </select>
          </div>
          <div class="field"><label>Blood Group</label><input id="epf_blood" value="${escapeHtml(r.blood_group||'')}"></div>
          <div class="field full"><label>Emergency Contact</label><input id="epf_contact" value="${escapeHtml(r.emergency_contact||'')}"></div>
          <div class="field full"><label>Medical Conditions</label><input id="epf_conditions" value="${escapeHtml(r.medical_conditions||'')}"></div>
          <div class="field full"><label>Allergies</label><input id="epf_allergies" value="${escapeHtml(r.allergies||'')}"></div>
          <div class="field full"><label>Previous Medical History</label><input id="epf_history" value="${escapeHtml(r.previous_medical_history||'')}"></div>
          <div class="field full"><label>Current Health Notes</label><input id="epf_notes" value="${escapeHtml(r.health_notes||'')}"></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:16px;">
          <button type="submit" class="btn btn-primary">Update Resident</button>
          <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        </div>
      </form>
    `, true);

    document.getElementById('editResidentForm').addEventListener('submit', async e=>{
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
      } catch(err){ toast(err.message, true); }
    });
  } catch(err){ toast(err.message, true); }
}

function openAddResidentModal(){
  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
      <h3 style="margin:0;">Add Resident</h3>
      <span class="badge badge-role">New Resident</span>
    </div>
    <form id="residentForm">
      <div class="form-grid">
        <div class="field full"><label>Resident ID</label><input disabled value="(Auto-assigned by database upon saving)" class="mono" style="color:var(--muted);"></div>
        <div class="field full"><label>Full Name *</label><input required id="pf_name" placeholder="Enter resident full name"></div>
        <div class="field"><label>Age *</label><input required type="number" min="1" id="pf_age" placeholder="e.g. 78"></div>
        <div class="field"><label>Room Number *</label><input required id="pf_room" placeholder="e.g. A-105"></div>
        <div class="field"><label>Gender *</label>
          <select id="pf_gender"><option>Female</option><option>Male</option><option>Other</option></select>
        </div>
        <div class="field"><label>Blood Group</label><input id="pf_blood" placeholder="e.g. B+, O+, AB-"></div>
        <div class="field full"><label>Emergency Contact</label><input id="pf_contact" placeholder="Name, relation & phone number"></div>
        <div class="field full"><label>Medical Conditions</label><input id="pf_conditions" placeholder="e.g. Hypertension, Type 2 Diabetes"></div>
        <div class="field full"><label>Allergies</label><input id="pf_allergies" placeholder="e.g. Penicillin, Sulfa, None known"></div>
        <div class="field full"><label>Previous Medical History</label><input id="pf_history" placeholder="Previous surgeries, hospitalizations, major illnesses"></div>
        <div class="field full"><label>Current Health Notes</label><input id="pf_notes" placeholder="Daily routine, dietary restrictions, mobility aids"></div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="submit" class="btn btn-primary">Save Resident</button>
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      </div>
    </form>
  `, true);

  document.getElementById('residentForm').addEventListener('submit', async e=>{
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
    } catch(err){ toast(err.message, true); }
  });
}

async function deleteResident(id){
  if(!confirm('Are you sure you want to remove this resident and all associated records?')) return;
  try { await API.residents.remove(id); toast('Resident removed'); renderResidents(); }
  catch(err){ toast(err.message, true); }
}

/* ================= STAFF (admin) ================= */
async function renderStaff(){
  const staff = await API.users.list();
  mount(`
    ${header('Staff Accounts', 'Manage Administrator, Caretaker and Doctor accounts')}
    <div class="panel">
      <div class="panel-head">
        <h3>All accounts (${staff.length})</h3>
        <button class="btn btn-primary btn-sm" id="addStaffBtn">+ Add Staff Account</button>
      </div>
      <table>
        <thead><tr><th>Name</th><th>Email</th><th>Mobile Number</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          ${staff.length === 0 ? '<tr class="empty-row"><td colspan="6">No staff accounts registered yet.</td></tr>' : staff.map(s=>`
            <tr>
              <td><b>${escapeHtml(s.name)}</b></td>
              <td class="mono">${escapeHtml(s.email)}</td>
              <td class="mono">${escapeHtml(s.mobile_number || '—')}</td>
              <td><span class="badge badge-role">${escapeHtml(ROLE_LABEL[s.role]||s.role)}</span></td>
              <td>${s.status==='ACTIVE' ? `<span class="badge badge-taken">Active</span>` : `<span class="badge badge-missed">Inactive</span>`}</td>
              <td>
                <div class="action-btns">
                  ${s.user_id !== user.user_id ? `
                    <button class="btn btn-outline btn-sm" onclick="toggleStaffStatus(${s.user_id},'${s.status}')">${s.status==='ACTIVE'?'Deactivate':'Activate'}</button>
                    <button class="btn btn-danger btn-sm" onclick="deleteStaff(${s.user_id})">Remove</button>
                  ` : '<span class="help-text">Current User (Protected)</span>'}
                </div>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>
  `);
  document.getElementById('addStaffBtn').addEventListener('click', openAddStaffModal);
}
function openAddStaffModal(){
  openModal(`
    <h3>Add Staff Account</h3>
    <form id="staffForm">
      <div class="field"><label>Full Name *</label><input required id="sf_name" placeholder="Enter full name"></div>
      <div class="field"><label>Email Address *</label><input required type="email" id="sf_email" placeholder="Enter staff email"></div>
      <div class="field"><label>Mobile Number *</label><input required type="tel" id="sf_mobile" placeholder="Enter mobile number"></div>
      <div class="field"><label>Role *</label>
        <select id="sf_role">
          <option value="ADMINISTRATOR">Administrator</option>
          <option value="CARETAKER">Caretaker</option>
          <option value="DOCTOR">Doctor</option>
        </select>
      </div>
      <div class="field"><label>Password *</label>
        <div style="position:relative;">
          <input required type="password" id="sf_password" minlength="6" placeholder="Enter password" style="padding-right:64px;">
          <button type="button" id="toggleStaffPw" class="btn btn-outline btn-sm" style="position:absolute;right:4px;top:4px;padding:5px 9px;">Show</button>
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
  document.getElementById('staffForm').addEventListener('submit', async e=>{
    e.preventDefault();
    try {
      await API.users.create({
        name: document.getElementById('sf_name').value.trim(),
        email: document.getElementById('sf_email').value.trim(),
        mobile_number: document.getElementById('sf_mobile').value.trim(),
        password: document.getElementById('sf_password').value,
        role: document.getElementById('sf_role').value,
      });
      closeModal(); toast('Staff account created successfully'); renderStaff();
    } catch(err){ toast(err.message, true); }
  });
}
async function toggleStaffStatus(id, currentStatus){
  try { await API.users.update(id, {status: currentStatus==='ACTIVE'?'INACTIVE':'ACTIVE'}); toast('Status updated'); renderStaff(); }
  catch(err){ toast(err.message, true); }
}
async function deleteStaff(id){
  if(!confirm('Remove this staff account?')) return;
  try { await API.users.remove(id); toast('Account removed'); renderStaff(); }
  catch(err){ toast(err.message, true); }
}

/* ================= ADMINISTER MEDICATION (caretaker) ================= */
async function renderAdminister(){
  await loadResidents();
  const schedule = await API.medicationLogs.todaySchedule();
  mount(`
    ${header('Administer Medication', "Today's schedule — record every dose you give")}
    <div class="panel">
      <div class="panel-head">
        <h3>Today's Medication Schedule</h3>
        <span class="sub">${schedule.length} dose(s) scheduled for today</span>
      </div>
      ${scheduleTable(schedule, true)}
    </div>
  `);
}

function scheduleTable(schedule, actionable){
  if(!schedule.length){
    return `<div class="empty-state">No medications scheduled for today. When doctors prescribe medications for residents, their scheduled doses will automatically appear here.</div>`;
  }
  return `<table>
    <thead>
      <tr>
        <th>Resident</th>
        <th>Medicine</th>
        <th>Dosage & Qty</th>
        <th>Scheduled Time</th>
        <th>Food Instruction</th>
        <th>Status</th>
        ${actionable ? '<th style="min-width:240px;">Actions</th>' : '<th>Administered by</th>'}
      </tr>
    </thead>
    <tbody>${schedule.map(s=>`<tr>
      <td><b>${escapeHtml(s.resident_name||residentName(s.resident_id))}</b> <span class="help-text">Room ${escapeHtml(s.room_number||'')}</span></td>
      <td><b>${escapeHtml(s.medicine_name)}</b></td>
      <td>${escapeHtml(s.dosage)} &middot; <span class="help-text">${escapeHtml(s.dose_quantity||'1 Dose')}</span></td>
      <td class="mono">${(s.scheduled_time||'').slice(0,5)}</td>
      <td>${escapeHtml(s.before_after_food||'Not Applicable')}</td>
      <td><span class="badge badge-${s.status.toLowerCase()==='pending'?'skipped':s.status.toLowerCase()}">${s.status}</span></td>
      ${actionable
        ? `<td>${s.status==='PENDING' ? `
            <div class="action-btns">
              <button class="btn btn-secondary btn-sm" onclick="logDose(${s.medication_id},${s.resident_id},'${s.scheduled_time}','TAKEN')">✓ Medicine Given</button>
              <button class="btn btn-outline btn-sm" onclick="logDose(${s.medication_id},${s.resident_id},'${s.scheduled_time}','MISSED')">Missed</button>
              <button class="btn btn-danger btn-sm" onclick="openSkipModal(${s.medication_id},${s.resident_id},'${s.scheduled_time}')">Skip</button>
            </div>
          ` : `<span class="help-text">Given by <b>${escapeHtml(s.given_by_name||'Staff')}</b> at ${(s.actual_time||'').slice(0,5)}</span>`}</td>`
        : `<td>${escapeHtml(s.given_by_name||'—')}</td>`}
    </tr>`).join('')}</tbody></table>`;
}

async function logDose(medication_id, resident_id, scheduled_time, status, skip_reason){
  try {
    await API.medicationLogs.create({medication_id, resident_id, scheduled_time, status, skip_reason});
    toast(`Dose recorded as ${status}`);
    renderAdminister();
  } catch(err){ toast(err.message, true); }
}

function openSkipModal(medication_id, resident_id, scheduled_time){
  openModal(`
    <h3>Skip Reason Required</h3>
    <form id="skipForm">
      <div class="field"><label>Select or enter reason *</label>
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
        <button type="submit" class="btn btn-danger">Confirm Skip</button>
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      </div>
    </form>
  `);
  document.getElementById('skipForm').addEventListener('submit', e=>{
    e.preventDefault();
    const reason = document.getElementById('skipReason').value;
    const notes = document.getElementById('skipNotes').value.trim();
    const fullReason = notes ? `${reason} (${notes})` : reason;
    closeModal();
    logDose(medication_id, resident_id, scheduled_time, 'SKIPPED', fullReason);
  });
}

/* ================= RECORD HEALTH READING (caretaker) ================= */
async function renderRecordReading(){
  const residents = await loadResidents();
  const hasResidents = residents.length > 0;
  mount(`
    ${header('Record Health Reading', 'Vitals are checked automatically for abnormal values')}
    <div class="panel">
      ${!hasResidents ? `<div class="empty-state">No residents registered yet. Please have an administrator add a resident first before recording vitals.</div>` : `
      <div class="field" style="max-width:360px;"><label>Select Resident *</label>
        <select id="rr_patient">${residents.map(p=>`<option value="${p.resident_id}">${escapeHtml(p.full_name)} (Room ${escapeHtml(p.room_number)})</option>`).join('')}</select>
      </div>
      <div class="form-grid cols-3">
        <div class="field"><label>Blood Pressure (mmHg)</label><input id="rr_bp" placeholder="e.g. 120/80"></div>
        <div class="field"><label>Blood Sugar (mg/dL)</label><input id="rr_sugar" type="number" step="0.1" placeholder="e.g. 110"></div>
        <div class="field"><label>Heart Rate (bpm)</label><input id="rr_hr" type="number" placeholder="e.g. 72"></div>
        <div class="field"><label>Temperature (°F)</label><input id="rr_temp" type="number" step="0.1" placeholder="e.g. 98.6"></div>
        <div class="field"><label>Weight (kg)</label><input id="rr_weight" type="number" step="0.1" placeholder="e.g. 64"></div>
        <div class="field"><label>Oxygen SpO2 (%)</label><input id="rr_spo2" type="number" placeholder="e.g. 98"></div>
      </div>
      <div class="field full"><label>Clinical Notes</label><input id="rr_notes" placeholder="Optional notes on resident's condition or symptoms"></div>
      <button class="btn btn-primary" id="rr_submit" style="max-width:200px;margin-top:8px;">Save Reading</button>
      `}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Recent Readings for Selected Resident</h3></div>
      <div id="rr_recent"></div>
    </div>
  `);

  if(hasResidents){
    async function refreshRecent(){
      const pid = document.getElementById('rr_patient').value;
      if(!pid){
        document.getElementById('rr_recent').innerHTML = '<div class="empty-state">No resident selected.</div>';
        return;
      }
      const list = await API.healthReadings.list(pid);
      document.getElementById('rr_recent').innerHTML = readingsTable(list.slice(0, 10));
    }
    document.getElementById('rr_patient').addEventListener('change', refreshRecent);
    refreshRecent();

    document.getElementById('rr_submit').addEventListener('click', async ()=>{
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
      if(!body.blood_pressure && !body.blood_sugar && !body.heart_rate && !body.temperature && !body.weight && !body.spo2){
        toast('Enter at least one vital reading value', true);
        return;
      }
      try {
        const result = await API.healthReadings.create(body);
        toast(result.message);
        ['rr_bp','rr_sugar','rr_hr','rr_temp','rr_weight','rr_spo2','rr_notes'].forEach(id=>document.getElementById(id).value='');
        refreshRecent();
      } catch(err){ toast(err.message, true); }
    });
  }
}

/* ================= PRESCRIBE MEDICATION (doctor) ================= */
async function renderPrescribe(){
  const residents = await loadResidents();
  const hasResidents = residents.length > 0;
  const todayStr = new Date().toISOString().slice(0, 10);
  mount(`
    ${header('Prescribe Medication', "Add a new medication to a resident's clinical schedule")}
    <div class="panel">
      ${!hasResidents ? `<div class="empty-state">No residents registered yet. Please have an administrator add a resident first before prescribing medication.</div>` : `
      <div class="form-grid cols-3">
        <div class="field"><label>Resident *</label>
          <select id="rx_patient">${residents.map(p=>`<option value="${p.resident_id}">${escapeHtml(p.full_name)} — Room ${escapeHtml(p.room_number)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Medicine Name *</label><input id="rx_name" placeholder="e.g. Paracetamol, Metformin" required></div>
        <div class="field"><label>Purpose / Reason</label><input id="rx_purpose" placeholder="e.g. Pain relief, Type 2 Diabetes"></div>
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
        <div class="field"><label>Before / After Food</label>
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
        <div class="field"><label>Prescribed By</label><input disabled value="${escapeHtml(user.name)} (${escapeHtml(ROLE_LABEL[user.role]||user.role)})" class="mono"></div>
        <div class="field full"><label>Special Instructions</label><input id="rx_instructions" placeholder="e.g. Take with plenty of water after breakfast"></div>
      </div>
      <button class="btn btn-primary" id="rx_submit" style="max-width:240px;margin-top:8px;">+ Save Prescription</button>
      `}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Active Prescriptions</h3></div>
      <div id="rx_list"></div>
    </div>
  `);

  if(hasResidents){
    async function refreshList(){
      const meds = await API.medications.list();
      document.getElementById('rx_list').innerHTML = prescriptionsTable(meds);
    }
    refreshList();
    document.getElementById('rx_submit').addEventListener('click', async ()=>{
      const name = document.getElementById('rx_name').value.trim();
      const dosage = document.getElementById('rx_dosage').value.trim();
      if(!name || !dosage){ toast('Enter medicine name and dosage', true); return; }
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
        document.getElementById('rx_name').value = '';
        document.getElementById('rx_purpose').value = '';
        document.getElementById('rx_dosage').value = '';
        document.getElementById('rx_dose').value = '';
        document.getElementById('rx_instructions').value = '';
        refreshList();
      } catch(err){ toast(err.message, true); }
    });
  }
}

function prescriptionsTable(meds){
  if(!meds.length) return `<div class="empty-state">No active prescriptions on record.</div>`;
  const canRemove = user.role==='DOCTOR'||user.role==='ADMINISTRATOR';
  return `<table><thead><tr><th>Resident</th><th>Medicine</th><th>Dosage</th><th>Frequency</th><th>Time</th><th>Food</th><th>Start</th><th>End</th>${canRemove?'<th></th>':''}</tr></thead>
    <tbody>${meds.map(m=>`<tr>
      <td><b>${escapeHtml(residentName(m.resident_id))}</b></td>
      <td>${escapeHtml(m.medicine_name)} <span class="help-text">${escapeHtml(m.prescription_purpose||'')}</span></td>
      <td>${escapeHtml(m.dosage)} (${escapeHtml(m.dose_quantity||'1 Dose')})</td>
      <td>${escapeHtml(m.frequency)}</td>
      <td class="mono">${(m.scheduled_time||'').slice(0,5)}</td>
      <td>${escapeHtml(m.before_after_food)}</td>
      <td class="mono">${fmtDate(m.start_date)}</td>
      <td class="mono">${m.end_date?fmtDate(m.end_date):'Ongoing'}</td>
      ${canRemove ? `<td><button class="btn btn-danger btn-sm" onclick="removeMedication(${m.medication_id})">Remove</button></td>` : ''}
    </tr>`).join('')}</tbody></table>`;
}

async function removeMedication(id){
  if(!confirm('Remove this prescription from the resident schedule?')) return;
  try {
    await API.medications.remove(id);
    toast('Prescription removed');
    const meds = await API.medications.list();
    document.getElementById('rx_list').innerHTML = prescriptionsTable(meds);
  } catch(err){ toast(err.message, true); }
}

/* ================= HISTORY (doctor / admin) ================= */
async function renderHistory(){
  const residents = await loadResidents();
  const canAddHistory = user.role==='DOCTOR' || user.role==='ADMINISTRATOR';
  const hasResidents = residents.length > 0;
  mount(`
    ${header('Patient History', 'Complete clinical records, vitals, medications and emergencies per resident')}
    <div class="panel">
      ${!hasResidents ? `<div class="empty-state">No residents registered yet. Please add a resident first to view patient history.</div>` : `
      <div class="field" style="max-width:360px;"><label>Select Resident *</label>
        <select id="hs_patient">${residents.map(p=>`<option value="${p.resident_id}">${escapeHtml(p.full_name)} (Room ${escapeHtml(p.room_number)})</option>`).join('')}</select>
      </div>
      <div id="hs_summary" style="margin-top:14px;"></div>
      `}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Medical History</h3>
        ${canAddHistory && hasResidents ? `<button class="btn btn-primary btn-sm" id="addHistoryBtn">+ Add entry</button>` : ''}
      </div>
      <div id="hs_history"></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Medication Administration History</h3></div>
      <div id="hs_meds"></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Vitals / Health Readings History</h3></div>
      <div id="hs_readings"></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Emergency Alerts History</h3></div>
      <div id="hs_emergencies"></div>
    </div>
  `);

  if(hasResidents){
    async function refresh(){
      const pid = document.getElementById('hs_patient').value;
      if(!pid) return;
      const r = residentCache[pid];
      if(r){
        document.getElementById('hs_summary').innerHTML = `
          <div class="detail-card" style="margin:0;">
            <div class="detail-grid">
              <div><div class="detail-label">Resident</div><div class="detail-val">#${r.resident_id} &middot; ${escapeHtml(r.full_name)}</div></div>
              <div><div class="detail-label">Room & Age</div><div class="detail-val mono">${escapeHtml(r.room_number)} &middot; ${r.age} yrs (${escapeHtml(r.gender)})</div></div>
              <div><div class="detail-label">Blood Group</div><div class="detail-val mono">${escapeHtml(r.blood_group||'Not recorded')}</div></div>
              <div><div class="detail-label">Emergency Contact</div><div class="detail-val">${escapeHtml(r.emergency_contact||'None recorded')}</div></div>
              <div class="full"><div class="detail-label">Conditions & Allergies</div><div class="detail-val">${escapeHtml(r.medical_conditions||'—')} | Allergies: ${escapeHtml(r.allergies||'None known')}</div></div>
            </div>
          </div>
        `;
      }
      const [meds, readings, hist, alerts] = await Promise.all([
        API.medicationLogs.list(pid),
        API.healthReadings.list(pid),
        API.medicalHistory.list(pid),
        API.emergencyAlerts.list({ resident_id: pid })
      ]);
      document.getElementById('hs_meds').innerHTML = medLogsTable(meds);
      document.getElementById('hs_readings').innerHTML = readingsTable(readings);
      document.getElementById('hs_history').innerHTML = historyTable(hist);
      document.getElementById('hs_emergencies').innerHTML = emergencyTable(alerts, false);
    }
    document.getElementById('hs_patient').addEventListener('change', refresh);
    refresh();

    if(canAddHistory){
      document.getElementById('addHistoryBtn').addEventListener('click', ()=>{
        openModal(`
          <h3>Add Medical History Entry</h3>
          <form id="histForm">
            <div class="field"><label>Date *</label><input type="date" required id="hf_date"></div>
            <div class="field"><label>Condition / Clinical Event *</label><input required id="hf_condition" placeholder="e.g. Mild chest pain, Flu, Fall recovery"></div>
            <div class="field full"><label>Clinical Observations / Treatment</label><input id="hf_desc" placeholder="Observations, interventions or doctor notes"></div>
            <div style="display:flex;gap:10px;margin-top:16px;">
              <button type="submit" class="btn btn-primary">Save Entry</button>
              <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
            </div>
          </form>`);
        document.getElementById('hf_date').value = new Date().toISOString().slice(0,10);
        document.getElementById('histForm').addEventListener('submit', async e=>{
          e.preventDefault();
          try {
            await API.medicalHistory.create({
              resident_id: document.getElementById('hs_patient').value,
              date: document.getElementById('hf_date').value,
              condition_name: document.getElementById('hf_condition').value.trim(),
              description: document.getElementById('hf_desc').value.trim(),
            });
            closeModal(); toast('Medical history entry added'); refresh();
          } catch(err){ toast(err.message, true); }
        });
      });
    }
  }
}

function historyTable(list){
  if(!list.length) return `<div class="empty-state">No medical history recorded for this resident.</div>`;
  return `<table><thead><tr><th>Date</th><th>Condition / Event</th><th>Description / Treatment</th><th>Added by</th></tr></thead>
    <tbody>${list.map(h=>`<tr>
      <td class="mono">${fmtDate(h.date)}</td>
      <td><b>${escapeHtml(h.condition_name)}</b></td>
      <td>${escapeHtml(h.description||'—')}</td>
      <td>${escapeHtml(h.added_by_name||'—')}</td>
    </tr>`).join('')}</tbody></table>`;
}

/* ================= MEDICATION LOGS (admin) ================= */
async function renderMedLogs(){
  await loadResidents();
  const logs = await API.medicationLogs.list();
  mount(`${header('Medication Logs', 'Every dose administered across the facility')}<div class="panel">${medLogsTable(logs)}</div>`);
}

/* ================= HEALTH READINGS (admin) ================= */
async function renderReadings(){
  await loadResidents();
  const readings = await API.healthReadings.list();
  mount(`${header('Health Readings', 'Vitals recorded across the facility')}<div class="panel">${readingsTable(readings)}</div>`);
}

/* ================= EMERGENCY ALERTS ================= */
async function renderEmergency(){
  await loadResidents();
  const canResolve = user.role==='ADMINISTRATOR' || user.role==='DOCTOR';
  const canCreate = user.role==='CARETAKER';
  const alerts = await API.emergencyAlerts.list();
  mount(`
    ${header('Emergency Alerts', 'Active and resolved facility emergencies')}
    ${canCreate ? `<div class="panel"><button class="btn btn-danger" id="raiseAlertBtn">&#9888; Raise Emergency Alert</button></div>` : ''}
    <div class="panel">${emergencyTable(alerts, canResolve)}</div>
  `);
  if(canCreate){
    document.getElementById('raiseAlertBtn').addEventListener('click', async ()=>{
      const residents = await loadResidents();
      if(!residents.length){
        toast('No residents registered to raise alerts for', true);
        return;
      }
      openModal(`
        <h3>Raise Emergency Alert</h3>
        <form id="emForm">
          <div class="field"><label>Resident *</label>
            <select id="em_patient">${residents.map(p=>`<option value="${p.resident_id}">${escapeHtml(p.full_name)} (Room ${escapeHtml(p.room_number)})</option>`).join('')}</select>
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
            <button type="submit" class="btn btn-danger">Raise Emergency Alert</button>
            <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
          </div>
        </form>`);
      document.getElementById('emForm').addEventListener('submit', async e=>{
        e.preventDefault();
        try {
          await API.emergencyAlerts.create({
            resident_id: document.getElementById('em_patient').value,
            emergency_type: document.getElementById('em_type').value,
            priority: document.getElementById('em_priority').value,
            description: document.getElementById('em_desc').value.trim(),
          });
          closeModal(); toast('Emergency alert raised'); renderEmergency();
        } catch(err){ toast(err.message, true); }
      });
    });
  }
}

function emergencyTable(alerts, canResolve){
  if(!alerts.length) return `<div class="empty-state">No emergency alerts recorded.</div>`;
  return alerts.map(a=>`
    <div class="alert-item ${a.priority==='HIGH'?'high':'medium'} ${a.status==='RESOLVED'?'resolved':''}">
      <div>
        <div class="alert-msg">${escapeHtml(a.emergency_type)} — ${escapeHtml(a.resident_name||residentName(a.resident_id))}</div>
        <div class="alert-meta">${escapeHtml(a.description||'')} &middot; reported by ${escapeHtml(a.created_by_name||'—')} &middot; ${fmtTime(a.created_at)}</div>
        ${a.status==='RESOLVED' ? `<div class="alert-meta" style="color:var(--text-secondary);font-size:12px;margin-top:3px;">Resolved by ${escapeHtml(a.resolved_by_name||'Staff')}${a.resolved_at ? ` &middot; ${fmtTime(a.resolved_at)}` : ''}</div>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="badge badge-${a.status==='RESOLVED'?'resolved':a.priority==='HIGH'?'high':'medium'}">${a.status==='RESOLVED'?'Resolved':a.priority}</span>
        ${canResolve && a.status==='ACTIVE' ? `<button class="btn btn-secondary btn-sm" onclick="resolveEmergency(${a.alert_id})">Resolve</button>` : ''}
      </div>
    </div>`).join('');
}
async function resolveEmergency(id){
  try { await API.emergencyAlerts.resolve(id); toast('Alert resolved'); renderEmergency(); }
  catch(err){ toast(err.message, true); }
}

/* ================= NOTIFICATIONS (admin/doctor) ================= */
async function renderNotifications(){
  const list = await API.notifications.list();
  mount(`
    ${header('Notifications', 'System-generated alerts — abnormal readings and missed doses')}
    <div class="panel" id="notifPanel">${notificationsList(list)}</div>
  `);
}
function notificationsList(list){
  if(!list.length) return `<div class="empty-state">No notifications.</div>`;
  return list.map(n=>`
    <div class="alert-item ${n.severity==='HIGH'?'high':'medium'} ${n.is_read?'resolved':''}">
      <div>
        <div class="alert-msg">${escapeHtml(n.message)}</div>
        <div class="alert-meta">${escapeHtml(n.type.replace(/_/g,' '))} &middot; ${fmtTime(n.created_at)}</div>
      </div>
      ${!n.is_read ? `<button class="btn btn-secondary btn-sm" onclick="markNotifRead(${n.notification_id})">Mark read</button>` : `<span class="badge badge-resolved">Read</span>`}
    </div>`).join('');
}
async function markNotifRead(id){
  try { await API.notifications.markRead(id); renderNotifications(); }
  catch(err){ toast(err.message, true); }
}

/* ================= shared table renderers ================= */
function medLogsTable(logs){
  if(!logs.length) return `<div class="empty-state">No medication administration activity yet.</div>`;
  return `<table><thead><tr><th>Resident</th><th>Medicine</th><th>Status</th><th>Administered by</th><th>Date</th><th>Time</th><th>Skip Reason</th></tr></thead>
    <tbody>${logs.map(l=>`<tr>
      <td><b>${escapeHtml(l.resident_name||residentName(l.resident_id))}</b></td>
      <td>${escapeHtml(l.medicine_name)}</td>
      <td><span class="badge badge-${l.status.toLowerCase()}">${l.status}</span></td>
      <td>${escapeHtml(l.given_by_name||'—')}</td>
      <td class="mono">${fmtDate(l.actual_date)}</td>
      <td class="mono">${(l.actual_time||'').slice(0,5)}</td>
      <td>${escapeHtml(l.skip_reason||'—')}</td>
    </tr>`).join('')}</tbody></table>`;
}

function readingsTable(list){
  if(!list.length) return `<div class="empty-state">No health readings recorded yet.</div>`;
  return `<table><thead><tr><th>Resident</th><th>BP</th><th>Blood Sugar</th><th>Pulse</th><th>Temp</th><th>SpO2</th><th>Recorded by</th><th>Date / Time</th></tr></thead>
    <tbody>${list.map(r=>`<tr>
      <td><b>${escapeHtml(r.resident_name||residentName(r.resident_id))}</b></td>
      <td class="mono">${r.blood_pressure||'—'}</td>
      <td class="mono">${r.blood_sugar?`${r.blood_sugar} mg/dL`:'—'}</td>
      <td class="mono">${r.heart_rate?`${r.heart_rate} bpm`:'—'}</td>
      <td class="mono">${r.temperature?`${r.temperature} °F`:'—'}</td>
      <td class="mono">${r.spo2?`${r.spo2}%`:'—'}</td>
      <td>${escapeHtml(r.recorded_by_name||'—')}</td>
      <td class="mono">${fmtTime(r.recorded_at)}</td>
    </tr>`).join('')}</tbody></table>`;
}

/* ================= modal helpers ================= */
function openModal(html, isLg = false){
  const b = document.getElementById('modalBody');
  b.innerHTML = html;
  if(isLg){ b.classList.add('modal-lg'); } else { b.classList.remove('modal-lg'); }
  document.getElementById('modalBg').classList.add('show');
}
function closeModal(){
  document.getElementById('modalBg').classList.remove('show');
  document.getElementById('modalBody').classList.remove('modal-lg');
}
document.getElementById('modalBg').addEventListener('click', e=>{ if(e.target.id==='modalBg') closeModal(); });

/* ================= init ================= */
buildSidebar();
switchView((NAV[user.role]||NAV.CARETAKER)[0].id);
