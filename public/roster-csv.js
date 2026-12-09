import { BoardInputError, groupAssignments, orderSeats, rosterNameLimit } from './board.js';

const seatHeaders = ['座號', 'seat', 'seatnumber', 'number'];
const nameHeaders = ['姓名', '學生姓名', 'name', 'studentname'];
export const maximumCsvBytes = 128 * 1024;

function parseCsv(text) {
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
  const rows = [];
  let position = 0;

  while (position < text.length) {
    const row = [];
    let separator;
    do {
      field.lastIndex = position;
      const match = field.exec(text);
      if (!match) throw new BoardInputError('CSV 第 ' + (rows.length + 1) + ' 筆的引號格式有誤。');
      const [, quoted, plain, delimiter] = match;
      row.push(quoted === undefined ? plain : quoted.replace(/""/g, '"'));
      position = field.lastIndex;
      separator = delimiter;
    } while (separator === ',');
    rows.push(row);
  }
  return rows;
}

function headerKey(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
}

function readNames(rows, seats) {
  const first = rows.findIndex((row) => row.some((value) => value.trim()));
  if (first === -1) throw new BoardInputError('找不到可以匯入的學生姓名。');

  const headers = rows[first].map(headerKey);
  const nameHeader = headers.findIndex((header) => nameHeaders.includes(header));
  const seatHeader = headers.findIndex((header) => seatHeaders.includes(header));
  const hasHeader = nameHeader !== -1;
  const start = hasHeader ? first + 1 : first;
  const columnCount = rows[first].length;
  const seatColumn = hasHeader ? seatHeader : columnCount === 2 ? 0 : -1;
  const nameColumn = hasHeader ? nameHeader : columnCount === 2 ? 1 : 0;
  const names = new Map();

  for (const [index, row] of rows.slice(start).entries()) {
    if (row.every((value) => !value.trim())) continue;
    const record = '第 ' + (start + index + 1) + ' 筆';
    if (!hasHeader && (columnCount > 2 || row.length > columnCount)) {
      throw new BoardInputError(record + '的欄位數有誤。請使用「姓名」或「座號、姓名」兩欄。');
    }
    const name = (row[nameColumn] || '').trim();
    if (!name) continue;

    const enteredSeat = seatColumn === -1
      ? seats[index] || ''
      : (row[seatColumn] || '').trim().normalize('NFKC').replace(/\s*號$/u, '');
    const seat = /^\d+$/.test(enteredSeat) ? String(Number(enteredSeat)) : '';
    if (!seats.includes(seat)) throw new BoardInputError(record + '的座號不在班級名冊中。');
    if (names.has(seat)) throw new BoardInputError('座號 ' + seat + ' 出現多次，請確認名單。');
    if (name.length > rosterNameLimit || /[\r\n\t]/.test(name)) {
      throw new BoardInputError(record + '的姓名須為單行，且最多 ' + rosterNameLimit + ' 個字元。');
    }
    names.set(seat, name);
  }
  if (!names.size) throw new BoardInputError('找不到可以匯入的學生姓名。');
  return names;
}

export function pastedNames(text, seats) {
  const rows = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).map((line) => line.split('\t'));
  return readNames(rows, seats);
}

export function csvNames(buffer, seats) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      text = new TextDecoder('big5', { fatal: true }).decode(buffer);
    } catch {
      throw new BoardInputError('無法讀取編碼。請將檔案另存為 UTF-8 CSV。');
    }
  }
  return readNames(parseCsv(text.replace(/^\uFEFF/, '')), seats);
}

function escapeCell(value) {
  // Excel can evaluate formula-like values even when the CSV cell is quoted.
  const safeValue = /^\s*[=+@-]/u.test(value.normalize('NFKC')) ? "'" + value : value;
  return '"' + safeValue.replace(/"/g, '""') + '"';
}

export function rosterCsv(board, roster) {
  const seats = orderSeats(Object.keys(roster));
  const grouped = groupAssignments(board, seats);
  const rows = [
    ['座號', '學生姓名', '班級幹部', '小老師'],
    ...seats.map((seat) => {
      const { officers, helpers } = grouped.get(seat);
      return [seat, roster[seat] || '', officers.join('、'), helpers.join('、')];
    }),
  ];
  return '\uFEFF' + rows.map((row) => row.map(escapeCell).join(',')).join('\r\n') + '\r\n';
}
