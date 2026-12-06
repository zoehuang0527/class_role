import {
  addRole, BoardInputError, categories, deleteRole, emptyBoard, groupAssignments,
  listRoles, renameRole, seats, setAssignment, setName,
} from './board.js';
import { connectFirebase } from './firebase.js';
import { csvNames, maximumCsvBytes, pastedNames, rosterCsv } from './roster-csv.js';

const byId = (id) => document.getElementById(id);
const localKey = 'class-role-board.v1';
const dialog = byId('edit-dialog');
const editName = byId('edit-name');
const authButton = byId('auth-button');
const rosterDialog = byId('roster-dialog');
const rosterFile = byId('roster-file');
const rosterText = byId('roster-text');
const saveRoster = byId('save-roster');

let board = emptyBoard();
let activeCategory = 'officers';
let editingSeat = null;
let editingRole = null;
let confirmingDeletion = false;
let rosterMode;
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
  const editControls = '#add-role, #roles :is(select, button), #students button, #paste-roster, #import-roster';
  for (const control of document.querySelectorAll(editControls)) {
    control.disabled = disabled;
  }
  byId('export-roster').disabled = disabled;
  authButton.disabled = signing || saving;
}

function studentLabel(seat) {
  return board.names[seat] ? seat + ' 號 · ' + board.names[seat] : seat + ' 號';
}

function renderRoster(roles = listRoles(board)) {
  const search = byId('search').value.trim().normalize('NFKC').toLowerCase();
  const filter = byId('roster-filter').value;
  const grouped = groupAssignments(board, roles);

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

  const visibleRoles = roles.filter((role) => role.category === activeCategory);
  if (!visibleRoles.length) {
    byId('roles').replaceChildren(element('p', 'muted', '這個類別目前沒有職務。'));
    return;
  }
  byId('roles').replaceChildren(...visibleRoles.map((role) => {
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
    const edit = element('button', 'text-button', '編輯');
    edit.type = 'button';
    edit.id = 'edit-role-' + role.id;
    edit.dataset.editRole = role.id;
    edit.disabled = !canEdit();
    edit.setAttribute('aria-label', '編輯職務 ' + role.name);
    item.append(label, edit, select);
    return item;
  }));
}

function render() {
  const focus = document.activeElement;
  const roles = listRoles(board);
  renderRoster(roles);
  renderRoles(roles);
  updateControls();

  if (focus?.dataset.role || focus?.dataset.editRole) byId(focus.id)?.focus({ preventScroll: true });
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

function showDeleteConfirmation(confirming) {
  confirmingDeletion = confirming;
  byId('name-field').hidden = confirming;
  byId('delete-role').hidden = confirming || !editingRole;
  const save = byId('save-edit');
  save.textContent = confirming ? '確認刪除' : '儲存';
  save.classList.toggle('primary', !confirming);
  save.classList.toggle('danger', confirming);
  editName.required = !confirming && !editingSeat;
  if (confirming) {
    byId('dialog-title').textContent = '刪除職務';
    message('delete-description', '確定刪除「' + editingRole.name + '」？這項職務的指派也會一併取消。');
    byId('cancel-edit').focus();
  } else {
    message('delete-description', '');
  }
  message('form-error', '');
}

function openEditor({ seat = null, role = null } = {}) {
  if (!canEdit()) return;
  editingSeat = seat;
  editingRole = role;
  showDeleteConfirmation(false);
  byId('dialog-title').textContent = seat ? '編輯 ' + seat + ' 號學生姓名' : role ? '編輯職務' : '新增職務';
  byId('field-label').textContent = seat ? '學生姓名' : '職務名稱';
  byId('category-field').hidden = Boolean(seat || role);
  byId('role-category').value = activeCategory;
  editName.value = seat ? board.names[seat] || '' : role?.name || '';
  editName.placeholder = seat ? '輸入學生姓名' : '例如「攝影」';
  dialog.showModal();
  editName.focus();
}

function openRosterEditor(source) {
  if (!canEdit()) return;
  rosterMode = source;
  byId('roster-form').reset();
  byId('roster-dialog-title').textContent = source === 'paste' ? '整班貼上' : '匯入 CSV';
  const formats = source === 'paste'
    ? '每行一個姓名，從 1 號開始。也可以從試算表貼上「座號、姓名」兩欄。'
    : '上傳含「座號、姓名」兩欄的 CSV，或只含姓名一欄的 CSV。單欄名單從 1 號開始。';
  message('roster-help', formats + ' 只會更新有填姓名的座號，職務指派會保留。');
  message('roster-form-error', '');
  byId('paste-field').hidden = source !== 'paste';
  byId('csv-field').hidden = source !== 'csv';
  rosterDialog.showModal();
  (source === 'paste' ? rosterText : rosterFile).focus();
}

byId('search').addEventListener('input', () => renderRoster());
byId('roster-filter').addEventListener('change', () => renderRoster());
byId('students').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-seat]');
  if (button) openEditor({ seat: button.dataset.seat });
});
byId('add-role').addEventListener('click', () => openEditor());
byId('delete-role').addEventListener('click', () => showDeleteConfirmation(true));
byId('cancel-edit').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', (event) => {
  if (saving) event.preventDefault();
});
byId('roles').addEventListener('click', (event) => {
  const edit = event.target.closest('button[data-edit-role]');
  if (!edit) return;
  const role = listRoles(board).find(({ id }) => id === edit.dataset.editRole);
  if (role) openEditor({ role });
});

byId('paste-roster').addEventListener('click', () => openRosterEditor('paste'));
byId('import-roster').addEventListener('click', () => openRosterEditor('csv'));
byId('cancel-roster').addEventListener('click', () => rosterDialog.close());
rosterDialog.addEventListener('cancel', (event) => {
  if (saveRoster.disabled) event.preventDefault();
});
byId('export-roster').addEventListener('click', () => {
  if (!canEdit()) return;
  const blob = new Blob([rosterCsv(board)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = '班級職務分配表.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

byId('roster-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saveRoster.disabled) return;
  const controls = rosterDialog.querySelectorAll('button, input, textarea');
  controls.forEach((control) => { control.disabled = true; });
  message('roster-form-error', '');
  try {
    let names;
    if (rosterMode === 'paste') {
      names = pastedNames(rosterText.value);
    } else {
      const file = rosterFile.files[0];
      if (!file) throw new BoardInputError('請選擇要匯入的 CSV 檔案。');
      if (file.size > maximumCsvBytes) throw new BoardInputError('CSV 檔案不得超過 128 KB。');
      names = csvNames(await file.arrayBuffer());
    }
    if (!rosterDialog.open) return;
    await saveChange((current) => {
      for (const [seat, name] of names) setName(current, seat, name);
    });
    rosterDialog.close();
    message('roster-feedback', '已更新 ' + names.size + ' 位學生的姓名。');
  } catch (error) {
    const detail = error instanceof BoardInputError ? error.message : '無法匯入名單，請再試一次。';
    message('roster-form-error', detail);
  } finally {
    controls.forEach((control) => { control.disabled = false; });
  }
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
  } catch (error) {
    const detail = error instanceof BoardInputError ? error.message : '職務分配儲存失敗，請再試一次。';
    message('operation-error', detail);
  }
  if (document.activeElement === document.body) byId(select.id)?.focus({ preventScroll: true });
});

byId('edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const seat = editingSeat;
  const role = editingRole;
  const deleting = confirmingDeletion;
  const name = editName.value.trim();
  if (!deleting && !seat && !name) {
    message('form-error', '請輸入職務名稱。');
    editName.focus();
    return;
  }

  const category = byId('role-category').value;
  const newRole = !seat && !role ? { id: 'custom-' + crypto.randomUUID(), name, category } : null;
  const controls = dialog.querySelectorAll('button, input, select');
  controls.forEach((control) => { control.disabled = true; });
  message('form-error', '');
  try {
    await saveChange((current) => {
      if (seat) setName(current, seat, name);
      else if (deleting) deleteRole(current, role.id);
      else if (role) renameRole(current, role.id, name);
      else addRole(current, newRole);
    });
    dialog.close();
    if (seat) byId('students').querySelector('[data-seat="' + seat + '"]')?.focus({ preventScroll: true });
    else if (role && !deleting) byId('edit-role-' + role.id)?.focus({ preventScroll: true });
    else {
      selectCategory(category);
      byId('add-role').focus({ preventScroll: true });
    }
  } catch (error) {
    const detail = error instanceof BoardInputError ? error.message : '儲存失敗，請再試一次。';
    message('form-error', detail);
  } finally {
    controls.forEach((control) => { control.disabled = false; });
    if (dialog.open) (deleting ? byId('cancel-edit') : editName).focus();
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
  if (rosterDialog.open) rosterDialog.close();
  message('roster-feedback', '');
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
