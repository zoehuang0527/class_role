export const categories = {
  officers: {
    label: '班級幹部',
    defaults: '班長 副班長 風紀 副風紀 衛生 副衛生 學藝 副學藝 體育 副體育 總務 副總務 環保 副環保1 副環保2 圖書 副圖書 資訊 副資訊 輔導 聯絡簿 午餐'.split(' '),
  },
  helpers: {
    label: '小老師',
    defaults: '國文1 國文2 數學1 數學2 英文1 英文2 歷史 地理 公民 自然 本土語 視覺藝術 表演藝術 音樂 童軍 家政 生科 健教'.split(' '),
  },
};

export const rosterNameLimit = 60;
const roleNameLimit = 40;

const defaultRoles = Object.entries(categories).flatMap(([category, { defaults: names }]) =>
  names.map((name, index) => ({ id: category + '-' + (index + 1), name, category })),
);
const defaultRoleIds = new Set(defaultRoles.map(({ id }) => id));

export class BoardInputError extends Error {}

export function emptyBoard() {
  return { assignments: {}, customRoles: [] };
}

export function orderSeats(seats) {
  return [...seats].sort((first, second) => Number(first) - Number(second));
}

export function listRoles(board) {
  const changes = board.defaultRoleChanges || {};
  const defaults = defaultRoles
    .filter(({ id }) => changes[id] !== null)
    .map((role) => ({ ...role, name: changes[role.id] ?? role.name }));
  return [...defaults, ...board.customRoles];
}

function normalizeRoleName(name) {
  return name.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

function validateRoleName(board, role) {
  const normalized = normalizeRoleName(role.name);
  if (!normalized || role.name.length > roleNameLimit) {
    throw new BoardInputError('請輸入 1 至 ' + roleNameLimit + ' 個字元的職務名稱。');
  }
  const duplicate = listRoles(board).some(({ id, name, category }) =>
    id !== role.id && category === role.category && normalizeRoleName(name) === normalized,
  );
  if (duplicate) throw new BoardInputError('這個類別已經有同名職務。');
}

function requireRole(board, id) {
  const role = listRoles(board).find((role) => role.id === id);
  if (!role) throw new BoardInputError('這項職務已不存在，請重新選擇。');
  return role;
}

export function addRole(board, role) {
  validateRoleName(board, role);
  board.customRoles.push(role);
}

export function renameRole(board, id, name) {
  const role = requireRole(board, id);
  validateRoleName(board, { ...role, name });
  if (defaultRoleIds.has(id)) {
    (board.defaultRoleChanges ??= {})[id] = name;
  } else {
    board.customRoles = board.customRoles.map((role) => role.id === id ? { ...role, name } : role);
  }
}

export function deleteRole(board, id) {
  requireRole(board, id);
  if (defaultRoleIds.has(id)) {
    (board.defaultRoleChanges ??= {})[id] = null;
  } else {
    board.customRoles = board.customRoles.filter((role) => role.id !== id);
  }
  delete board.assignments[id];
}

export function groupAssignments(board, seats, roles = listRoles(board)) {
  const grouped = new Map(seats.map((seat) => [seat, { officers: [], helpers: [] }]));
  for (const role of roles) {
    grouped.get(board.assignments[role.id])?.[role.category].push(role.name);
  }
  return grouped;
}

export function setName(board, seat, name) {
  if (name) board.names[seat] = name;
  else delete board.names[seat];
}

export function setAssignment(board, role, seat) {
  requireRole(board, role);
  if (seat) board.assignments[role] = seat;
  else delete board.assignments[role];
}
