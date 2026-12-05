'use strict';

const fs = require('fs');
const path = require('path');

const RANKS_FILE = path.join(__dirname, '..', 'data', 'ranks.json');

// Built-in defaults, highest to lowest. Used to seed data/ranks.json and as fallback when it is missing or broken.
const RANKS = [
  'Admin',
  'Chief of Police',
  'Deputy Chief II',
  'Deputy Chief I',
  'Commander',
  'Captain',
  'Lieutenant',
  'Detective III',
  'Sergeant II',
  'Detective II',
  'Sergeant I',
  'Detective I',
  'Police Officer I+1',
  'Police Officer III',
  'Police Officer II',
  'Police Officer',
];

// Rank exclusive to admin accounts; fixed, never renamed, disabled or assignable
const EXCLUSIVE_RANK = 'Admin';
const ADMIN_RANK_ID = 'admin';
const DEFAULT_RANK = 'Police Officer';

// Permission flags. Defaults reproduce the old name thresholds exactly:
// management = Deputy Chief I+ (rank admin), supervisor = Lieutenant+ (transfers, promotion form, discipline, mail broadcast),
// caseManage = Detective II+ (with 警探局), caseEdit = Sergeant I+ (own 分局 cases),
// reportReview = Sergeant I+ (own 分局 reports / 专业标准局 UOF), officerDetail = Sergeant I+ (view other officers)
const FLAGS = ['isDefault', 'management', 'supervisor', 'caseManage', 'caseEdit', 'reportReview', 'officerDetail'];
const FLAG_THRESHOLDS = {
  management: 'Deputy Chief I',
  supervisor: 'Lieutenant',
  caseManage: 'Detective II',
  caseEdit: 'Sergeant I',
  reportReview: 'Sergeant I',
  officerDetail: 'Sergeant I',
};

function slugify(name) {
  return String(name).toLowerCase()
    .replace(/\+/g, 'p').replace(/\biii\b/g, '3').replace(/\bii\b/g, '2').replace(/\bi\b/g, '1')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function defaultRanks() {
  return RANKS.map((name, index) => {
    const flags = {};
    for (const flag of FLAGS) {
      flags[flag] = flag === 'isDefault'
        ? name === DEFAULT_RANK
        : name === EXCLUSIVE_RANK || index <= RANKS.indexOf(FLAG_THRESHOLDS[flag]);
    }
    return { id: slugify(name), name, level: (RANKS.length - index) * 10, flags, disabled: false };
  });
}

function normalizeFlags(raw) {
  const flags = {};
  for (const flag of FLAGS) flags[flag] = Boolean(raw && raw[flag]);
  return flags;
}

// Returns a sanitized list or null when the data is unusable
function validateRanks(list) {
  if (!Array.isArray(list)) return null;
  const ids = new Set();
  const names = new Set();
  const levels = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.id || typeof item.name !== 'string' || !item.name.trim()) return null;
    if (!Number.isInteger(item.level) || item.level <= 0) return null;
    const nameKey = item.name.trim().toLowerCase();
    if (ids.has(item.id) || names.has(nameKey) || levels.has(item.level)) return null;
    ids.add(item.id); names.add(nameKey); levels.add(item.level);
    out.push({ id: item.id, name: item.name.trim(), level: item.level, flags: normalizeFlags(item.flags), disabled: Boolean(item.disabled) });
  }
  if (out.some((rank) => rank.name !== rank.id && ids.has(rank.name))) return null;
  const admin = out.find((rank) => rank.id === ADMIN_RANK_ID);
  if (!admin || admin.name !== EXCLUSIVE_RANK || admin.disabled) return null;
  if (out.some((rank) => rank.id !== ADMIN_RANK_ID && rank.level >= admin.level)) return null;
  const defaults = out.filter((rank) => rank.flags.isDefault && rank.id !== ADMIN_RANK_ID);
  if (defaults.length !== 1 || defaults[0].disabled) return null;
  return out.sort((a, b) => b.level - a.level);
}

let cache = null;

function writeRanks(list) {
  fs.mkdirSync(path.dirname(RANKS_FILE), { recursive: true });
  const tmp = `${RANKS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ranks: list }, null, 2), 'utf8');
  fs.renameSync(tmp, RANKS_FILE);
}

// Loads data/ranks.json once; seeds it when missing, falls back to defaults (without overwriting) when broken
function getRanks() {
  if (cache) return cache;
  if (!fs.existsSync(RANKS_FILE)) {
    cache = defaultRanks();
    try { writeRanks(cache); } catch (err) { console.error(`职级配置写入失败：${err.message}`); }
    return cache;
  }
  try {
    cache = validateRanks(JSON.parse(fs.readFileSync(RANKS_FILE, 'utf8')).ranks);
  } catch {
    cache = null;
  }
  if (!cache) {
    console.error('data/ranks.json 无效，已回退默认职级（文件未被覆盖）');
    cache = defaultRanks();
  }
  return cache;
}

function saveRanks(list) {
  const valid = validateRanks(list);
  if (!valid) throw Object.assign(new Error('职级配置无效'), { status: 400 });
  writeRanks(valid);
  cache = valid;
  return valid;
}

// Resolve a rank by id or (case-sensitive) display name
function findRank(ref) {
  if (typeof ref !== 'string' || !ref) return null;
  const list = getRanks();
  return list.find((rank) => rank.id === ref) || list.find((rank) => rank.name === ref) || null;
}

function userRank(user) {
  return user ? findRank(user.rankId) || findRank(user.rank) : null;
}

function defaultRank() {
  return getRanks().find((rank) => rank.flags.isDefault && rank.id !== ADMIN_RANK_ID);
}

function rankNames() {
  return getRanks().map((rank) => rank.name);
}

// Position from highest (0) to lowest; -1 when unknown. Accepts an id or a display name.
function rankIndex(ref) {
  const rank = findRank(ref);
  return rank ? getRanks().indexOf(rank) : -1;
}

function userLevel(user) {
  const rank = userRank(user);
  return rank ? rank.level : -1;
}

function hasRankFlag(user, flag) {
  const rank = userRank(user);
  return Boolean(rank && rank.flags[flag]);
}

// Assignable: exists, not Admin, not disabled
function isValidRank(ref) {
  const rank = findRank(ref);
  return Boolean(rank && rank.id !== ADMIN_RANK_ID && !rank.disabled);
}

function isSupervisoryRank(user) {
  return hasRankFlag(user, 'supervisor');
}

function isSystemAdmin(user) {
  return Boolean(user) && user.role === 'admin';
}

function isAdminRankUser(user) {
  const rank = userRank(user);
  return Boolean(rank && rank.id === ADMIN_RANK_ID);
}

function isRankAdmin(user) {
  if (!user || user.role === 'admin' || isAdminRankUser(user)) return false;
  return hasRankFlag(user, 'management');
}

function isAdmin(user) {
  return isSystemAdmin(user) || isRankAdmin(user);
}

// True when target is a non-admin account ranking strictly below actor
function outranks(actor, target) {
  if (!actor || !target || target.role === 'admin' || isAdminRankUser(target)) return false;
  const actorLevel = userLevel(actor);
  const targetLevel = userLevel(target);
  return actorLevel !== -1 && targetLevel !== -1 && targetLevel < actorLevel;
}

// Admin accounts always hold the Admin rank; a rank admin may only manage accounts ranking strictly below their own
function canManageUser(actor, target) {
  if (!isAdmin(actor) || !target) return false;
  if (target.role === 'admin' || isAdminRankUser(target)) return false;
  if (isSystemAdmin(actor)) return true;
  return outranks(actor, target);
}

// Assignable rank names: Admin and disabled ranks are never offered
function assignableRanks(actor) {
  if (!actor) return [];
  const usable = getRanks().filter((rank) => rank.id !== ADMIN_RANK_ID && !rank.disabled);
  if (isSystemAdmin(actor)) return usable.map((rank) => rank.name);
  if (!isRankAdmin(actor)) return [];
  const level = userLevel(actor);
  return usable.filter((rank) => rank.level < level).map((rank) => rank.name);
}

function canAssignRank(actor, ref) {
  const rank = findRank(ref);
  if (!rank || rank.id === ADMIN_RANK_ID) return false;
  return assignableRanks(actor).includes(rank.name);
}

// ---- Rank registry edits (system admin only; caller must check) ----
function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 40) throw Object.assign(new Error('职级名称需为 1-40 个字符'), { status: 400 });
  return name;
}

function cleanLevel(value) {
  if (!Number.isInteger(value) || value <= 0) throw Object.assign(new Error('级别需为正整数'), { status: 400 });
  return value;
}

function checkConflicts(list, target) {
  for (const rank of list) {
    if (rank === target) continue;
    if (rank.name.toLowerCase() === target.name.toLowerCase() || rank.id === target.name) {
      throw Object.assign(new Error('职级名称已存在'), { status: 409 });
    }
    if (rank.level === target.level) throw Object.assign(new Error('该级别数值已被占用'), { status: 409 });
  }
  if (target.id !== ADMIN_RANK_ID && target.level >= findRank(ADMIN_RANK_ID).level) {
    throw Object.assign(new Error('级别必须低于 Admin'), { status: 400 });
  }
}

function applyDefaultFlag(list, id) {
  for (const rank of list) rank.flags.isDefault = rank.id === id;
}

function createRank(body) {
  const list = getRanks().map((rank) => ({ ...rank, flags: { ...rank.flags } }));
  const name = cleanName(body && body.name);
  const level = cleanLevel(body && body.level);
  let id = slugify(name) || 'rank';
  while (list.some((rank) => rank.id === id)) id = `${slugify(name) || 'rank'}-${Math.random().toString(36).slice(2, 6)}`;
  // Without explicit flags a new rank inherits the flags of the rank directly below it (never isDefault)
  const below = list.filter((rank) => rank.level < level).sort((a, b) => b.level - a.level)[0];
  const flags = normalizeFlags(body && body.flags ? body.flags : below && below.flags);
  const wantsDefault = Boolean(body && body.flags && body.flags.isDefault);
  flags.isDefault = false;
  const created = { id, name, level, flags, disabled: false };
  checkConflicts(list, created);
  list.push(created);
  if (wantsDefault) applyDefaultFlag(list, id);
  saveRanks(list);
  return { before: null, after: findRank(id) };
}

function updateRankConfig(id, body) {
  const list = getRanks().map((rank) => ({ ...rank, flags: { ...rank.flags } }));
  const target = list.find((rank) => rank.id === id);
  if (!target) throw Object.assign(new Error('职级不存在'), { status: 404 });
  if (target.id === ADMIN_RANK_ID) throw Object.assign(new Error('Admin 职级固定，不可修改'), { status: 403 });
  const before = { ...target, flags: { ...target.flags } };
  const input = body || {};
  if (Object.prototype.hasOwnProperty.call(input, 'name')) target.name = cleanName(input.name);
  if (Object.prototype.hasOwnProperty.call(input, 'level')) target.level = cleanLevel(input.level);
  if (Object.prototype.hasOwnProperty.call(input, 'disabled')) target.disabled = Boolean(input.disabled);
  if (input.flags && typeof input.flags === 'object') {
    const wasDefault = target.flags.isDefault;
    target.flags = normalizeFlags({ ...target.flags, ...input.flags });
    if (target.flags.isDefault && !wasDefault) applyDefaultFlag(list, target.id);
  }
  checkConflicts(list, target);
  if (target.disabled && target.flags.isDefault) {
    throw Object.assign(new Error('默认职级不可停用，请先指定其他默认职级'), { status: 400 });
  }
  saveRanks(list);
  return { before, after: findRank(id) };
}

module.exports = {
  RANKS,
  RANKS_FILE,
  FLAGS,
  EXCLUSIVE_RANK,
  ADMIN_RANK_ID,
  DEFAULT_RANK,
  getRanks,
  findRank,
  userRank,
  defaultRank,
  rankNames,
  rankIndex,
  userLevel,
  hasRankFlag,
  isSupervisoryRank,
  isValidRank,
  isSystemAdmin,
  isRankAdmin,
  isAdmin,
  outranks,
  canManageUser,
  assignableRanks,
  canAssignRank,
  createRank,
  updateRankConfig,
};
