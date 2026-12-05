'use strict';

const fs = require('fs');
const path = require('path');

// Role groups: cross-department qualifications an officer can hold in addition to rank and unit.
// Built-in defaults used to seed data/groups.json and as fallback; ids are stored on user records and never change.
const GROUPS = [
  { id: 'fto', name: 'FTO 带训官', short: 'FTO' },
  { id: 'swat', name: 'SWAT 特警队', short: 'SWAT' },
  { id: 'k9', name: 'K9 警犬队', short: 'K9' },
  { id: 'asd', name: '空中支援', short: 'ASD' },
  { id: 'motor', name: '摩托车队', short: 'MOTOR' },
  { id: 'traffic', name: '交通执法', short: 'TRAFFIC' },
  { id: 'recruitment', name: '招募组', short: 'RECRUIT' },
  { id: 'ia', name: '内务调查', short: 'IA' },
  { id: 'reserve', name: '预备警员', short: 'RESERVE' },
  { id: 'probation', name: '试用期警员', short: 'PROBIE' },
];

const GROUPS_FILE = path.join(__dirname, '..', 'data', 'groups.json');

function defaultGroups() {
  return GROUPS.map((group) => ({ ...group, disabled: false }));
}

// Returns a sanitized list or null when the data is unusable
function validateGroups(list) {
  if (!Array.isArray(list)) return null;
  const ids = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !/^[a-z0-9-]+$/.test(item.id) || ids.has(item.id)) return null;
    if (typeof item.name !== 'string' || !item.name.trim() || typeof item.short !== 'string' || !item.short.trim()) return null;
    ids.add(item.id);
    out.push({ id: item.id, name: item.name.trim(), short: item.short.trim(), disabled: Boolean(item.disabled) });
  }
  return out;
}

let cache = null;

function writeGroups(list) {
  fs.mkdirSync(path.dirname(GROUPS_FILE), { recursive: true });
  const tmp = `${GROUPS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ groups: list }, null, 2), 'utf8');
  fs.renameSync(tmp, GROUPS_FILE);
}

// Loads data/groups.json once; seeds it when missing, falls back to defaults (without overwriting) when broken
function getGroups() {
  if (cache) return cache;
  if (!fs.existsSync(GROUPS_FILE)) {
    cache = defaultGroups();
    try { writeGroups(cache); } catch (err) { console.error(`资格章配置写入失败：${err.message}`); }
    return cache;
  }
  try {
    cache = validateGroups(JSON.parse(fs.readFileSync(GROUPS_FILE, 'utf8')).groups);
  } catch {
    cache = null;
  }
  if (!cache) {
    console.error('data/groups.json 无效，已回退默认资格章（文件未被覆盖）');
    cache = defaultGroups();
  }
  return cache;
}

function saveGroups(list) {
  const valid = validateGroups(list);
  if (!valid) throw Object.assign(new Error('资格章配置无效'), { status: 400 });
  writeGroups(valid);
  cache = valid;
  return valid;
}

function findGroup(id) {
  return getGroups().find((group) => group.id === id) || null;
}

function isValidGroup(id) {
  return Boolean(findGroup(id));
}

// Keep only registered ids (disabled ones included, so existing holders keep them), deduplicated, in registry order
function normalizeGroups(input) {
  if (!Array.isArray(input)) return [];
  const wanted = new Set(input.filter((id) => typeof id === 'string'));
  return getGroups().filter((group) => wanted.has(group.id)).map((group) => group.id);
}

// For assignment: disabled groups can be kept by current holders but not newly granted
function assignableGroups(input, current) {
  const had = new Set(Array.isArray(current) ? current : []);
  return normalizeGroups(input).filter((id) => !findGroup(id).disabled || had.has(id));
}

// ---- Group registry edits (system admin only; caller must check) ----
function cleanText(value, label, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) throw Object.assign(new Error(`${label}需为 1-${max} 个字符`), { status: 400 });
  return text;
}

function checkConflicts(list, target) {
  for (const group of list) {
    if (group === target) continue;
    if (group.name.toLowerCase() === target.name.toLowerCase()) throw Object.assign(new Error('资格章名称已存在'), { status: 409 });
    if (group.short.toLowerCase() === target.short.toLowerCase()) throw Object.assign(new Error('资格章简称已存在'), { status: 409 });
  }
}

function createGroup(body) {
  const list = getGroups().map((group) => ({ ...group }));
  const input = body || {};
  const name = cleanText(input.name, '资格章名称', 40);
  const short = cleanText(input.short, '简称', 16);
  const base = short.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'group';
  let id = base;
  while (list.some((group) => group.id === id)) id = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  const created = { id, name, short, disabled: false };
  checkConflicts(list, created);
  list.push(created);
  saveGroups(list);
  return { before: null, after: findGroup(id) };
}

// Rename / change short name / disable; the id never changes, so assigned accounts are unaffected
function updateGroupConfig(id, body) {
  const list = getGroups().map((group) => ({ ...group }));
  const target = list.find((group) => group.id === id);
  if (!target) throw Object.assign(new Error('资格章不存在'), { status: 404 });
  const before = { ...target };
  const input = body || {};
  if (Object.prototype.hasOwnProperty.call(input, 'name')) target.name = cleanText(input.name, '资格章名称', 40);
  if (Object.prototype.hasOwnProperty.call(input, 'short')) target.short = cleanText(input.short, '简称', 16);
  if (Object.prototype.hasOwnProperty.call(input, 'disabled')) target.disabled = Boolean(input.disabled);
  checkConflicts(list, target);
  saveGroups(list);
  return { before, after: findGroup(id) };
}

function deleteGroupConfig(id) {
  const before = findGroup(id);
  if (!before) throw Object.assign(new Error('资格章不存在'), { status: 404 });
  saveGroups(getGroups().filter((group) => group.id !== id));
  return { before: { ...before }, after: null };
}

function hasGroup(user, id) {
  return Boolean(user) && Array.isArray(user.groups) && user.groups.includes(id);
}

module.exports = {
  GROUPS,
  GROUPS_FILE,
  getGroups,
  findGroup,
  isValidGroup,
  assignableGroups,
  createGroup,
  updateGroupConfig,
  deleteGroupConfig,
  normalizeGroups,
  hasGroup,
};
