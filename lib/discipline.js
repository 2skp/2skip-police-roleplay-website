'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const RECORDS_FILE = path.join(DATA_DIR, 'discipline.json');
const MAX_RECORDS = 300;

function loadRecords() {
  try {
    if (!fs.existsSync(RECORDS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8'));
    return parsed && Array.isArray(parsed.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

function saveRecords(records) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const trimmed = records.slice(0, MAX_RECORDS);
  const tmp = `${RECORDS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ records: trimmed }, null, 2), 'utf8');
  fs.renameSync(tmp, RECORDS_FILE);
  return trimmed;
}

function appendRecord(record) {
  const records = loadRecords();
  records.unshift(record);
  saveRecords(records);
  return record;
}

function removeRecord(id) {
  const records = loadRecords();
  const index = records.findIndex((item) => item.id === id);
  if (index === -1) return null;
  const [removed] = records.splice(index, 1);
  saveRecords(records);
  return removed;
}

module.exports = {
  loadRecords,
  saveRecords,
  appendRecord,
  removeRecord,
};
