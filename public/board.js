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

export const seats = Array.from({ length: 30 }, (_, index) => String(index + 1));

export function emptyBoard() {
  return { names: {}, assignments: {}, customRoles: [] };
}

export function listRoles(board) {
  const defaults = Object.entries(categories).flatMap(([category, { defaults: names }]) =>
    names.map((name, index) => ({ id: category + '-' + (index + 1), name, category })),
  );
  return [...defaults, ...board.customRoles];
}

export function addRole(board, role) {
  const normalize = (name) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const duplicate = listRoles(board).some(({ name, category }) =>
    category === role.category && normalize(name) === normalize(role.name),
  );
  if (duplicate) throw new Error('這個類別已經有同名職務。');
  board.customRoles.push(role);
}

export function setName(board, seat, name) {
  if (name) board.names[seat] = name;
  else delete board.names[seat];
}

export function setAssignment(board, role, seat) {
  if (seat) board.assignments[role] = seat;
  else delete board.assignments[role];
}
