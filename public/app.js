import { addRole, categories, emptyBoard, listRoles, seats, setAssignment, setName } from './board.js';
import { connectFirebase } from './firebase.js';

const byId = (id) => document.getElementById(id);
const localKey = 'class-role-board.v1';
const dialog = byId('edit-dialog');
const editName = byId('edit-name');
const authButton = byId('auth-button');

let board = emptyBoard();
let activeCategory = 'officers';
let editingSeat = null;
let mode = 'connecting';
let firebase;
let user;
let unwatch;
let ready = false;
let saving = false;
let signing = false;

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function message(id, text) {
  const node = byId(id);
  node.textContent = text;
  node.hidden = !text;
}

function canEdit() {
  return ready && !saving && !signing;
}

function updateControls() {
  const disabled = !canEdit();
  for (const control of document.querySelectorAll('#add-role, #roles select, #students button')) {
    control.disabled = disabled;
  }
  authButton.disabled = signing || saving;
}

function studentLabel(seat) {
  return board.names[seat] ? seat + ' 號 · ' + board.names[seat] : seat + ' 號';
}

function renderRoster(roles = listRoles(board)) {
  const search = byId('search').value.trim().normalize('NFKC').toLowerCase();
  const filter = byId('roster-filter').value;
  const grouped = new Map(seats.map((seat) => [seat, { officers: [], helpers: [] }]));
  for (const role of roles) {
    grouped.get(board.assignments[role.id])?.[role.category].push(role.name);
  }

  const rows = [];
  let assigned = 0;

  for (const seat of seats) {
    const groups = grouped.get(seat);
    const hasRole = Boolean(groups.officers.length || groups.helpers.length);
    if (hasRole) assigned += 1;
    const name = board.names[seat];
    const matches = studentLabel(seat).normalize('NFKC').toLowerCase().includes(search);
    if (!matches || (filter === 'assigned' && !hasRole) || (filter === 'open' && hasRole)) continue;

    const row = element('tr');
    const seatCell = element('th', 'seat-cell');
    seatCell.scope = 'row';
    seatCell.append(element('span', 'seat', seat.padStart(2, '0')));
    row.append(seatCell, element('td', name ? 'student-name' : 'muted', name || '尚未填寫'));

    for (const [category, names] of Object.entries(groups)) {
      const cell = element('td');
      const badges = element('div', 'badges');
      for (const roleName of names) badges.append(element('span', 'badge ' + category, roleName));
      if (names.length) cell.append(badges);
      else cell.append(element('span', 'muted', '—'));
      row.append(cell);
    }

    const actions = element('td');
    const edit = element('button', 'text-button', '編輯姓名');
    edit.type = 'button';
    edit.dataset.seat = seat;
    edit.disabled = !canEdit();
    edit.setAttribute('aria-label', '編輯 ' + studentLabel(seat) + '的姓名');
    actions.append(edit);
    row.append(actions);
    rows.push(row);
  }

  byId('roster-count').textContent = '顯示 ' + rows.length + ' 位，共 ' + seats.length + ' 位學生';
  byId('assigned-students').textContent = assigned;
  if (!rows.length) {
    const row = element('tr');
    const cell = element('td', 'empty', '找不到符合條件的學生。');
    cell.colSpan = 5;
    row.append(cell);
    rows.push(row);
  }
  byId('students').replaceChildren(...rows);
}

function renderRoles(roles) {
  byId('open-roles').textContent = roles.filter((role) => !board.assignments[role.id]).length;
  for (const category of Object.keys(categories)) {
    const group = roles.filter((role) => role.category === category);
    const completed = group.filter((role) => board.assignments[role.id]).length;
    byId(category + '-count').textContent = completed + ' / ' + group.length;
  }

  byId('roles').replaceChildren(...roles.filter((role) => role.category === activeCategory).map((role) => {
    const item = element('div', 'role-item');
    const label = element('label', 'role-name', role.name);
    label.htmlFor = 'role-' + role.id;
    const select = element('select');
    select.id = label.htmlFor;
    select.dataset.role = role.id;
    select.disabled = !canEdit();
    select.append(new Option('未分配', ''), ...seats.map((seat) => new Option(studentLabel(seat), seat)));
    select.value = board.assignments[role.id] || '';
    item.classList.toggle('is-assigned', Boolean(select.value));
    item.append(label, select);
    return item;
  }));
}

function render() {
  const focus = document.activeElement;
  const roles = listRoles(board);
  renderRoster(roles);
  renderRoles(roles);
  updateControls();

  if (focus?.dataset.role) byId(focus.id)?.focus({ preventScroll: true });
  if (focus?.dataset.seat) {
    byId('students').querySelector('[data-seat="' + focus.dataset.seat + '"]')?.focus({ preventScroll: true });
  }
}

function selectCategory(category, focus = false) {
  activeCategory = category;
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const selected = tab.dataset.category === category;
    tab.tabIndex = selected ? 0 : -1;
    tab.setAttribute('aria-selected', String(selected));
  }
  const selected = byId('tab-' + category);
  byId('role-panel').setAttribute('aria-labelledby', selected.id);
  renderRoles(listRoles(board));
  if (focus) selected.focus();
}

function readLocalBoard() {
  const saved = localStorage.getItem(localKey);
  return saved ? JSON.parse(saved) : emptyBoard();
}

async function saveChange(change) {
  if (!canEdit()) throw new Error('目前無法編輯。');
  saving = true;
  updateControls();
  message('operation-error', '');
  const status = byId('connection-status');
  const previousStatus = status.textContent;
  status.textContent = '儲存中…';

  try {
    if (mode === 'local') {
      const next = readLocalBoard();
      change(next);
      localStorage.setItem(localKey, JSON.stringify(next));
      board = next;
    } else {
      await firebase.save(user.uid, emptyBoard, change);
    }
  } finally {
    saving = false;
    if (status.textContent === '儲存中…') status.textContent = previousStatus;
    render();
  }
}

function openEditor(seat = null) {
  if (!canEdit()) return;
  editingSeat = seat;
  byId('dialog-title').textContent = seat ? '編輯 ' + seat + ' 號學生姓名' : '新增職務';
  byId('field-label').textContent = seat ? '學生姓名' : '職務名稱';
  byId('category-field').hidden = Boolean(seat);
  byId('role-category').value = activeCategory;
  editName.required = !seat;
  editName.value = seat ? board.names[seat] || '' : '';
  editName.placeholder = seat ? '輸入學生姓名' : '例如「攝影」';
  message('form-error', '');
  dialog.showModal();
  editName.focus();
}

byId('search').addEventListener('input', () => renderRoster());
byId('roster-filter').addEventListener('change', () => renderRoster());
byId('students').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-seat]');
  if (button) openEditor(button.dataset.seat);
});
byId('add-role').addEventListener('click', () => openEditor());
byId('cancel-edit').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', (event) => {
  if (saving) event.preventDefault();
});

document.querySelector('.category-tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[role="tab"]');
  if (tab) selectCategory(tab.dataset.category);
});
document.querySelector('.category-tabs').addEventListener('keydown', (event) => {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(event.key) || !event.target.matches('[role="tab"]')) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 'officers' : event.key === 'End' ? 'helpers'
    : activeCategory === 'officers' ? 'helpers' : 'officers';
  selectCategory(next, true);
});

byId('roles').addEventListener('change', async (event) => {
  const select = event.target.closest('select[data-role]');
  if (!select) return;
  const { role } = select.dataset;
  const seat = select.value;
  try {
    await saveChange((current) => setAssignment(current, role, seat));
  } catch {
    message('operation-error', '職務分配儲存失敗，請再試一次。');
  }
  if (document.activeElement === document.body) byId(select.id)?.focus({ preventScroll: true });
});

byId('edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const seat = editingSeat;
  const name = editName.value.trim();
  if (!seat && !name) {
    message('form-error', '請輸入職務名稱。');
    editName.focus();
    return;
  }

  const category = byId('role-category').value;
  const role = { id: 'custom-' + crypto.randomUUID(), name, category };
  const controls = dialog.querySelectorAll('button, input, select');
  controls.forEach((control) => { control.disabled = true; });
  message('form-error', '');
  try {
    await saveChange((current) => {
      if (seat) setName(current, seat, name);
      else addRole(current, role);
    });
    dialog.close();
    if (seat) byId('students').querySelector('[data-seat="' + seat + '"]')?.focus({ preventScroll: true });
    else {
      selectCategory(category);
      byId('add-role').focus({ preventScroll: true });
    }
  } catch (error) {
    const duplicate = error.message === '這個類別已經有同名職務。';
    message('form-error', duplicate ? error.message : '儲存失敗，請再試一次。');
  } finally {
    controls.forEach((control) => { control.disabled = false; });
    if (dialog.open) editName.focus();
  }
});

window.addEventListener('storage', (event) => {
  if (mode !== 'local' || (event.key !== localKey && event.key !== null)) return;
  board = readLocalBoard();
  render();
});

authButton.addEventListener('click', async () => {
  signing = true;
  updateControls();
  message('operation-error', '');
  try {
    if (user) await firebase.logout();
    else await firebase.login();
  } catch (error) {
    const errors = {
      'auth/popup-blocked': '瀏覽器封鎖了登入視窗，請允許彈出式視窗後重試。',
      'auth/popup-closed-by-user': '登入視窗已關閉，請重新登入。',
      'auth/operation-not-allowed': 'Firebase 專案尚未啟用 Google 登入。',
      'auth/unauthorized-domain': '這個網站尚未列入 Firebase Authentication 的授權網域。',
    };
    message('operation-error', errors[error.code] || '登入狀態更新失敗，請再試一次。');
  } finally {
    signing = false;
    updateControls();
  }
});

function showUser(account) {
  unwatch?.();
  if (dialog.open) dialog.close();
  user = account;
  ready = false;
  board = emptyBoard();
  const status = byId('connection-status');
  authButton.hidden = false;
  authButton.textContent = account ? '登出' : '以 Google 登入';
  status.textContent = account ? '載入雲端資料…' : '尚未登入';
  message('notice', account ? '' : '請使用 Google 帳號登入，即可編輯並同步這份分配表。');
  render();
  if (!account) return;

  unwatch = firebase.watch(account.uid, (snapshot) => {
    if (user?.uid !== account.uid) return;
    if (snapshot.exists() || !snapshot.metadata.fromCache) {
      board = snapshot.exists() ? snapshot.data() : emptyBoard();
    }
    ready = !snapshot.metadata.fromCache;
    status.textContent = ready ? '雲端同步' : '等待連線';
    message('notice', ready ? '' : '正在等待 Firebase 連線。連線後即可編輯。');
    render();
  }, () => {
    ready = false;
    status.textContent = '無法連線';
    message('notice', '無法讀取 Firebase 資料，請確認 Firestore 已啟用並部署存取規則。');
    render();
  });
}

async function start() {
  render();
  const status = byId('connection-status');
  try {
    const response = await fetch('/__/firebase/init.json', { cache: 'no-store' });
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (response.status === 404 && local) {
      board = readLocalBoard();
      mode = 'local';
      ready = true;
      status.textContent = '本機儲存';
      message('notice', '本機預覽。變更會保留在這個瀏覽器。');
      render();
      return;
    }
    if (!response.ok) throw new Error('Firebase configuration unavailable');
    const config = await response.json();
    if (!config.projectId || !config.apiKey || !config.authDomain) throw new Error('Incomplete Firebase configuration');

    firebase = await connectFirebase(config);
    mode = 'cloud';
    firebase.onUser(showUser, () => {
      status.textContent = '登入服務無法連線';
      message('notice', '無法載入 Firebase 登入服務，請重新整理後再試。');
    });
  } catch {
    status.textContent = '無法載入';
    message('notice', '無法載入分配表，請檢查 Firebase 設定或重新整理。');
  }
}

start();
