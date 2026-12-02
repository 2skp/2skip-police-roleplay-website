'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const TRANSFERS_FILE = path.join(DATA_DIR, 'personnel-transfers.json');
const MAX_TRANSFER_RECORDS = 300;

// Available departments
const UNITS = [
  '局长办公室',
  '行政服务局',
  '专业标准局',
  '人事部',
  '警探局',
  '反恐与特种作战局',
  '培训局',
  '公共关系局',
  '中央行动局',
  '后勤服务部',
];

// Default department for officers without an assignment
const DEFAULT_UNIT = '待分配';

function isValidUnit(unit) {
  return unit === DEFAULT_UNIT || UNITS.includes(unit);
}

function loadTransfers() {
  try {
    if (!fs.existsSync(TRANSFERS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(TRANSFERS_FILE, 'utf8'));
    return parsed && Array.isArray(parsed.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

function saveTransfers(records) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const trimmed = records.slice(0, MAX_TRANSFER_RECORDS);
  const tmp = `${TRANSFERS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ records: trimmed }, null, 2), 'utf8');
  fs.renameSync(tmp, TRANSFERS_FILE);
  return trimmed;
}

function appendTransfer(record) {
  const records = loadTransfers();
  records.unshift(record);
  saveTransfers(records);
  return records;
}

module.exports = {
  UNITS,
  DEFAULT_UNIT,
  isValidUnit,
  loadTransfers,
  saveTransfers,
  appendTransfer,
};
