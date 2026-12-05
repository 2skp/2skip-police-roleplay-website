'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { ADMIN_RANK_ID, findRank, userRank, defaultRank, isValidRank, isAdmin } = require('./ranks');
const { DEFAULT_UNIT, isValidUnit } = require('./personnel');
const { normalizeGroups } = require('./groups');
const { normalizeAssignment } = require('./org');

const DATA_DIR = path.join(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PASSWORD_KEY_FILE = path.join(DATA_DIR, '.password-key');

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

// Admin account created automatically on first startup; change the password immediately after signing in
const INITIAL_ADMIN = {
  username: '21000',
  password: '114514',
  displayName: '系统管理员',
  role: 'admin',
  rank: 'Admin',
  unit: '后勤服务部',
};

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadUsers() {
  ensureDataDir();
  if (!fs.existsSync(USERS_FILE)) return { users: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    if (!parsed || !Array.isArray(parsed.users)) return { users: [] };
    const needsMigration = parsed.users.some((user) => !user.rankId);
    // Legacy-data compatibility: admin accounts are fixed to the Admin rank; no other account may hold Admin.
    // rankId is the stored reference; rank is kept as the current display name.
    for (const user of parsed.users) {
      let rank = user.role === 'admin' ? findRank(ADMIN_RANK_ID) : userRank(user);
      if (!rank || (user.role !== 'admin' && rank.id === ADMIN_RANK_ID)) rank = defaultRank();
      // Keep an unknown rankId (e.g. ranks.json missing/broken) so it resolves again once the config is restored
      if (!user.rankId || findRank(user.rankId)) user.rankId = rank.id;
      user.rank = rank.name;
      if (!isValidUnit(user.unit)) {
        user.unit = DEFAULT_UNIT;
      }
      // Keep unknown ids so custom groups survive a missing groups.json; views filter via normalizeGroups
      user.groups = user.role === 'admin' ? [] : [...new Set((Array.isArray(user.groups) ? user.groups : []).filter((id) => typeof id === 'string' && id))];
      Object.assign(user, normalizeAssignment(user.unit, user.division, user.section));
    }
    if (needsMigration) {
      // One-time migration of rank names to ids; back up data/ first
      backupDataDir();
      saveUsers(parsed);
    }
    return parsed;
  } catch (err) {
    throw new Error(`用户数据文件读取失败：${err.message}`);
  }
}

function backupDataDir() {
  const dir = path.join(DATA_DIR, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(DATA_DIR)) {
    const src = path.join(DATA_DIR, name);
    if (name.startsWith('backup-') || !fs.statSync(src).isFile()) continue;
    fs.copyFileSync(src, path.join(dir, name));
  }
  return dir;
}

function setUserRank(user, ref) {
  const rank = user.role === 'admin' ? findRank(ADMIN_RANK_ID) : (isValidRank(ref) ? findRank(ref) : defaultRank());
  user.rankId = rank.id;
  user.rank = rank.name;
}

function saveUsers(data) {
  ensureDataDir();
  const tmp = `${USERS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, USERS_FILE);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, saltHex, hashHex] = parts;
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

let cachedPasswordKey = null;

function loadPasswordKey() {
  if (process.env.PASSWORD_VAULT_KEY) {
    return crypto.createHash('sha256').update(process.env.PASSWORD_VAULT_KEY).digest();
  }
  if (cachedPasswordKey) return cachedPasswordKey;
  ensureDataDir();
  if (fs.existsSync(PASSWORD_KEY_FILE)) {
    cachedPasswordKey = Buffer.from(fs.readFileSync(PASSWORD_KEY_FILE, 'utf8').trim(), 'hex');
  } else {
    cachedPasswordKey = crypto.randomBytes(32);
    fs.writeFileSync(PASSWORD_KEY_FILE, cachedPasswordKey.toString('hex'), { mode: 0o600 });
  }
  return cachedPasswordKey;
}

// Reversible encrypted storage (AES-256-GCM) so admins can view passwords
function encryptPassword(password) {
  if (!isValidPassword(password)) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadPasswordKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(password), 'utf8'), cipher.final()]);
  return `v1$${iv.toString('base64')}$${cipher.getAuthTag().toString('base64')}$${encrypted.toString('base64')}`;
}

function decryptPassword(payload) {
  try {
    const parts = String(payload || '').split('$');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', loadPasswordKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// Backfill the password record for legacy accounts on successful login
function syncPasswordVault(user, password) {
  if (!user || !isValidPassword(password)) return false;
  if (decryptPassword(user.passwordEnc) === password) return false;
  user.passwordEnc = encryptPassword(password);
  return true;
}

function isValidUsername(username) {
  return USERNAME_RE.test(username);
}

function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 6 && password.length <= 128;
}

function findUser(data, username) {
  const key = normalizeUsername(username);
  return data.users.find((user) => normalizeUsername(user.username) === key) || null;
}

function createUser(data, { username, password, displayName, role, rank, unit }) {
  const key = normalizeUsername(username);
  if (!isValidUsername(key)) {
    throw new Error('警号需为 3-32 位字母、数字、点、下划线或短横线');
  }
  if (!isValidPassword(password)) {
    throw new Error('密码长度需为 6-128 位');
  }
  if (findUser(data, key)) {
    throw new Error(`警号 ${key} 已存在`);
  }
  const now = new Date().toISOString();
  const user = {
    username: key,
    displayName: String(displayName || key).slice(0, 40),
    role: String(role || 'officer'),
    unit: isValidUnit(unit) ? unit : DEFAULT_UNIT,
    groups: [],
    division: '',
    section: '',
    passwordHash: hashPassword(password),
    passwordEnc: encryptPassword(password),
    createdAt: now,
    updatedAt: now,
  };
  setUserRank(user, rank);
  data.users.push(user);
  return user;
}

function updatePassword(data, username, password) {
  const user = findUser(data, username);
  if (!user) throw new Error(`用户 ${normalizeUsername(username)} 不存在`);
  if (!isValidPassword(password)) throw new Error('密码长度需为 6-128 位');
  user.passwordHash = hashPassword(password);
  user.passwordEnc = encryptPassword(password);
  user.updatedAt = new Date().toISOString();
  // Admin accounts get only one chance to change their own password
  if (user.role === 'admin') markPasswordChangeUsed(user);
  return user;
}

function markPasswordChangeUsed(user) {
  user.passwordChangeUsed = true;
  user.passwordChangedAt = new Date().toISOString();
  user.updatedAt = user.passwordChangedAt;
}

function updateRank(data, username, rank) {
  const user = findUser(data, username);
  if (!user) throw new Error(`警号 ${normalizeUsername(username)} 不存在`);
  if (!isValidRank(rank)) throw new Error('无效的职级');
  setUserRank(user, rank);
  user.updatedAt = new Date().toISOString();
  return user;
}

function updateUnit(data, username, unit) {
  const user = findUser(data, username);
  if (!user) throw new Error(`警号 ${normalizeUsername(username)} 不存在`);
  if (!isValidUnit(unit)) throw new Error('无效的部门');
  if (user.unit !== unit) {
    user.division = '';
    user.section = '';
  }
  user.unit = unit;
  user.updatedAt = new Date().toISOString();
  return user;
}

function updateAssignment(data, username, division, section) {
  const user = findUser(data, username);
  if (!user) throw new Error(`警号 ${normalizeUsername(username)} 不存在`);
  Object.assign(user, normalizeAssignment(user.unit, division, section));
  user.updatedAt = new Date().toISOString();
  return user;
}

function updateGroups(data, username, groups) {
  const user = findUser(data, username);
  if (!user) throw new Error(`警号 ${normalizeUsername(username)} 不存在`);
  user.groups = normalizeGroups(groups);
  user.updatedAt = new Date().toISOString();
  return user;
}

function removeUser(data, username) {
  const key = normalizeUsername(username);
  const index = data.users.findIndex((user) => user.username === key);
  if (index === -1) throw new Error(`用户 ${key} 不存在`);
  data.users.splice(index, 1);
}

function publicUser(user) {
  if (!user) return null;
  return {
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role || 'officer',
    rank: (userRank(user) || defaultRank()).name,
    rankId: (userRank(user) || defaultRank()).id,
    unit: isValidUnit(user.unit) ? user.unit : DEFAULT_UNIT,
    groups: normalizeGroups(user.groups),
    division: user.division || '',
    section: user.section || '',
    canAdmin: isAdmin(user),
    isSystemAdmin: user.role === 'admin',
    passwordChangeUsed: Boolean(user.passwordChangeUsed),
    createdAt: user.createdAt,
  };
}

function ensureSeedAdmin() {
  const data = loadUsers();
  if (data.users.length > 0) return null;
  createUser(data, INITIAL_ADMIN);
  saveUsers(data);
  return { ...INITIAL_ADMIN };
}

module.exports = {
  DATA_DIR,
  USERS_FILE,
  INITIAL_ADMIN,
  loadUsers,
  saveUsers,
  hashPassword,
  verifyPassword,
  normalizeUsername,
  isValidUsername,
  isValidPassword,
  findUser,
  createUser,
  updatePassword,
  markPasswordChangeUsed,
  encryptPassword,
  decryptPassword,
  syncPasswordVault,
  updateRank,
  updateUnit,
  updateGroups,
  updateAssignment,
  removeUser,
  publicUser,
  ensureSeedAdmin,
};
