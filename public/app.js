import {
  addRole, BoardInputError, categories, deleteRole, emptyBoard, groupAssignments,
  listRoles, orderSeats, renameRole, rosterNameLimit, setAssignment, setName,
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
let roster = {};
let visible = false;
let admin = false;
let policy;
let application;
let boardLoaded = false;
let rosterLoaded = false;
let activeCategory = 'officers';
let editingSeat = null;
let editingRole = null;
let confirmingDeletion = false;
let rosterMode;
let mode = 'connecting';
let firebase;
let user;
let stopIdentity = () => {};
let stopBoard;
let stopRoster;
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
  return ready && admin && !saving && !signing;
}

function updateControls() {
  const disabled = !canEdit();
  const editControls = '#add-role, #roles :is(select, button), #students button, #paste-roster, #import-roster';
  for (const control of document.querySelectorAll(editControls)) {
    control.disabled = disabled;
  }
  authButton.disabled = signing || saving;
}

function studentLabel(seat) {
  return roster[seat] ? seat + ' 號 · ' + roster[seat] : seat + ' 號';
}

function renderRoster(roles = listRoles(board)) {
  const search = byId('search').value.trim().normalize('NFKC').toLowerCase();
  const filter = byId('roster-filter').value;
  const seats = orderSeats(Object.keys(roster));
  const grouped = groupAssignments(board, seats, roles);

  const rows = [];
  for (const seat of seats) {
    const groups = grouped.get(seat);
    const hasRole = Boolean(groups.officers.length || groups.helpers.length);
    const name = roster[seat];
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
    if (!name || mode === 'local') {
      const edit = element('button', 'text-button', name ? '編輯姓名' : '登錄姓名');
      edit.type = 'button';
      edit.dataset.seat = seat;
      edit.disabled = !canEdit();
      edit.setAttribute('aria-label', edit.textContent + ' ' + studentLabel(seat));
      actions.append(edit);
    }
    row.append(actions);
    rows.push(row);
  }

  byId('roster-count').textContent = '顯示 ' + rows.length + ' 位，共 ' + seats.length + ' 位學生';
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
  const seats = orderSeats(Object.keys(roster));
  const assignedSeat = ({ id }) => {
    const seat = board.assignments[id];
    return seat && (!admin || Object.hasOwn(roster, seat)) ? seat : '';
  };
  byId('open-roles').textContent = roles.filter((role) => !assignedSeat(role)).length;
  for (const category of Object.keys(categories)) {
    const group = roles.filter((role) => role.category === category);
    const completed = group.filter(assignedSeat).length;
    byId(category + '-count').textContent = completed + ' / ' + group.length;
  }

  const visibleRoles = roles.filter((role) => role.category === activeCategory);
  if (!visibleRoles.length) {
    byId('roles').replaceChildren(element('p', 'muted', '這個類別目前沒有職務。'));
    return;
  }
  byId('roles').replaceChildren(...visibleRoles.map((role) => {
    const item = element('div', 'role-item');
    const seat = assignedSeat(role);
    item.classList.toggle('is-assigned', Boolean(seat));
    if (!admin) {
      item.append(element('span', 'role-name', role.name), element('span', 'muted', seat ? studentLabel(seat) : '未分配'));
      return item;
    }
    const label = element('label', 'role-name', role.name);
    label.htmlFor = 'role-' + role.id;
    const select = element('select');
    select.id = label.htmlFor;
    select.dataset.role = role.id;
    select.disabled = !canEdit();
    select.append(new Option('未分配', ''), ...seats.map((seat) => new Option(studentLabel(seat), seat)));
    select.value = seat;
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
  const showBoard = visible && boardLoaded && (!admin || rosterLoaded);
  byId('board-content').hidden = !showBoard;
  byId('roster-panel').hidden = !admin;
  byId('student-metric').hidden = !admin;
  byId('summary').hidden = !showBoard;
  byId('jump-to-roles').hidden = !showBoard;
  byId('add-role').hidden = !admin;
  byId('assignment-help').textContent = admin
    ? '為每項職務選擇學生。選擇「未分配」即可取消指派。'
    : '依職務查看分配結果。';
  if (showBoard) {
    const roles = listRoles(board);
    if (admin) renderRoster(roles);
    byId('student-count').textContent = Object.keys(roster).length;
    const assigned = roles.map(({ id }) => board.assignments[id])
      .filter((seat) => seat && (!admin || Object.hasOwn(roster, seat)));
    byId('assigned-students').textContent = new Set(assigned).size;
    renderRoles(roles);
  } else {
    byId('students').replaceChildren();
    byId('roles').replaceChildren();
  }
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

async function persist(operation) {
  if (!canEdit()) throw new Error('目前無法編輯。');
  saving = true;
  updateControls();
  message('operation-error', '');
  const status = byId('connection-status');
  const previousStatus = status.textContent;
  status.textContent = '儲存中…';

  try {
    await operation();
  } finally {
    saving = false;
    if (status.textContent === '儲存中…') status.textContent = previousStatus;
    render();
  }
}

const demoSeats = Array.from({ length: 36 }, (_, index) => String(index + 1));

function updateLocalBoard(change) {
  const next = readLocalBoard();
  change(next);
  localStorage.setItem(localKey, JSON.stringify(next));
  board = next;
  roster = Object.fromEntries(demoSeats.map((seat) => [seat, next.names?.[seat] || '']));
}

function saveChange(change, seat) {
  return persist(async () => {
    if (mode === 'local') updateLocalBoard(change);
    else {
      try {
        await firebase.saveBoard(emptyBoard, change, seat);
      } catch (error) {
        if (error.message === 'roster-seat-missing') throw new BoardInputError('這個座號已不在班級名冊中。');
        throw error;
      }
    }
  });
}

function saveRosterNames(names) {
  return persist(async () => {
    if (mode === 'local') {
      updateLocalBoard((current) => {
        current.names ??= {};
        for (const [seat, name] of names) setName(current, seat, name);
      });
      return;
    }

    const updates = new Map();
    for (const [seat, name] of names) {
      if (!Object.hasOwn(roster, seat)) throw new BoardInputError('座號 ' + seat + ' 已不在班級名冊中。');
      if (!name) throw new BoardInputError('請輸入學生姓名。');
      if (roster[seat] === name) continue;
      if (roster[seat]) throw new BoardInputError('座號 ' + seat + ' 已登錄姓名，請先核對權限中心的名冊。');
      updates.set(seat, name);
    }
    if (updates.size) await firebase.saveNames(updates);
  });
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
  editName.value = seat ? roster[seat] || '' : role?.name || '';
  editName.maxLength = seat ? rosterNameLimit : 40;
  editName.required = !seat || mode === 'cloud';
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
    ? '每行一個姓名，依名冊座號排列。也可以從試算表貼上「座號、姓名」兩欄。'
    : '上傳含「座號、姓名」兩欄的 CSV，或只含姓名一欄的 CSV。';
  const details = mode === 'cloud' ? ' 可登錄權限中心尚未填寫的姓名。' : ' 只更新有填姓名的座號。';
  message('roster-help', formats + details);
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
  const blob = new Blob([rosterCsv(board, roster)], { type: 'text/csv;charset=utf-8' });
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
    const seats = orderSeats(Object.keys(roster));
    if (rosterMode === 'paste') {
      names = pastedNames(rosterText.value, seats);
    } else {
      const file = rosterFile.files[0];
      if (!file) throw new BoardInputError('請選擇要匯入的 CSV 檔案。');
      if (file.size > maximumCsvBytes) throw new BoardInputError('CSV 檔案不得超過 128 KB。');
      names = csvNames(await file.arrayBuffer(), seats);
    }
    if (!rosterDialog.open) return;
    await saveRosterNames(names);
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
    await saveChange((current) => setAssignment(current, role, seat), seat);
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
    if (seat) await saveRosterNames(new Map([[seat, name]]));
    else {
      await saveChange((current) => {
        if (deleting) deleteRole(current, role.id);
        else if (role) renameRole(current, role.id, name);
        else addRole(current, newRole);
      });
    }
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
  roster = Object.fromEntries(demoSeats.map((seat) => [seat, board.names?.[seat] || '']));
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

let adminKnown = false;
let session = 0;
let boardProblem = false;
let rosterProblem = false;

function clearRoster() {
  stopRoster?.();
  stopRoster = undefined;
  rosterLoaded = false;
  rosterProblem = false;
  roster = {};
  byId('students').replaceChildren();
  if (rosterDialog.open) rosterDialog.close();
  if (dialog.open) dialog.close();
  message('roster-feedback', '');
}

function clearBoard() {
  stopBoard?.();
  stopBoard = undefined;
  boardLoaded = false;
  boardProblem = false;
  board = emptyBoard();
  clearRoster();
}

function refreshStatus() {
  const status = byId('connection-status');
  const identity = admin ? '管理員' : !user ? '訪客' : ({ parent: '家長', student: '學生' })[application?.role] || '已登入';
  ready = visible && boardLoaded && (!admin || rosterLoaded);
  if (boardProblem || rosterProblem) {
    status.textContent = '無法讀取';
    message('notice', '無法讀取班級資料，請重新整理後再試。');
  } else if (ready) {
    status.textContent = identity;
    message('notice', '');
  } else if (policy === undefined || !adminKnown || (user && !admin && application === undefined) || visible) {
    status.textContent = '載入中';
    message('notice', '正在確認班級資料與觀看權限。');
  } else {
    status.textContent = identity;
    let detail = '班級權限中心尚未對這個身分開放職務表。';
    if (user && !application) detail = '請先到班級權限中心申請學生或家長身分。';
    else if (user && application.status !== 'approved') detail = '這個帳號尚未取得核准，請到班級權限中心確認狀態。';
    message('notice', detail);
  }
  render();
}

function reconcileAccess() {
  const hasIdentity = user !== undefined && adminKnown;
  const guestAllowed = user === null && policy?.guest?.role === true;
  const approvedRole = user && application?.status === 'approved' && ['parent', 'student'].includes(application.role);
  const roleAllowed = approvedRole && policy?.[application.role]?.role === true;
  visible = Boolean(hasIdentity && (admin || guestAllowed || roleAllowed));

  if (!visible) clearBoard();
  else {
    const current = session;
    if (!stopBoard) {
      stopBoard = firebase.watchBoard((saved) => {
        if (current !== session || !visible) return;
        board = saved || emptyBoard();
        boardLoaded = true;
        boardProblem = false;
        refreshStatus();
      }, () => {
        if (current !== session || !visible) return;
        board = emptyBoard();
        boardLoaded = false;
        boardProblem = true;
        refreshStatus();
      });
    }
    if (!admin) clearRoster();
    else if (!stopRoster) {
      stopRoster = firebase.watchRoster((names) => {
        if (current !== session || !admin) return;
        roster = names;
        rosterLoaded = true;
        rosterProblem = false;
        refreshStatus();
      }, () => {
        if (current !== session || !admin) return;
        clearRoster();
        rosterProblem = true;
        refreshStatus();
      });
    }
  }
  refreshStatus();
}

function showUser(account) {
  const current = ++session;
  stopIdentity();
  clearBoard();
  user = account;
  admin = false;
  adminKnown = !account;
  application = account ? undefined : null;
  authButton.hidden = false;
  authButton.textContent = account ? '登出' : '以 Google 登入';
  reconcileAccess();
  if (!account) return;
  if (!account.email || !account.emailVerified) {
    adminKnown = true;
    application = null;
    reconcileAccess();
    return;
  }

  const stopAdmin = firebase.watchAdmin(account.email, (value) => {
    if (current !== session) return;
    admin = value;
    adminKnown = true;
    reconcileAccess();
  }, () => {
    if (current !== session) return;
    admin = false;
    adminKnown = true;
    reconcileAccess();
  });
  const stopApplication = firebase.watchApplication(account.uid, (value) => {
    if (current !== session) return;
    application = value;
    reconcileAccess();
  }, () => {
    if (current !== session) return;
    application = null;
    reconcileAccess();
  });
  stopIdentity = () => { stopAdmin(); stopApplication(); };
}

async function start() {
  render();
  const status = byId('connection-status');
  try {
    const response = await fetch('/__/firebase/init.json', { cache: 'no-store' });
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (response.status === 404 && local) {
      board = readLocalBoard();
      roster = Object.fromEntries(demoSeats.map((seat) => [seat, board.names?.[seat] || '']));
      mode = 'local';
      admin = visible = ready = boardLoaded = rosterLoaded = true;
      status.textContent = '本機示範';
      byId('accounts-link').hidden = true;
      byId('roster-source').textContent = '依座號查看姓名和目前擔任的職務。';
      message('notice', '本機預覽。變更會保留在這個瀏覽器。');
      render();
      return;
    }
    if (!response.ok) throw new Error('Firebase configuration unavailable');
    const config = await response.json();
    if (config.projectId !== 'class-accounts-zoe-20261206' || !config.apiKey || !config.authDomain) {
      throw new Error('Class Accounts Firebase configuration unavailable');
    }

    firebase = await connectFirebase(config);
    mode = 'cloud';
    firebase.watchPolicy((value) => {
      policy = value;
      reconcileAccess();
    }, () => {
      policy = undefined;
      reconcileAccess();
      if (!admin) message('notice', '暫時無法確認班級觀看權限，請重新整理後再試。');
    });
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
