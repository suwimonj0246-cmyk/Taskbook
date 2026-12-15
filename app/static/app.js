/* TaskBook frontend - vanilla JS, no build step */
const S = { projects: [], people: [], tasks: [], today: '', view: 'dashboard', params: {} };
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem('tb_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('tb_' + k, JSON.stringify(v)); } catch {} },
};
const UI = {
  showHidden: LS.get('showHidden', false),
  groupBy: LS.get('groupBy', 'project'),
  showDone: LS.get('showDone', false),
  calMonth: null,
  calExclude: LS.get('calExclude', []),
};
const STATUS = {
  todo: { label: 'Pending', cls: '' },
  doing: { label: 'In progress', cls: 'blue' },
  waiting: { label: 'Waiting', cls: 'amber' },
  done: { label: 'Done', cls: 'green' },
  cancelled: { label: 'Cancelled', cls: '' },
};
const OPEN = ['todo', 'doing', 'waiting'];
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- api ---------- */
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401 && path !== '/login') { renderLogin(); throw new Error('login'); }
  if (!res.ok) { const t = await res.text(); toast('Error: ' + t.slice(0, 120)); throw new Error(t); }
  return res.json();
}
async function load() { Object.assign(S, await api('/state')); render(); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), 2200); }

/* ---------- helpers ---------- */
const proj = id => S.projects.find(p => p.id === id);
const isOpen = t => OPEN.includes(t.status);
const onMe = t => isOpen(t) && t.status !== 'waiting' && (t.owner || 'me') === 'me';
const waitingOthers = t => isOpen(t) && (t.status === 'waiting' || (t.owner || 'me') !== 'me');
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return iso8(d); };
const iso8 = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const overdue = t => isOpen(t) && t.due && t.due < S.today;
const dueSoon = t => isOpen(t) && t.due && t.due >= S.today && t.due <= addDays(S.today, 7);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = iso => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${MONTHS[+m - 1]} ${+d}${y != S.today.slice(0, 4) ? ' ' + y : ''}`; };
const who = n => (n === 'me' || !n) ? 'Me' : n;

function visibleProjects() { return S.projects.filter(p => UI.showHidden || !p.hidden); }
function visibleTasks() {
  return S.tasks.filter(t => {
    if (t.hidden && !UI.showHidden) return false;
    const p = proj(t.project_id);
    if (p && p.hidden && !UI.showHidden) return false;
    return true;
  });
}
function hiddenCount() { return S.projects.filter(p => p.hidden).length + S.tasks.filter(t => t.hidden).length; }
function sortTasks(list) {
  const rank = { doing: 0, todo: 1, waiting: 2, done: 3, cancelled: 4 };
  return [...list].sort((a, b) => (rank[a.status] - rank[b.status]) || ((a.due || '9999') < (b.due || '9999') ? -1 : (a.due || '9999') > (b.due || '9999') ? 1 : 0) || a.sort - b.sort);
}
function dueBadge(t) {
  if (!t.due) return '';
  const cls = overdue(t) ? 'red' : dueSoon(t) ? 'amber' : '';
  const label = t.due === S.today ? 'Today' : t.due === addDays(S.today, 1) ? 'Tomorrow' : fmtDate(t.due);
  return `<span class="pill ${cls}">📅 ${label}</span>`;
}
function hiddenBtn() {
  const n = hiddenCount();
  return `<button class="btn ${UI.showHidden ? 'on' : ''}" data-act="toggle-hidden">👁 Show / hide${n ? ` <b>${n} hidden</b>` : ''}</button>`;
}

/* ---------- router ---------- */
function route() {
  const [v, q] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?');
  S.view = v || 'dashboard';
  S.params = Object.fromEntries(new URLSearchParams(q || ''));
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.v === S.view));
  render();
}
function render() {
  const v = $('#view');
  const views = { dashboard: viewDashboard, tasks: viewTasks, calendar: viewCalendar, projects: viewProjects, settings: viewSettings };
  v.innerHTML = (views[S.view] || viewDashboard)();
  $('#fab').style.display = '';
}

/* ---------- dashboard ---------- */
function viewDashboard() {
  const tasks = visibleTasks();
  const open = tasks.filter(isOpen);
  const projs = visibleProjects();
  const activeProj = new Set(open.map(t => t.project_id)).size;
  const due7 = tasks.filter(dueSoon).length;
  const weekStart = addDays(S.today, -((new Date(S.today + 'T00:00:00').getDay() + 6) % 7));
  const doneWeek = tasks.filter(t => t.status === 'done' && (t.done_at || '').slice(0, 10) >= weekStart).length;

  const cards = projs.map(p => projectCard(p, tasks.filter(t => t.project_id === p.id))).join('');
  const orphan = tasks.filter(t => !t.project_id);

  let week = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i);
    const items = tasks.filter(t => t.due === d && t.status !== 'cancelled');
    const dt = new Date(d + 'T00:00:00');
    week += `<div class="day ${d === S.today ? 'today' : ''}"><div class="d">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i]} ${dt.getDate()}</div>
      ${items.map(t => chip(t)).join('') || ''}</div>`;
  }

  return `
  <div class="head">
    <div><h1>Dashboard</h1>
      <p class="sub">${open.length} open tasks across ${activeProj} projects · ${due7} due in the next 7 days · ${doneWeek} done this week</p></div>
    <div class="actions">${hiddenBtn()}<button class="btn primary" data-act="quick-add">＋ Quick add</button></div>
  </div>
  <div class="stats">
    <div class="stat" data-go="tasks?f=me"><div class="n">${tasks.filter(onMe).length}</div><div class="l">On me</div></div>
    <div class="stat waiting" data-go="tasks?f=waiting"><div class="n">${tasks.filter(waitingOthers).length}</div><div class="l">Waiting on others</div></div>
    <div class="stat due" data-go="tasks?f=due7"><div class="n">${due7}</div><div class="l">Due in 7 days</div></div>
    <div class="stat over" data-go="tasks?f=overdue"><div class="n">${tasks.filter(overdue).length}</div><div class="l">Overdue</div></div>
  </div>
  <h2>This week</h2>
  <div class="week">${week}</div>
  <h2>Projects</h2>
  ${cards ? `<div class="projects">${cards}</div>` : `<p class="empty">ยังไม่มีโปรเจกต์ — ไปที่ <a href="#/projects">Projects</a> เพื่อสร้าง หรือกด ＋ Quick add</p>`}
  ${orphan.filter(isOpen).length ? `<p class="sub" style="margin-top:14px">+ ${orphan.filter(isOpen).length} open tasks without a project · <a href="#/tasks?project=none">view</a></p>` : ''}
  `;
}
function projectCard(p, tasks) {
  const live = tasks.filter(t => t.status !== 'cancelled');
  const done = live.filter(t => t.status === 'done').length;
  const pct = live.length ? Math.round(done / live.length * 100) : 0;
  const od = tasks.filter(overdue).length;
  const next = sortTasks(tasks.filter(onMe))[0] || sortTasks(tasks.filter(isOpen))[0];
  return `
  <div class="pcard ${p.hidden ? 'is-hidden' : ''}" style="--pc:${esc(p.color)}" data-go="tasks?project=${p.id}">
    <div class="top"><span class="name">${esc(p.name)}</span>
      <span>${p.code ? `<span class="code">${esc(p.code)}</span>` : ''}
      <button class="icon-btn" title="${p.hidden ? 'Unhide' : 'Hide'}" data-act="hide-project" data-id="${p.id}">${p.hidden ? '🙈' : '👁'}</button></span></div>
    <div class="mini">
      <div><b>${tasks.filter(onMe).length}</b><span>On me</span></div>
      <div class="w"><b>${tasks.filter(waitingOthers).length}</b><span>Waiting on others</span></div>
    </div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div class="pmeta"><span>${done}/${live.length} done${p.end_date ? ` · ends ${fmtDate(p.end_date)}` : ''}</span>
      ${od ? `<span class="pill red">${od} overdue</span>` : ''}</div>
    <div class="next">${next ? `<span><small>NEXT</small>${esc(next.title)}</span>${next.due ? `<span class="pill">${fmtDate(next.due)}</span>` : ''}` : '<span class="sub" style="margin:0">ไม่มีงานค้าง 🎉</span>'}</div>
  </div>`;
}
function chip(t) {
  const p = proj(t.project_id);
  return `<span class="chip ${t.status === 'done' ? 'done' : ''}" style="--pc:${esc(p?.color || '#999')}" data-act="edit" data-id="${t.id}" title="${esc(t.title)}">${esc(t.title)}</span>`;
}

/* ---------- tasks ---------- */
function viewTasks() {
  const f = S.params.f || 'all';
  const q = (S.params.q || '').toLowerCase();
  let tasks = visibleTasks();
  const counts = {}; Object.keys(STATUS).forEach(k => counts[k] = tasks.filter(t => t.status === k).length);
  if (S.params.project) tasks = tasks.filter(t => S.params.project === 'none' ? !t.project_id : t.project_id === +S.params.project);
  if (S.params.status) tasks = tasks.filter(t => t.status === S.params.status);
  else if (!UI.showDone && !['all-done'].includes(f)) tasks = tasks.filter(t => isOpen(t));
  if (S.params.person) tasks = tasks.filter(t => t.owner === S.params.person || t.waiting_on === S.params.person);
  const filters = { me: onMe, waiting: waitingOthers, due7: dueSoon, overdue };
  if (filters[f]) tasks = tasks.filter(filters[f]);
  if (q) tasks = tasks.filter(t => (t.title + ' ' + t.notes + ' ' + t.tags + ' ' + t.owner + ' ' + t.waiting_on).toLowerCase().includes(q));

  const groups = groupTasks(sortTasks(tasks), UI.groupBy);
  const p = S.params.project && S.params.project !== 'none' ? proj(+S.params.project) : null;
  const fBtn = (k, label) => `<button class="btn small ${f === k ? 'on' : ''}" data-act="filter" data-f="${k}">${label}</button>`;
  const stBtn = k => `<div class="stat ${k === 'done' ? 'done' : k === 'waiting' ? 'waiting' : k === 'cancelled' ? 'over' : ''}" data-act="status-filter" data-s="${k}" style="${S.params.status === k ? 'outline:2px solid var(--green)' : ''}"><div class="n">${counts[k]}</div><div class="l">${STATUS[k].label}</div></div>`;

  return `
  <div class="head">
    <div><h1>${p ? esc(p.name) : 'Tasks'}</h1><p class="sub">${p ? `${p.code ? esc(p.code) + ' · ' : ''}<a href="#/tasks">all projects</a>` : 'ทุกงานในทุกโปรเจกต์'}${S.params.person ? ` · person: <b>${esc(S.params.person)}</b>` : ''}</p></div>
    <div class="actions">${hiddenBtn()}<button class="btn primary" data-act="quick-add">＋ Quick add</button></div>
  </div>
  <div class="stats">${['doing', 'todo', 'waiting', 'done', 'cancelled'].map(stBtn).join('')}</div>
  <div class="toolbar">
    <input type="search" id="q" placeholder="Search…" value="${esc(S.params.q || '')}">
    <select id="groupby">
      ${['project', 'status', 'owner', 'tag', 'due'].map(g => `<option value="${g}" ${UI.groupBy === g ? 'selected' : ''}>Group by ${g}</option>`).join('')}
    </select>
    <button class="btn small ${UI.showDone ? 'on' : ''}" data-act="toggle-done">✓ Show done</button>
  </div>
  <div class="toolbar">${fBtn('all', 'All')}${fBtn('me', 'On me')}${fBtn('waiting', 'Waiting on others')}${fBtn('due7', 'Due 7 days')}${fBtn('overdue', 'Overdue')}
    <select id="person"><option value="">Everyone</option>${['me', ...S.people].map(n => `<option value="${esc(n)}" ${S.params.person === n ? 'selected' : ''}>${esc(who(n))}</option>`).join('')}</select>
  </div>
  ${groups.length ? groups.map(([name, list, color]) => `
    <div class="group"><h3>${color ? `<span style="width:10px;height:10px;border-radius:3px;background:${esc(color)};display:inline-block"></span>` : ''}${esc(name)} <span class="count">${list.length}</span></h3>
      ${list.map(taskRow).join('')}</div>`).join('') : '<p class="empty">ไม่มีงานตามตัวกรองนี้</p>'}
  `;
}
function groupTasks(list, by) {
  const map = new Map();
  const add = (k, t, c) => { if (!map.has(k)) map.set(k, [k, [], c]); map.get(k)[1].push(t); };
  for (const t of list) {
    if (by === 'project') { const p = proj(t.project_id); add(p ? p.name : 'No project', t, p?.color); }
    else if (by === 'status') add(STATUS[t.status].label, t);
    else if (by === 'owner') add(t.status === 'waiting' && t.waiting_on ? 'Waiting on ' + t.waiting_on : who(t.owner), t);
    else if (by === 'tag') { const tags = (t.tags || '').split(',').filter(Boolean); (tags.length ? tags : ['(no tag)']).forEach(g => add('#' + g, t)); }
    else if (by === 'due') add(!t.due ? 'No date' : overdue(t) ? 'Overdue' : t.due === S.today ? 'Today' : dueSoon(t) ? 'Next 7 days' : t.due < S.today ? 'Past' : 'Later', t);
  }
  const arr = [...map.values()];
  if (by === 'project') { const order = S.projects.map(p => p.name); arr.sort((a, b) => (order.indexOf(a[0]) + 999 * (a[0] === 'No project')) - (order.indexOf(b[0]) + 999 * (b[0] === 'No project'))); }
  if (by === 'due') { const o = ['Overdue', 'Today', 'Next 7 days', 'Later', 'Past', 'No date']; arr.sort((a, b) => o.indexOf(a[0]) - o.indexOf(b[0])); }
  return arr;
}
function taskRow(t) {
  const p = proj(t.project_id);
  const tags = (t.tags || '').split(',').filter(Boolean).map(g => `<span class="pill">#${esc(g)}</span>`).join('');
  return `<div class="task ${t.status}">
    <button class="check" data-act="toggle" data-id="${t.id}" title="Done">${t.status === 'done' ? '✓' : ''}</button>
    <div class="body" data-act="edit" data-id="${t.id}">
      <div class="title">${esc(t.title)}${t.hidden ? ' 🙈' : ''}</div>
      <div class="meta">
        ${t.status !== 'todo' ? `<span class="pill ${STATUS[t.status].cls}">${STATUS[t.status].label}</span>` : ''}
        ${dueBadge(t)}
        ${UI.groupBy !== 'project' && p ? `<span style="color:${esc(p.color)}">● ${esc(p.code || p.name)}</span>` : ''}
        ${t.owner && t.owner !== 'me' ? `<span>👤 ${esc(t.owner)}</span>` : ''}
        ${t.waiting_on ? `<span>⏳ ${esc(t.waiting_on)}</span>` : ''}
        ${tags}${t.notes ? '<span>📝</span>' : ''}
      </div>
    </div></div>`;
}

/* ---------- calendar ---------- */
function viewCalendar() {
  const base = UI.calMonth || S.today.slice(0, 7);
  const [y, m] = base.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const tasks = visibleTasks().filter(t => t.due && t.status !== 'cancelled' && !UI.calExclude.includes(t.project_id || 0));
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const iso = iso8(d);
    const items = tasks.filter(t => t.due === iso);
    cells += `<div class="cell ${d.getMonth() !== m - 1 ? 'out' : ''} ${iso === S.today ? 'today' : ''}">
      <div class="d">${d.getDate()}</div>${items.slice(0, 4).map(chip).join('')}${items.length > 4 ? `<span class="sub" style="font-size:11px;margin:0">+${items.length - 4} more</span>` : ''}</div>`;
  }
  const projChips = [...visibleProjects(), { id: 0, name: 'No project', color: '#999' }].map(p =>
    `<button class="btn small ${UI.calExclude.includes(p.id) ? '' : 'on'}" style="--pc:${esc(p.color)}" data-act="cal-toggle" data-id="${p.id}">${esc(p.code || p.name)}</button>`).join('');
  return `
  <div class="head"><div><h1>Calendar</h1><p class="sub">${MONTHS[m - 1]} ${y} · กดชื่อโปรเจกต์เพื่อแสดง/ซ่อน</p></div>
    <div class="actions"><button class="btn" data-act="cal-move" data-n="-1">‹</button><button class="btn" data-act="cal-today">Today</button><button class="btn" data-act="cal-move" data-n="1">›</button></div></div>
  <div class="chips" style="margin-bottom:12px">${projChips}</div>
  <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div>`;
}

/* ---------- projects ---------- */
function viewProjects() {
  const rowsHtml = S.projects.map((p, i) => `
    <div class="prow" data-id="${p.id}">
      <div class="order"><button class="icon-btn" data-act="move-project" data-id="${p.id}" data-n="-1" ${i === 0 ? 'disabled' : ''}>▲</button>
        <button class="icon-btn" data-act="move-project" data-id="${p.id}" data-n="1" ${i === S.projects.length - 1 ? 'disabled' : ''}>▼</button></div>
      <input value="${esc(p.name)}" data-field="name" placeholder="Name">
      <input value="${esc(p.code)}" data-field="code" placeholder="Code e.g. PRJ-2026-044">
      <input class="x-end" type="date" value="${esc(p.end_date)}" data-field="end_date" title="End date">
      <input class="x-color" type="color" value="${esc(p.color)}" data-field="color">
      <div class="actions"><button class="btn small" data-act="hide-project" data-id="${p.id}">${p.hidden ? '🙈 Hidden' : '👁 Shown'}</button>
        <button class="btn small danger" data-act="del-project" data-id="${p.id}">Delete</button></div>
    </div>`).join('');
  return `
  <div class="head"><div><h1>Projects</h1><p class="sub">ชั้นบนสุดของงาน · แก้ไขแล้วบันทึกอัตโนมัติ</p></div></div>
  <div class="card"><form id="new-project" class="form">
    <label>Project name<input name="name" required placeholder="เช่น Line 3 OEE improvement"></label>
    <label>Code<input name="code" placeholder="PRJ-2026-001"></label>
    <label>End date<input name="end_date" type="date"></label>
    <label>Color<input name="color" type="color" value="#2f6f62"></label>
    <div class="full"><button class="btn primary">＋ Add project</button></div>
  </form></div>
  <div class="rowlist">${rowsHtml || '<p class="empty">ยังไม่มีโปรเจกต์</p>'}</div>`;
}

/* ---------- settings ---------- */
function viewSettings() {
  return `
  <div class="head"><div><h1>Settings</h1><p class="sub">ทีม · สำรองข้อมูล · วิธีใช้ Quick add</p></div></div>
  <div class="card"><h2 style="margin-top:0">Team</h2>
    <p class="sub">ใช้กับ <code>@ชื่อ</code> (มอบหมาย) และ <code>&gt;ชื่อ</code> (รอคนนี้อยู่)</p>
    <div class="chips">${S.people.map(n => `<span class="btn small"><a href="#/tasks?person=${encodeURIComponent(n)}" style="text-decoration:none">${esc(n)}</a> <button class="icon-btn" data-act="del-person" data-name="${esc(n)}">✕</button></span>`).join('')}</div>
    <form id="new-person" class="toolbar"><input type="search" name="name" placeholder="Add name…"><button class="btn">Add</button></form>
  </div>
  <div class="card syntax"><h2 style="margin-top:0">Quick add syntax</h2>
    <p>หนึ่งบรรทัด = หนึ่งงาน ใส่ token ตรงไหนของบรรทัดก็ได้</p>
    <ul>
      <li><code>+PRJ-2026-044</code> หรือ <code>+line3</code> — โปรเจกต์ (code หรือชื่อขึ้นต้น) · บรรทัดที่มีแค่ <code>+code</code> = สลับโปรเจกต์ให้บรรทัดถัดไป</li>
      <li><code>@Korn</code> — มอบหมายให้ (ไม่ใส่ = ตัวเอง)</li>
      <li><code>&gt;Boss</code> — รอคนนี้อยู่ (สถานะ Waiting)</li>
      <li><code>!fri</code> <code>!tomorrow</code> <code>!+3</code> <code>!20/12</code> <code>!2026-12-20</code> — วันครบกำหนด</li>
      <li><code>#pm</code> <code>#safety</code> — แท็ก · <code>*</code> — กำลังทำ</li>
    </ul>
    <p>ตัวอย่าง: <code>Calibrate pressure sensor M-07 +line3 @Tan !fri #pm</code></p>
  </div>
  <div class="card"><h2 style="margin-top:0">Backup</h2>
    <div class="actions"><a class="btn" href="/api/export">⬇ Export JSON</a>
      <label class="btn">⬆ Import JSON<input type="file" id="import" accept=".json" hidden></label>
      <button class="btn" data-act="logout">Log out</button></div>
    <p class="sub">Import จะ <b>แทนที่</b> ข้อมูลทั้งหมด — export เก็บไว้ก่อนเสมอ</p>
  </div>`;
}

/* ---------- modals ---------- */
function openModal(html) { $('#modal-card').innerHTML = html; $('#modal').classList.remove('hidden'); setTimeout(() => $('#modal-card [autofocus]')?.focus(), 30); }
function closeModal() { $('#modal').classList.add('hidden'); }
function projectOptions(sel) { return `<option value="">— No project —</option>` + S.projects.map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}${p.code ? ' · ' + esc(p.code) : ''}</option>`).join(''); }

function quickAdd() {
  const def = S.params.project && S.params.project !== 'none' ? +S.params.project : null;
  openModal(`<h2>＋ Quick add</h2>
    <form id="qa-form">
      <label class="sub" style="display:block;margin:0 0 6px">Default project
        <select name="project_id" style="margin-left:6px;border:1px solid var(--line);border-radius:8px;padding:4px 8px">${projectOptions(def)}</select></label>
      <textarea class="qa" name="text" autofocus placeholder="หนึ่งบรรทัด = หนึ่งงาน&#10;Core switch config template @Korn !fri #network&#10;Check spare parts stock >Boss !+3&#10;+PRJ-2026-045&#10;Kick-off meeting !tomorrow *"></textarea>
      <p class="sub" style="font-size:13px">+project · @owner · &gt;waiting on · !due · #tag · * in progress — ดูเพิ่มที่ Settings · Ctrl/⌘+Enter เพื่อบันทึก</p>
      <div class="mfoot"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Add tasks</button></div>
    </form>`);
}
function editTask(id) {
  const t = id ? S.tasks.find(x => x.id === id) : { title: '', status: 'todo', owner: 'me', project_id: S.params.project ? +S.params.project : null };
  if (!t) return;
  const people = ['me', ...S.people];
  openModal(`<h2>${id ? 'Edit task' : 'New task'}</h2>
    <form id="task-form" class="form" data-id="${id || ''}">
      <label class="full">Title<input name="title" value="${esc(t.title)}" required autofocus></label>
      <label>Project<select name="project_id">${projectOptions(t.project_id)}</select></label>
      <label>Status<select name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${t.status === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
      <label>Owner<input name="owner" list="people" value="${esc(t.owner || 'me')}"></label>
      <label>Waiting on<input name="waiting_on" list="people" value="${esc(t.waiting_on || '')}" placeholder="ชื่อคนที่รออยู่"></label>
      <label>Due<input name="due" type="date" value="${esc(t.due || '')}"></label>
      <label>Tags<input name="tags" value="${esc(t.tags || '')}" placeholder="pm,safety"></label>
      <label class="full">Notes<textarea name="notes" rows="4">${esc(t.notes || '')}</textarea></label>
      <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="hidden" ${t.hidden ? 'checked' : ''}> Hide this task</label>
      <datalist id="people">${people.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="mfoot full">${id ? `<button type="button" class="btn danger" data-act="del-task" data-id="${id}">Delete</button>` : '<span></span>'}
        <span class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></span></div>
    </form>`);
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act],[data-go]');
  if (!el) { if (e.target.id === 'modal') closeModal(); return; }
  if (el.dataset.act) e.stopPropagation();
  const act = el.dataset.act, id = +el.dataset.id;
  if (!act && el.dataset.go) { location.hash = '#/' + el.dataset.go; return; }
  switch (act) {
    case 'quick-add': quickAdd(); break;
    case 'close': closeModal(); break;
    case 'edit': editTask(id); break;
    case 'toggle-hidden': UI.showHidden = !UI.showHidden; LS.set('showHidden', UI.showHidden); render(); break;
    case 'toggle-done': UI.showDone = !UI.showDone; LS.set('showDone', UI.showDone); render(); break;
    case 'filter': setParam('f', el.dataset.f === 'all' ? '' : el.dataset.f); break;
    case 'status-filter': setParam('status', S.params.status === el.dataset.s ? '' : el.dataset.s); break;
    case 'toggle': {
      const t = S.tasks.find(x => x.id === id);
      const status = t.status === 'done' ? 'todo' : 'done';
      Object.assign(t, await api('/tasks/' + id, { method: 'PATCH', body: { status } }));
      render(); toast(status === 'done' ? 'Done ✓' : 'Reopened'); break;
    }
    case 'del-task':
      if (!confirm('Delete this task?')) return;
      await api('/tasks/' + id, { method: 'DELETE' }); closeModal(); await load(); toast('Deleted'); break;
    case 'hide-project': {
      const p = proj(id);
      Object.assign(p, await api('/projects/' + id, { method: 'PATCH', body: { hidden: p.hidden ? 0 : 1 } }));
      render(); toast(p.hidden ? 'Project hidden' : 'Project shown'); break;
    }
    case 'del-project':
      if (!confirm('Delete this project AND all its tasks?')) return;
      await api('/projects/' + id, { method: 'DELETE' }); await load(); break;
    case 'move-project': {
      const ids = S.projects.map(p => p.id); const i = ids.indexOf(id), j = i + +el.dataset.n;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      await api('/projects/reorder', { method: 'POST', body: { ids } }); await load(); break;
    }
    case 'cal-move': { const [y, m] = (UI.calMonth || S.today.slice(0, 7)).split('-').map(Number); const d = new Date(y, m - 1 + +el.dataset.n, 1); UI.calMonth = iso8(d).slice(0, 7); render(); break; }
    case 'cal-today': UI.calMonth = null; render(); break;
    case 'cal-toggle': { const ex = new Set(UI.calExclude); ex.has(id) ? ex.delete(id) : ex.add(id); UI.calExclude = [...ex]; LS.set('calExclude', UI.calExclude); render(); break; }
    case 'del-person': await api('/people/' + encodeURIComponent(el.dataset.name), { method: 'DELETE' }); await load(); break;
    case 'logout': await api('/logout', { method: 'POST', body: {} }); location.reload(); break;
  }
});
function setParam(k, v) { const p = { ...S.params }; if (v) p[k] = v; else delete p[k]; const q = new URLSearchParams(p).toString(); location.hash = '#/' + S.view + (q ? '?' + q : ''); }

document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, data = Object.fromEntries(new FormData(f));
  if (f.id === 'qa-form') {
    const r = await api('/tasks/bulk', { method: 'POST', body: { text: data.text, project_id: data.project_id ? +data.project_id : null } });
    closeModal(); await load(); toast(`Added ${r.created.length} task${r.created.length === 1 ? '' : 's'}`);
  } else if (f.id === 'task-form') {
    const body = { ...data, project_id: data.project_id ? +data.project_id : null, hidden: data.hidden ? 1 : 0, owner: data.owner || 'me' };
    if (body.status === 'waiting' && !body.waiting_on && body.owner !== 'me') body.waiting_on = body.owner;
    if (f.dataset.id) await api('/tasks/' + f.dataset.id, { method: 'PATCH', body });
    else await api('/tasks', { method: 'POST', body });
    closeModal(); await load(); toast('Saved');
  } else if (f.id === 'new-project') {
    await api('/projects', { method: 'POST', body: data }); await load(); toast('Project added');
  } else if (f.id === 'new-person') {
    if (data.name) { await api('/people', { method: 'POST', body: { name: data.name } }); await load(); }
  } else if (f.id === 'login-form') {
    try { await api('/login', { method: 'POST', body: { password: data.password } }); start(); } catch { toast('รหัสผ่านไม่ถูกต้อง'); }
  }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'groupby') { UI.groupBy = el.value; LS.set('groupBy', el.value); render(); }
  else if (el.id === 'person') setParam('person', el.value);
  else if (el.id === 'import' && el.files[0]) {
    if (!confirm('Replace ALL data with this file?')) return;
    const text = await el.files[0].text();
    await fetch('/api/import', { method: 'POST', body: text, headers: { 'Content-Type': 'application/json' } });
    await load(); toast('Imported');
  } else if (el.dataset.field) {
    const pid = +el.closest('.prow').dataset.id;
    await api('/projects/' + pid, { method: 'PATCH', body: { [el.dataset.field]: el.value } });
    Object.assign(proj(pid), { [el.dataset.field]: el.value }); toast('Saved');
  }
});
let qTimer;
document.addEventListener('input', e => {
  if (e.target.id === 'q') { clearTimeout(qTimer); const v = e.target.value; qTimer = setTimeout(() => { setParam('q', v); setTimeout(() => { const q = $('#q'); if (q) { q.focus(); q.setSelectionRange(v.length, v.length); } }, 0); }, 300); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !$('#modal').classList.contains('hidden')) $('#modal-card form')?.requestSubmit();
  if (e.key === 'n' && !e.target.closest('input,textarea,select') && $('#modal').classList.contains('hidden')) { e.preventDefault(); quickAdd(); }
});
$('#fab').addEventListener('click', quickAdd);
window.addEventListener('hashchange', route);

/* ---------- boot ---------- */
function renderLogin() {
  $('#fab').style.display = 'none';
  $('#view').innerHTML = `<div class="login"><h1>📒 TaskBook</h1><form id="login-form"><input type="password" name="password" placeholder="Password" autofocus><button class="btn primary">Log in</button></form></div>`;
}
async function start() {
  const me = await api('/me');
  if (me.auth_required && !me.logged_in) return renderLogin();
  await load(); route();
}
start();
setInterval(() => { if (document.visibilityState === 'visible' && $('#modal').classList.contains('hidden') && !document.activeElement?.closest('input,textarea,select')) load().catch(() => {}); }, 60000);
