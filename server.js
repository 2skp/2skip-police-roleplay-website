'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const {
  DATA_DIR,
  loadUsers,
  saveUsers,
  findUser,
  verifyPassword,
  normalizeUsername,
  publicUser,
  ensureSeedAdmin,
  createUser,
  updatePassword,
  updateRank,
  updateUnit,
  updateGroups,
  updateAssignment,
  isValidPassword,
  decryptPassword,
  syncPasswordVault,
  markPasswordChangeUsed,
} = require('./lib/store');

const {
  ADMIN_RANK_ID,
  getRanks,
  findRank,
  rankNames,
  rankIndex,
  hasRankFlag,
  outranks,
  isValidRank,
  isAdmin,
  isSupervisoryRank,
  isSystemAdmin,
  canManageUser,
  assignableRanks,
  canAssignRank,
  createRank,
  updateRankConfig,
} = require('./lib/ranks');

function isAdminRankRef(ref) {
  const rank = findRank(ref);
  return Boolean(rank && rank.id === ADMIN_RANK_ID);
}

const {
  UNITS,
  DEFAULT_UNIT,
  isValidUnit,
  loadTransfers,
  appendTransfer,
} = require('./lib/personnel');
const { getGroups, normalizeGroups, assignableGroups, createGroup, updateGroupConfig, deleteGroupConfig } = require('./lib/groups');
const { ORG, isValidAssignment, formatAssignment } = require('./lib/org');
const {
  MAX_RECIPIENTS,
  MAX_SUBJECT,
  MAX_BODY,
  listMail,
  unreadCount,
  appendMail,
  updateMail,
} = require('./lib/mail');
const {
  REPORT_TYPES,
  STATUSES: REPORT_STATUSES,
  getType: getReportType,
  validateReport,
  loadReports,
  findReport,
  createReport,
  updateReport,
  reviewReport,
  removeReport,
} = require('./lib/reports');

const { buildOfficerDocuments } = require('./lib/officer-docs');

const {
  listTemplates,
  getTemplate,
  validateSubmission,
  loadSubmissions,
  appendSubmission,
  removeSubmission,
  createSubmission,
} = require('./lib/forms');

const {
  loadRecords,
  appendRecord,
  removeRecord,
} = require('./lib/discipline');

const {
  FORM_TYPES,
  CASE_TYPES,
  CASE_STATUSES,
  OPERATIONAL_STATUS,
  INTELLIGENCE_RELIABILITY,
  normalizeFormType,
  loadCases,
  findCase,
  createCase,
  updateCase,
  updateCaseStatus,
  updateCaseOwner,
  removeCase,
} = require('./lib/cases');

const {
  createPromotionReportPdf,
  createDisciplineReportPdf,
  createTransferReportPdf,
} = require('./lib/pdf');

const { createCaseXlsx } = require('./lib/case-xlsx');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
// The encrypted deployment bundle injects an in-memory file system at startup; site files never touch disk
const VIRTUAL_FILES = global.__LSPD_VFS__ || null;
const COOKIE_NAME = 'lapd_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 5 * 60 * 1000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function loadSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const secretFile = path.join(DATA_DIR, '.session-secret');
  if (fs.existsSync(secretFile)) {
    return fs.readFileSync(secretFile, 'utf8').trim();
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  return secret;
}

const SESSION_SECRET = loadSessionSecret();

function logEvent(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, status, payload, headers = {}) {
  send(res, status, JSON.stringify(payload), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
}

function getClientIp(req) {
  const raw = req.socket.remoteAddress || 'unknown';
  return String(raw).replace(/^::ffff:/, '');
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const result = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    let value = part.slice(index + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // Preserve the original value
    }
    result[name] = value;
  }
  return result;
}

function signSession(user) {
  const payload = Buffer.from(
    JSON.stringify({ u: user.username, exp: Date.now() + SESSION_TTL_MS }),
    'utf8'
  ).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function getSessionUser(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const index = token.lastIndexOf('.');
  if (index <= 0) return null;

  const payload = token.slice(0, index);
  const signature = token.slice(index + 1);
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    const user = findUser(loadUsers(), data.u);
    return publicUser(user);
  } catch {
    return null;
  }
}

function sessionCookie(token, maxAgeSeconds) {
  const parts = [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (process.env.COOKIE_SECURE === '1') parts.push('Secure');
  return parts.join('; ');
}

// Login failure limit (in memory, reset on restart)
const failures = new Map();

function rateKey(req, username) {
  return `${getClientIp(req)}|${username}`;
}

function getLockRemainingMs(key) {
  const entry = failures.get(key);
  if (!entry || !entry.lockUntil) return 0;
  return Math.max(0, entry.lockUntil - Date.now());
}

function registerFailure(key) {
  const entry = failures.get(key) || { fails: 0, lockUntil: 0 };
  entry.fails += 1;
  if (entry.fails >= MAX_FAILED_ATTEMPTS) {
    entry.fails = 0;
    entry.lockUntil = Date.now() + LOCK_DURATION_MS;
  }
  failures.set(key, entry);
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of failures) {
    if (entry.lockUntil && entry.lockUntil < now && entry.fails === 0) failures.delete(key);
  }
}, 10 * 60 * 1000).unref();

const DUMMY_SALT = crypto.randomBytes(16);

function dummyVerify(password) {
  // Run an equally expensive hash even when the user does not exist, to prevent account probing via response timing
  try {
    crypto.scryptSync(password, DUMMY_SALT, 64, { N: 16384, r: 8, p: 1 });
  } catch {
    // Ignore
  }
  return false;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('请求内容过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('请求数据格式不正确'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function handleLogin(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const username = normalizeUsername(body.username);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    return sendJson(res, 400, { error: '请输入警号和密码' });
  }
  if (username.length > 64 || password.length > 128) {
    return sendJson(res, 400, { error: '警号或密码格式不正确' });
  }

  const key = rateKey(req, username);
  const lockRemaining = getLockRemainingMs(key);
  if (lockRemaining > 0) {
    const seconds = Math.ceil(lockRemaining / 1000);
    return sendJson(
      res,
      429,
      { error: `尝试次数过多，请在 ${Math.ceil(seconds / 60)} 分钟后重试` },
      { 'Retry-After': String(seconds) }
    );
  }

  const data = loadUsers();
  const user = findUser(data, username);
  const isValid = user ? verifyPassword(password, user.passwordHash) : dummyVerify(password);

  if (!isValid || !user) {
    registerFailure(key);
    logEvent(`登录失败 ip=${getClientIp(req)} username=${username || '(空)'}`);
    return sendJson(res, 401, { error: '警号或密码错误' });
  }

  // Backfill the stored password for legacy accounts after their first successful login so admins can view it
  if (syncPasswordVault(user, password)) {
    try {
      saveUsers(data);
    } catch (err) {
      console.error(err);
    }
  }

  failures.delete(key);
  logEvent(
    `登录成功 ip=${getClientIp(req)} username=${user.username} role=${user.role}`
  );
  return sendJson(
    res,
    200,
    { ok: true, user: publicUser(user) },
    { 'Set-Cookie': sessionCookie(signSession(user), Math.floor(SESSION_TTL_MS / 1000)) }
  );
}

function handleLogout(req, res) {
  logEvent(`登出 ip=${getClientIp(req)}`);
  return sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
}

function handleMe(req, res) {
  const user = getSessionUser(req);
  if (!user) return sendJson(res, 401, { error: '未登录或登录已过期' });
  return sendJson(res, 200, { user });
}

function requireAdmin(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendJson(res, 401, { error: '未登录或登录已过期' });
    return null;
  }
  if (!isAdmin(user)) {
    sendJson(res, 403, { error: '无权访问账号管理' });
    return null;
  }
  return user;
}

// Ranks flagged caseManage (default Detective II+) in the Detective Bureau may manage all records
const CASE_MANAGER_UNIT = '警探局';

function canManageCases(user) {
  if (!user) return false;
  if (isAdmin(user)) return true;
  if (user.unit !== CASE_MANAGER_UNIT) return false;
  return hasRankFlag(user, 'caseManage');
}

// Who may edit / change status / delete a case record:
// the creator, case managers (detective bureau Detective II+ or admin),
// or a caseEdit rank (default Sergeant I+) of the case's own 分局 (unit + division must both match).
function canEditCase(user, record) {
  if (!user || !record) return false;
  if (record.createdBy === user.username) return true;
  if (canManageCases(user)) return true;
  const division = publicUser(user).division;
  if (!division || !record.ownerDivision) return false;
  if (record.ownerUnit !== user.unit || record.ownerDivision !== division) return false;
  return hasRankFlag(user, 'caseEdit');
}

// officerDetail ranks (default Sergeant I+) may view other officers' account details
function canViewOtherOfficers(user) {
  return hasRankFlag(user, 'officerDetail');
}

function handleAdminUsers(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const canViewOthers = canViewOtherOfficers(actor);
  const data = loadUsers();
  // Ranks below Sergeant can only see their own account
  const visibleUsers = canViewOthers
    ? data.users
    : data.users.filter((user) => user.username === actor.username);
  const users = visibleUsers
    .slice()
    .sort(
      (a, b) =>
        rankIndex(a.rank) - rankIndex(b.rank) ||
        a.username.localeCompare(b.username, undefined, { numeric: true })
    )
    .map((user) => ({
      ...publicUser(user),
      canManage: canManageUser(actor, user),
      canViewDetail: canViewOthers || user.username === actor.username,
      ...(isSystemAdmin(actor) ? { password: decryptPassword(user.passwordEnc) } : {}),
    }));

  return sendJson(res, 200, {
    actor: {
      username: actor.username,
      rank: actor.rank,
      isSystemAdmin: isSystemAdmin(actor),
      canManage: isAdmin(actor),
      canViewOthers,
      passwordChangeUsed: Boolean(actor.passwordChangeUsed),
    },
    ranks: rankNames(),
    assignableRanks: assignableRanks(actor),
    units: UNITS,
    defaultUnit: DEFAULT_UNIT,
    groups: getGroups(),
    org: ORG,
    users,
  });
}

async function handleAdminCreateUser(req, res) {
  const actor = requireAdmin(req, res);
  if (!actor) return;

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const username = normalizeUsername(body.username);
  const password = typeof body.password === 'string' ? body.password : '';
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const rank = typeof body.rank === 'string' ? body.rank : '';
  const unit = typeof body.unit === 'string' ? body.unit : '';

  if (!username) return sendJson(res, 400, { error: '请输入警号' });
  if (!displayName) return sendJson(res, 400, { error: '请输入姓名' });
  if (!password) return sendJson(res, 400, { error: '请输入初始密码' });
  if (!isValidRank(rank) && !isAdminRankRef(rank)) return sendJson(res, 400, { error: '请选择职级' });
  if (!isValidUnit(unit)) return sendJson(res, 400, { error: '请选择部门' });
  if (isAdminRankRef(rank)) {
    return sendJson(res, 403, { error: 'Admin 为管理员账号专属职级，不可分配' });
  }
  if (!canAssignRank(actor, rank)) {
    return sendJson(res, 403, { error: '不能创建与自己同级或更高职级的账号' });
  }

  const data = loadUsers();
  if (findUser(data, username)) {
    return sendJson(res, 409, { error: `警号 ${username} 已存在，无法重复注册` });
  }
  let created;
  try {
    created = createUser(data, {
      username,
      password,
      displayName,
      role: 'officer',
      rank,
      unit,
    });
  } catch (err) {
    return sendJson(res, 400, { error: err.message || '创建失败' });
  }

  saveUsers(data);
  logEvent(
    `创建账号 actor=${actor.username} target=${created.username} rank=${created.rank} unit=${created.unit} ip=${getClientIp(req)}`
  );
  return sendJson(res, 201, { user: publicUser(created) });
}

async function handleAdminUpdateProfile(req, res, badge) {
  const actor = requireAdmin(req, res);
  if (!actor) return;

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const rank = typeof body.rank === 'string' ? body.rank : '';
  const unit = typeof body.unit === 'string' ? body.unit : '';
  if (!isValidRank(rank) && !isAdminRankRef(rank)) return sendJson(res, 400, { error: '请选择职级' });
  if (!isValidUnit(unit)) return sendJson(res, 400, { error: '请选择部门' });
  // groups is optional; when omitted the officer's role groups stay unchanged
  const hasGroupsField = Object.prototype.hasOwnProperty.call(body, 'groups');
  if (hasGroupsField && !Array.isArray(body.groups)) {
    return sendJson(res, 400, { error: '身份组格式不正确' });
  }
  const groups = hasGroupsField ? normalizeGroups(body.groups) : null;
  const hasDivisionField = Object.prototype.hasOwnProperty.call(body, 'division');
  if (hasDivisionField && !isValidAssignment(unit, body.division, body.section)) {
    return sendJson(res, 400, { error: '分局或科组不属于所选部门' });
  }

  const data = loadUsers();
  const target = findUser(data, badge);
  if (!target) return sendJson(res, 404, { error: '账号不存在' });

  if (target.role === 'admin') {
    return sendJson(res, 403, { error: '管理员账号的信息不可修改' });
  }
  if (isAdminRankRef(rank)) {
    return sendJson(res, 403, { error: 'Admin 为管理员账号专属职级，不可分配' });
  }
  if (!canManageUser(actor, target)) {
    return sendJson(res, 403, { error: '无权修改与自己同级或更高级别的账号' });
  }
  if (!canAssignRank(actor, rank)) {
    return sendJson(res, 403, { error: '不能将账号职级调整到与自己同级或更高' });
  }

  updateRank(data, target.username, rank);
  let updated = updateUnit(data, target.username, unit);
  if (groups) updated = updateGroups(data, target.username, assignableGroups(groups, target.groups));
  // division/section are optional; when omitted they stay unchanged (reset automatically if the unit changed)
  if (hasDivisionField) {
    updated = updateAssignment(data, target.username, body.division, body.section);
  }
  saveUsers(data);
  logEvent(
    `调整账号信息 actor=${actor.username}/${actor.rank} target=${updated.username} rank=${rank} unit=${formatAssignment(updated)} groups=${updated.groups.join('|') || '-'} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { user: publicUser(updated) });
}

async function handleSelfPassword(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  if (!isSystemAdmin(actor)) {
    return sendJson(res, 403, { error: '仅管理员账号可修改自己的密码' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const currentPassword =
    typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (!currentPassword || !newPassword) {
    return sendJson(res, 400, { error: '请填写当前密码与新密码' });
  }
  if (!isValidPassword(newPassword)) {
    return sendJson(res, 400, { error: '新密码长度需为 6-128 位' });
  }

  const data = loadUsers();
  const user = findUser(data, actor.username);
  if (!user) return sendJson(res, 404, { error: '账号不存在' });
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    return sendJson(res, 400, { error: '当前密码不正确' });
  }
  if (user.passwordChangeUsed) {
    return sendJson(res, 403, { error: '管理员账号仅有一次修改自己密码的机会，已使用' });
  }
  if (currentPassword === newPassword) {
    return sendJson(res, 400, { error: '新密码不能与当前密码相同' });
  }

  updatePassword(data, user.username, newPassword);
  markPasswordChangeUsed(user);
  saveUsers(data);
  logEvent(`管理员修改本人密码 account=${user.username} ip=${getClientIp(req)}`);
  return sendJson(res, 200, { ok: true, user: publicUser(user) });
}

function handleOfficerDocuments(req, res, badge) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const data = loadUsers();
  const target = findUser(data, badge);
  if (!target) return sendJson(res, 404, { error: '警员不存在' });

  const isSelf = actor.username === target.username;
  if (!isSelf && !canViewOtherOfficers(actor)) {
    return sendJson(res, 403, { error: '仅一级警司及以上职级可查看其他警员详情' });
  }
  const includeSensitive = isSelf || isAdmin(actor);

  return sendJson(res, 200, {
    officer: publicUser(target),
    groupNames: Object.fromEntries(getGroups().map((group) => [group.id, group.name])),
    viewer: {
      username: actor.username,
      isAdmin: isAdmin(actor),
      isSelf,
    },
    permissions: {
      forms: includeSensitive,
      discipline: includeSensitive,
    },
    documents: buildOfficerDocuments(target, { includeSensitive }),
  });
}

function handlePersonnel(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const data = loadUsers();
  const users = data.users
    .slice()
    .sort(
      (a, b) =>
        rankIndex(a.rank) - rankIndex(b.rank) ||
        a.username.localeCompare(b.username, undefined, { numeric: true })
    )
    .map((user) => ({
      ...publicUser(user),
      canDispatch: canDispatchOfficer(actor, user),
    }));

  return sendJson(res, 200, {
    actor: {
      username: actor.username,
      displayName: actor.displayName,
      rank: actor.rank,
      canDispatch: isSupervisoryRank(actor),
      canViewOthers: canViewOtherOfficers(actor),
    },
    units: UNITS,
    defaultUnit: DEFAULT_UNIT,
    org: ORG,
    users,
    records: loadTransfers(),
  });
}

// Only Lieutenant and above may transfer non-admin accounts that rank strictly below them to another department
function canDispatchOfficer(actor, target) {
  return isSupervisoryRank(actor) && outranks(actor, target);
}

async function handlePersonnelTransfer(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  if (!isSupervisoryRank(actor)) {
    return sendJson(res, 403, { error: '仅警督及以上可执行人事调遣' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const username = normalizeUsername(body.username);
  const unit = typeof body.unit === 'string' ? body.unit : '';
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
  const division = typeof body.division === 'string' ? body.division : '';
  const section = typeof body.section === 'string' ? body.section : '';

  if (!username) return sendJson(res, 400, { error: '请选择调遣对象' });
  if (!isValidUnit(unit) || unit === DEFAULT_UNIT) {
    return sendJson(res, 400, { error: '请选择目标部门' });
  }
  if (!isValidAssignment(unit, division, section)) {
    return sendJson(res, 400, { error: '分局或科组不属于所选部门' });
  }

  const data = loadUsers();
  const target = findUser(data, username);
  if (!target) return sendJson(res, 404, { error: '账号不存在' });
  if (target.role === 'admin') {
    return sendJson(res, 403, { error: '管理员账号不可调遣' });
  }
  if (!canDispatchOfficer(actor, target)) {
    return sendJson(res, 403, { error: '无权调遣与自己同级或更高级别的账号' });
  }

  const from = formatAssignment({ ...target, unit: isValidUnit(target.unit) ? target.unit : DEFAULT_UNIT });
  const to = formatAssignment({ unit, division, section });
  if (from === to) return sendJson(res, 400, { error: '目标单位与当前单位相同' });

  updateUnit(data, target.username, unit);
  const updated = updateAssignment(data, target.username, division, section);
  saveUsers(data);

  const record = {
    id: crypto.randomUUID(),
    username: updated.username,
    displayName: updated.displayName || updated.username,
    from,
    to,
    note,
    actor: actor.username,
    actorRank: actor.rank,
    createdAt: new Date().toISOString(),
  };
  appendTransfer(record);

  logEvent(
    `人事调遣 actor=${actor.username}/${actor.rank} target=${updated.username} ${from}->${to} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { ok: true, user: publicUser(updated), record });
}

function handleForms(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const admin = isAdmin(actor);
  const submissions = loadSubmissions();
  const visible = admin
    ? submissions
    : submissions.filter((item) => item.submittedBy === actor.username);

  return sendJson(res, 200, {
    actor: {
      username: actor.username,
      displayName: actor.displayName,
      rank: actor.rank,
      isAdmin: admin,
    },
    templates: listTemplates(),
    canSubmit: isSupervisoryRank(actor),
    submissions: visible.map((item) => ({
      ...item,
      canDelete: admin || item.submittedBy === actor.username,
    })),
    viewAll: admin,
  });
}

async function handleFormSubmit(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const templateId = typeof body.templateId === 'string' ? body.templateId : '';
  const template = getTemplate(templateId);
  if (!template) return sendJson(res, 400, { error: '表单格式不存在' });
  if (template.id === 'promotion' && !isSupervisoryRank(actor)) {
    return sendJson(res, 403, { error: '晋升表单仅限警督及以上职位填写' });
  }

  let values;
  try {
    values = validateSubmission(template, body.data);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '表单内容不正确' });
  }

  let promotedUser = null;
  if (template.id === 'promotion') {
    const data = loadUsers();
    const officer = findUser(data, values.username);
    if (!officer) return sendJson(res, 400, { error: '所选警员不存在' });
    if (!canDispatchOfficer(actor, officer)) {
      return sendJson(res, 403, { error: '无权晋升该警员' });
    }
    // Name and current rank are taken from system records, never from client-submitted values
    values.name = officer.displayName || officer.username;
    values.currentRank = officer.rank;

    const actorIndex = rankIndex(actor.rank);
    const currentIndex = rankIndex(officer.rank);
    const targetIndex = rankIndex(values.targetRank);
    if (targetIndex === -1) {
      return sendJson(res, 400, { error: '晋升职级无效' });
    }
    if (actorIndex === -1 || targetIndex <= actorIndex) {
      return sendJson(res, 403, { error: '无权将他人职级调整到与自己同级或更高' });
    }
    if (targetIndex >= currentIndex) {
      return sendJson(res, 400, { error: '晋升职级必须高于警员现任职级' });
    }

    // Sync the promotion result into the account data
    promotedUser = updateRank(data, officer.username, values.targetRank);
    saveUsers(data);
    logEvent(
      `晋升 actor=${actor.username}/${actor.rank} target=${officer.username} ${values.currentRank}->${values.targetRank} ip=${getClientIp(req)}`
    );
  }

  const submission = createSubmission(template, values, actor);
  appendSubmission(submission);
  logEvent(
    `提交表单 actor=${actor.username} template=${template.id} submission=${submission.id} ip=${getClientIp(req)}`
  );
  return sendJson(res, 201, {
    ok: true,
    submission,
    user: promotedUser ? publicUser(promotedUser) : undefined,
  });
}

function handleFormDelete(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const target = loadSubmissions().find((item) => item.id === id);
  if (!target) return sendJson(res, 404, { error: '表单记录不存在' });
  if (target.submittedBy !== actor.username && !isAdmin(actor)) {
    return sendJson(res, 403, { error: '无权删除他人的表单记录' });
  }

  removeSubmission(id);
  logEvent(
    `删除表单 actor=${actor.username} template=${target.templateId} submission=${id} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { ok: true });
}

async function handleFormPdf(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const submission = loadSubmissions().find((item) => item.id === id);
  if (!submission) return sendJson(res, 404, { error: '表单记录不存在' });
  if (submission.submittedBy !== actor.username && !isAdmin(actor)) {
    return sendJson(res, 403, { error: '无权导出该表单' });
  }
  if (submission.templateId !== 'promotion') {
    return sendJson(res, 400, { error: '该表单暂不支持导出 PDF' });
  }

  const users = loadUsers();
  const issuer =
    users.users.find((user) => user.username === submission.submittedBy) || null;

  let pdfBuffer;
  try {
    pdfBuffer = await createPromotionReportPdf({ submission, issuer });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: '生成 PDF 失败' });
  }

  const rawName = (submission.data && submission.data.name) || 'report';
  const safeName = String(rawName).replace(/[\\/:*?"<>|\r\n]/g, '');
  const filename = `LSPD-晋升报告-${safeName}.pdf`;

  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="LSPD-promotion-report.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Length': pdfBuffer.length,
    'Cache-Control': 'no-store',
  });
  res.end(pdfBuffer);

  logEvent(
    `导出表单 PDF actor=${actor.username} submission=${id} ip=${getClientIp(req)}`
  );
}

async function handleTransferPdf(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const record = loadTransfers().find((item) => item.id === id);
  if (!record) return sendJson(res, 404, { error: '调遣记录不存在' });
  if (record.actor !== actor.username && !isAdmin(actor)) {
    return sendJson(res, 403, { error: '无权导出该调遣记录' });
  }

  const users = loadUsers();
  const issuer =
    users.users.find((user) => user.username === record.actor) || null;

  let pdfBuffer;
  try {
    pdfBuffer = await createTransferReportPdf({ record, issuer });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: '生成 PDF 失败' });
  }

  const rawName = record.displayName || record.username || 'officer';
  const safeName = String(rawName).replace(/[\\/:*?"<>|\r\n]/g, '');
  const filename = `LSPD-人事调遣令-${safeName}.pdf`;

  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="LSPD-transfer-order.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Length': pdfBuffer.length,
    'Cache-Control': 'no-store',
  });
  res.end(pdfBuffer);

  logEvent(
    `导出调遣令 PDF actor=${actor.username} record=${id} ip=${getClientIp(req)}`
  );
}

// supervisor ranks (default Lieutenant+) may submit internal discipline forms
function canSubmitDiscipline(user) {
  return hasRankFlag(user, 'supervisor');
}

// May only discipline non-admin accounts that rank strictly below oneself
function canPunishOfficer(actor, target) {
  return outranks(actor, target);
}

function handleDiscipline(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const admin = isAdmin(actor);
  const canSubmit = canSubmitDiscipline(actor);
  const data = loadUsers();
  const users = canSubmit
    ? data.users
        .filter((user) => user.role !== 'admin')
        .slice()
        .sort(
          (a, b) =>
            rankIndex(a.rank) - rankIndex(b.rank) ||
            a.username.localeCompare(b.username, undefined, { numeric: true })
        )
        .map((user) => ({
          ...publicUser(user),
          canPunish: canPunishOfficer(actor, user),
        }))
    : [];

  const records = loadRecords()
    .filter(
      (record) =>
        admin || record.username === actor.username || record.actor === actor.username
    )
    .map((record) => ({
      ...record,
      canDelete: admin || record.actor === actor.username,
    }));

  return sendJson(res, 200, {
    actor: {
      username: actor.username,
      displayName: actor.displayName,
      rank: actor.rank,
      isAdmin: admin,
      canSubmit,
    },
    users,
    records,
    viewAll: admin,
  });
}

async function handleDisciplineCreate(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  if (!canSubmitDiscipline(actor)) {
    return sendJson(res, 403, { error: '仅警督及以上可提交处罚表单' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const username = normalizeUsername(body.username);
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const result = typeof body.result === 'string' ? body.result.trim() : '';

  if (!username) return sendJson(res, 400, { error: '请选择被处罚警员' });
  if (!reason) return sendJson(res, 400, { error: '请填写处罚原因' });
  if (reason.length > 300) {
    return sendJson(res, 400, { error: '处罚原因长度不能超过 300 个字符' });
  }
  if (!result) return sendJson(res, 400, { error: '请填写处罚结果' });
  if (result.length > 300) {
    return sendJson(res, 400, { error: '处罚结果长度不能超过 300 个字符' });
  }

  const data = loadUsers();
  const target = findUser(data, username);
  if (!target) return sendJson(res, 404, { error: '账号不存在' });
  if (!canPunishOfficer(actor, target)) {
    return sendJson(res, 403, { error: '仅可对职级低于自己的警员提交处罚' });
  }

  const record = {
    id: crypto.randomUUID(),
    username: target.username,
    displayName: target.displayName || target.username,
    rank: target.rank,
    unit: target.unit,
    reason,
    result,
    actor: actor.username,
    actorName: actor.displayName || actor.username,
    actorRank: actor.rank,
    createdAt: new Date().toISOString(),
  };
  appendRecord(record);

  logEvent(
    `内务处罚 actor=${actor.username}/${actor.rank} target=${target.username} ip=${getClientIp(req)}`
  );
  return sendJson(res, 201, { ok: true, record });
}

function handleDisciplineDelete(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const target = loadRecords().find((item) => item.id === id);
  if (!target) return sendJson(res, 404, { error: '处罚记录不存在' });
  if (target.actor !== actor.username && !isAdmin(actor)) {
    return sendJson(res, 403, { error: '无权删除该处罚记录' });
  }

  removeRecord(id);
  logEvent(
    `删除内务处罚 actor=${actor.username} target=${target.username} record=${id} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { ok: true });
}

async function handleDisciplinePdf(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const record = loadRecords().find((item) => item.id === id);
  if (!record) return sendJson(res, 404, { error: '处罚记录不存在' });
  if (
    record.actor !== actor.username &&
    record.username !== actor.username &&
    !isAdmin(actor)
  ) {
    return sendJson(res, 403, { error: '无权导出该处罚记录' });
  }

  let pdfBuffer;
  try {
    pdfBuffer = await createDisciplineReportPdf({ record });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: '生成 PDF 失败' });
  }

  const safeName = String(record.displayName || record.username || 'record').replace(
    /[\\/:*?"<>|\r\n]/g,
    ''
  );
  const filename = `LSPD-内务处罚-${safeName}.pdf`;

  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="LSPD-discipline-report.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Length': pdfBuffer.length,
    'Cache-Control': 'no-store',
  });
  res.end(pdfBuffer);

  logEvent(
    `导出内务处罚 PDF actor=${actor.username} record=${id} ip=${getClientIp(req)}`
  );
}

function handleCases(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const admin = isAdmin(actor);
  const manager = canManageCases(actor);
  const cases = loadCases().map((item) => ({
    ...item,
    canEdit: canEditCase(actor, item),
  }));

  return sendJson(res, 200, {
    actor: {
      username: actor.username,
      displayName: actor.displayName,
      rank: actor.rank,
      unit: actor.unit,
      isAdmin: admin,
      canManage: manager,
    },
    formTypes: FORM_TYPES,
    types: CASE_TYPES,
    statuses: CASE_STATUSES,
    operationalStatuses: OPERATIONAL_STATUS,
    intelligenceReliabilities: INTELLIGENCE_RELIABILITY,
    units: UNITS,
    org: ORG,
    cases,
  });
}

async function handleCaseCreate(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  let record;
  try {
    const source = body && typeof body === 'object' ? body : {};
    // New records belong to the creator's 局 / 分局 by default
    const owner = isValidUnit(actor.unit) && actor.unit !== DEFAULT_UNIT
      ? { unit: actor.unit, division: publicUser(actor).division }
      : null;
    record = createCase(actor, normalizeFormType(source.formType), source, owner);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '登记档案失败' });
  }

  logEvent(
    `登记档案 actor=${actor.username} form=${record.formType} file=${record.caseNo} ip=${getClientIp(req)}`
  );
  return sendJson(res, 201, { ok: true, record });
}

async function handleCaseUpdate(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const target = findCase(id);
  if (!target) return sendJson(res, 404, { error: '档案不存在' });
  if (!canEditCase(actor, target)) {
    return sendJson(res, 403, { error: '无权修改该档案' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  let updated;
  try {
    updated = updateCaseStatus(id, typeof body.status === 'string' ? body.status : '');
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '更新失败' });
  }

  logEvent(
    `更新档案状态 actor=${actor.username} file=${updated.caseNo} status=${updated.status} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { ok: true, record: updated });
}

async function handleCaseUpdateFull(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const target = findCase(id);
  if (!target) return sendJson(res, 404, { error: '档案不存在' });
  if (!canEditCase(actor, target)) {
    return sendJson(res, 403, { error: '无权修改该档案' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  let updated;
  try {
    updated = updateCase(id, body);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '修改失败' });
  }

  logEvent(
    `修改档案 actor=${actor.username} file=${updated.caseNo} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { ok: true, record: updated });
}

async function handleCaseXlsx(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const record = findCase(id);
  if (!record) return sendJson(res, 404, { error: '档案不存在' });

  let buffer;
  try {
    buffer = await createCaseXlsx(record);
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: '生成 XLSX 失败' });
  }

  const typeName = record.formType === 'gang' ? '帮派调查档案' : '案件归档表';
  const filename = `LSPD-${typeName}-${record.caseNo}.xlsx`;
  res.writeHead(200, {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="LSPD-case-${record.caseNo}.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
  });
  res.end(buffer);
}

async function handleCaseOwner(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  if (!canManageCases(actor)) return sendJson(res, 403, { error: '无权变更档案归属' });
  if (!findCase(id)) return sendJson(res, 404, { error: '档案不存在' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }
  const unit = typeof body.unit === 'string' ? body.unit : '';
  const division = typeof body.division === 'string' ? body.division : '';
  if (unit && (!isValidUnit(unit) || unit === DEFAULT_UNIT || !isValidAssignment(unit, division, ''))) {
    return sendJson(res, 400, { error: '归属单位无效' });
  }
  if (!unit && division) return sendJson(res, 400, { error: '归属单位无效' });

  const updated = updateCaseOwner(id, unit, division);
  logEvent(
    `变更档案归属 actor=${actor.username} file=${updated.caseNo} owner=${formatAssignment({ unit, division }) || '-'} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { ok: true, record: updated });
}

function handleCaseDelete(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  const target = findCase(id);
  if (!target) return sendJson(res, 404, { error: '档案不存在' });
  if (!canEditCase(actor, target)) {
    return sendJson(res, 403, { error: '无权删除该档案' });
  }

  removeCase(id);
  logEvent(
    `删除档案 actor=${actor.username} file=${target.caseNo} ip=${getClientIp(req)}`
  );
  return sendJson(res, 200, { ok: true });
}

function serveStatic(req, res, pathname) {
  let relativePath;
  try {
    relativePath = decodeURIComponent(pathname);
  } catch {
    return send(res, 400, '400 Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  if (relativePath === '/' || relativePath === '') relativePath = '/index.html';
  else if (relativePath === '/dashboard' || relativePath === '/dashboard/') {
    relativePath = '/dashboard.html';
  } else if (relativePath === '/admin' || relativePath === '/admin/') {
    relativePath = '/admin.html';
  } else if (relativePath === '/personnel' || relativePath === '/personnel/') {
    relativePath = '/personnel.html';
  } else if (relativePath === '/officer' || relativePath === '/officer/') {
    relativePath = '/officer.html';
  } else if (relativePath === '/cases' || relativePath === '/cases/') {
    relativePath = '/cases.html';
  } else if (relativePath === '/discipline' || relativePath === '/discipline/') {
    relativePath = '/discipline.html';
  } else if (relativePath === '/mail' || relativePath === '/mail/') {
    relativePath = '/mail.html';
  } else if (relativePath === '/reports' || relativePath === '/reports/') {
    relativePath = '/reports.html';
  }

  if (VIRTUAL_FILES) {
    const file = VIRTUAL_FILES[relativePath];
    if (!file || !file.length) {
      return send(res, 404, '404 Not Found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[path.extname(relativePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': file.length,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    return res.end(file);
  }

  const filePath = path.resolve(PUBLIC_DIR, `.${relativePath}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return send(res, 403, '403 Forbidden', { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      return send(res, 404, '404 Not Found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

// ---- Reports (arrest / incident / use of force) ----
const IA_UNIT = '专业标准局';

function isSergeantOrAbove(user) {
  return hasRankFlag(user, 'reportReview');
}

// Reviewers: admin, case managers, reportReview ranks (default Sergeant I+) of the report's own 分局, and of 专业标准局 for use-of-force reports
function isReportReviewer(user, report) {
  if (isAdmin(user) || canManageCases(user)) return true;
  if (!isSergeantOrAbove(user)) return false;
  if (report.type === 'uof' && user.unit === IA_UNIT) return true;
  const division = publicUser(user).division;
  return Boolean(
    division && report.ownerDivision &&
    report.ownerUnit === user.unit && report.ownerDivision === division
  );
}

function reportView(actor, report) {
  const own = report.author === actor.username;
  return {
    ...report,
    canEdit: own && report.status !== '已审核',
    canReview: !own && isReportReviewer(actor, report),
    canDelete: isAdmin(actor) || (own && report.status === '待审核'),
  };
}

function handleReports(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  const reports = loadReports()
    .filter((r) => r.author === actor.username || isReportReviewer(actor, r))
    .map((r) => reportView(actor, r));
  return sendJson(res, 200, {
    actor: { username: actor.username, displayName: actor.displayName, rank: actor.rank },
    types: REPORT_TYPES,
    statuses: REPORT_STATUSES,
    reports,
  });
}

function checkCaseNo(values) {
  if (values.caseNo && !loadCases().some((c) => c.caseNo === values.caseNo)) {
    throw Object.assign(new Error(`关联案件 ${values.caseNo} 不存在`), { status: 400 });
  }
}

async function handleReportCreate(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }
  const type = getReportType(typeof body.type === 'string' ? body.type : '');
  if (!type) return sendJson(res, 400, { error: '文书类型不存在' });
  let record;
  try {
    const values = validateReport(type, body.data);
    checkCaseNo(values);
    record = createReport(type, values, publicUser(actor));
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '提交失败' });
  }
  logEvent(`提交文书 actor=${actor.username} report=${record.reportNo} ip=${getClientIp(req)}`);
  return sendJson(res, 201, { ok: true, report: reportView(actor, record) });
}

async function handleReportUpdate(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  const target = findReport(id);
  if (!target) return sendJson(res, 404, { error: '文书不存在' });
  if (!reportView(actor, target).canEdit) return sendJson(res, 403, { error: '无权修改该文书' });
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }
  let updated;
  try {
    const values = validateReport(getReportType(target.type), body.data);
    checkCaseNo(values);
    updated = updateReport(id, values);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '修改失败' });
  }
  logEvent(`修改文书 actor=${actor.username} report=${updated.reportNo} ip=${getClientIp(req)}`);
  return sendJson(res, 200, { ok: true, report: reportView(actor, updated) });
}

async function handleReportReview(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  const target = findReport(id);
  if (!target) return sendJson(res, 404, { error: '文书不存在' });
  if (!reportView(actor, target).canReview) return sendJson(res, 403, { error: '无权审核该文书' });
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }
  let updated;
  try {
    updated = reviewReport(id, body.status, body.comment, actor);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '审核失败' });
  }
  logEvent(`审核文书 actor=${actor.username} report=${updated.reportNo} status=${updated.status} ip=${getClientIp(req)}`);
  return sendJson(res, 200, { ok: true, report: reportView(actor, updated) });
}

function handleReportDelete(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  const target = findReport(id);
  if (!target) return sendJson(res, 404, { error: '文书不存在' });
  if (!reportView(actor, target).canDelete) return sendJson(res, 403, { error: '无权删除该文书' });
  removeReport(id);
  logEvent(`删除文书 actor=${actor.username} report=${target.reportNo} ip=${getClientIp(req)}`);
  return sendJson(res, 200, { ok: true });
}

// ---- Rank registry (read: logged in; write: system admin only) ----
function handleRanksList(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  const ranks = getRanks().filter((rank) => rank.id !== ADMIN_RANK_ID || isSystemAdmin(actor));
  return sendJson(res, 200, { ranks });
}

async function handleRankWrite(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  if (!isSystemAdmin(actor)) return sendJson(res, 403, { error: '仅 Admin 可修改职级配置' });
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }
  let change;
  try {
    change = id ? updateRankConfig(id, body) : createRank(body);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '保存失败' });
  }
  logEvent(
    `${id ? '修改' : '新增'}职级 actor=${actor.username} before=${JSON.stringify(change.before)} after=${JSON.stringify(change.after)} ip=${getClientIp(req)}`
  );
  return sendJson(res, id ? 200 : 201, { rank: change.after, ranks: getRanks() });
}

// ---- Group registry (read: logged in; write: system admin only) ----
function handleGroupsList(req, res) {
  if (!getSessionUser(req)) return sendJson(res, 401, { error: '未登录或登录已过期' });
  return sendJson(res, 200, { groups: getGroups() });
}

async function handleGroupWrite(req, res, id) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  if (!isSystemAdmin(actor)) return sendJson(res, 403, { error: '仅 Admin 可修改资格章配置' });
  let body = {};
  if (req.method !== 'DELETE') {
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
    }
  }
  let change;
  let removedFrom = [];
  try {
    if (req.method === 'DELETE') {
      // Deleting a group still held by officers needs confirm=true; then it is removed from those accounts too
      const data = loadUsers();
      const holders = data.users.filter((user) => Array.isArray(user.groups) && user.groups.includes(id));
      const confirmed = new URL(req.url, 'http://localhost').searchParams.get('confirm') === 'true';
      if (holders.length && !confirmed) {
        return sendJson(res, 409, { error: '该资格章已分配给警员，确认后将从这些账号移除', affected: holders.length, needConfirm: true });
      }
      change = deleteGroupConfig(id);
      if (holders.length) {
        const now = new Date().toISOString();
        for (const user of holders) {
          user.groups = user.groups.filter((groupId) => groupId !== id);
          user.updatedAt = now;
        }
        saveUsers(data);
        removedFrom = holders.map((user) => user.username);
      }
    } else {
      change = id ? updateGroupConfig(id, body) : createGroup(body);
    }
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '保存失败' });
  }
  const action = req.method === 'DELETE' ? '删除' : id ? '修改' : '新增';
  logEvent(
    `${action}资格章 actor=${actor.username} before=${JSON.stringify(change.before)} after=${JSON.stringify(change.after)}${removedFrom.length ? ` removedFrom=${removedFrom.join('|')}` : ''} ip=${getClientIp(req)}`
  );
  return sendJson(res, req.method === 'POST' ? 201 : 200, { group: change.after, groups: getGroups(), affected: removedFrom.length });
}

// ---- Internal mail ----
function canBroadcastMail(user) {
  return isAdmin(user) || isSupervisoryRank(user);
}

function mailDirectory(data) {
  return data.users
    .slice()
    .sort((a, b) => a.username.localeCompare(b.username, undefined, { numeric: true }))
    .map((user) => {
      const u = publicUser(user);
      return {
        username: u.username,
        displayName: u.displayName,
        rank: u.rank,
        unit: u.unit,
        division: u.division,
        section: u.section,
      };
    });
}

function handleMailList(req, res, url) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  const box = url.searchParams.get('box') === 'sent' ? 'sent' : 'inbox';
  return sendJson(res, 200, {
    actor: {
      username: actor.username,
      displayName: actor.displayName,
      rank: actor.rank,
      canBroadcast: canBroadcastMail(actor),
    },
    box,
    unread: unreadCount(actor.username),
    messages: listMail(actor.username, box),
    directory: mailDirectory(loadUsers()),
    units: UNITS,
    org: ORG,
  });
}

function handleMailUnread(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  return sendJson(res, 200, { unread: unreadCount(actor.username) });
}

async function handleMailSend(req, res) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: err.message || '请求无效' });
  }

  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (!subject) return sendJson(res, 400, { error: '请输入主题' });
  if (subject.length > MAX_SUBJECT) return sendJson(res, 400, { error: `主题不能超过 ${MAX_SUBJECT} 个字符` });
  if (!text) return sendJson(res, 400, { error: '请输入正文' });
  if (text.length > MAX_BODY) return sendJson(res, 400, { error: `正文不能超过 ${MAX_BODY} 个字符` });
  if (body.to !== undefined && !Array.isArray(body.to)) {
    return sendJson(res, 400, { error: '收件人格式不正确' });
  }

  const data = loadUsers();
  const recipients = new Set();
  const labels = [];

  for (const raw of body.to || []) {
    const user = findUser(data, raw);
    if (!user) return sendJson(res, 400, { error: `收件人 ${normalizeUsername(raw)} 不存在` });
    if (!recipients.has(user.username)) labels.push(`${user.displayName || user.username}（${user.username}）`);
    recipients.add(user.username);
  }

  const scope = body.scope && typeof body.scope === 'object' ? body.scope : null;
  if (scope && scope.unit) {
    if (!canBroadcastMail(actor)) {
      return sendJson(res, 403, { error: '仅警督及以上可按单位群发' });
    }
    const unit = String(scope.unit);
    const division = typeof scope.division === 'string' ? scope.division : '';
    const section = typeof scope.section === 'string' ? scope.section : '';
    if (!isValidUnit(unit) || unit === DEFAULT_UNIT || !isValidAssignment(unit, division, section)) {
      return sendJson(res, 400, { error: '群发单位无效' });
    }
    for (const user of data.users) {
      const u = publicUser(user);
      if (u.unit !== unit) continue;
      if (division && u.division !== division) continue;
      if (section && u.section !== section) continue;
      recipients.add(u.username);
    }
    labels.unshift(`群发：${formatAssignment({ unit, division, section })}`);
  }

  recipients.delete(actor.username);
  if (recipients.size === 0) return sendJson(res, 400, { error: '没有有效的收件人' });
  if (recipients.size > MAX_RECIPIENTS) {
    return sendJson(res, 400, { error: `收件人不能超过 ${MAX_RECIPIENTS} 人` });
  }

  const message = appendMail({
    id: crypto.randomUUID(),
    from: actor.username,
    fromName: actor.displayName || actor.username,
    to: Array.from(recipients),
    toLabel: labels.join('、').slice(0, 300),
    subject,
    body: text,
    readBy: [],
    deletedBy: [],
    createdAt: new Date().toISOString(),
  });
  logEvent(`发送内部邮件 actor=${actor.username} to=${message.to.length} id=${message.id} ip=${getClientIp(req)}`);
  return sendJson(res, 201, { ok: true, id: message.id, toCount: message.to.length });
}

function handleMailAction(req, res, id, action) {
  const actor = getSessionUser(req);
  if (!actor) return sendJson(res, 401, { error: '未登录或登录已过期' });
  if (!updateMail(id, actor.username, action)) return sendJson(res, 404, { error: '邮件不存在' });
  return sendJson(res, 200, { ok: true, unread: unreadCount(actor.username) });
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    return send(res, 400, '400 Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/login' && req.method === 'POST') {
      return handleLogin(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      return handleLogout(req, res);
    }
    if (url.pathname === '/api/me' && req.method === 'GET') {
      return handleMe(req, res);
    }
    if (url.pathname === '/api/admin/users' && req.method === 'GET') {
      return handleAdminUsers(req, res);
    }
    if (url.pathname === '/api/admin/users' && req.method === 'POST') {
      return handleAdminCreateUser(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (url.pathname === '/api/admin/self-password' && req.method === 'POST') {
      return handleSelfPassword(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const profileMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
    if (profileMatch && req.method === 'PATCH') {
      let badge = profileMatch[1];
      try {
        badge = decodeURIComponent(badge);
      } catch {
        // Preserve the original value
      }
      return handleAdminUpdateProfile(req, res, badge).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const officerDocsMatch = url.pathname.match(/^\/api\/officers\/([^/]+)\/documents$/);
    if (officerDocsMatch && req.method === 'GET') {
      let badge = officerDocsMatch[1];
      try {
        badge = decodeURIComponent(badge);
      } catch {
        // Preserve the original value
      }
      return handleOfficerDocuments(req, res, badge);
    }
    if (url.pathname === '/api/ranks' && req.method === 'GET') {
      return handleRanksList(req, res);
    }
    const rankMatch = url.pathname.match(/^\/api\/admin\/ranks(?:\/([a-z0-9-]+))?$/);
    if (rankMatch && ((req.method === 'POST' && !rankMatch[1]) || (req.method === 'PATCH' && rankMatch[1]))) {
      return handleRankWrite(req, res, rankMatch[1] || null).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (url.pathname === '/api/groups' && req.method === 'GET') {
      return handleGroupsList(req, res);
    }
    const groupMatch = url.pathname.match(/^\/api\/admin\/groups(?:\/([a-z0-9-]+))?$/);
    if (groupMatch && ((req.method === 'POST' && !groupMatch[1]) || (['PATCH', 'DELETE'].includes(req.method) && groupMatch[1]))) {
      return handleGroupWrite(req, res, groupMatch[1] || null).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (url.pathname === '/api/personnel' && req.method === 'GET') {
      return handlePersonnel(req, res);
    }
    if (url.pathname === '/api/personnel/transfer' && req.method === 'POST') {
      return handlePersonnelTransfer(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const transferPdfMatch = url.pathname.match(
      /^\/api\/personnel\/transfers\/([^/]+)\/pdf$/
    );
    if (transferPdfMatch && req.method === 'GET') {
      let id = transferPdfMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleTransferPdf(req, res, id).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (url.pathname === '/api/forms' && req.method === 'GET') {
      return handleForms(req, res);
    }
    if (url.pathname === '/api/forms' && req.method === 'POST') {
      return handleFormSubmit(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const formMatch = url.pathname.match(/^\/api\/forms\/([^/]+)$/);
    if (formMatch && req.method === 'DELETE') {
      let id = formMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleFormDelete(req, res, id);
    }
    const formPdfMatch = url.pathname.match(/^\/api\/forms\/([^/]+)\/pdf$/);
    if (formPdfMatch && req.method === 'GET') {
      let id = formPdfMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleFormPdf(req, res, id).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (url.pathname === '/api/discipline' && req.method === 'GET') {
      return handleDiscipline(req, res);
    }
    if (url.pathname === '/api/discipline' && req.method === 'POST') {
      return handleDisciplineCreate(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const disciplineMatch = url.pathname.match(/^\/api\/discipline\/([^/]+)$/);
    if (disciplineMatch && req.method === 'DELETE') {
      let id = disciplineMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleDisciplineDelete(req, res, id);
    }
    const disciplinePdfMatch = url.pathname.match(/^\/api\/discipline\/([^/]+)\/pdf$/);
    if (disciplinePdfMatch && req.method === 'GET') {
      let id = disciplinePdfMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleDisciplinePdf(req, res, id).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const wrap = (p) => p.catch((err) => {
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
    });
    if (url.pathname === '/api/reports' && req.method === 'GET') {
      return handleReports(req, res);
    }
    if (url.pathname === '/api/reports' && req.method === 'POST') {
      return wrap(handleReportCreate(req, res));
    }
    const reportReviewMatch = url.pathname.match(/^\/api\/reports\/([^/]+)\/review$/);
    if (reportReviewMatch && req.method === 'POST') {
      return wrap(handleReportReview(req, res, decodeURIComponent(reportReviewMatch[1])));
    }
    const reportMatch = url.pathname.match(/^\/api\/reports\/([^/]+)$/);
    if (reportMatch && req.method === 'PUT') {
      return wrap(handleReportUpdate(req, res, decodeURIComponent(reportMatch[1])));
    }
    if (reportMatch && req.method === 'DELETE') {
      return handleReportDelete(req, res, decodeURIComponent(reportMatch[1]));
    }
    if (url.pathname === '/api/mail' && req.method === 'GET') {
      return handleMailList(req, res, url);
    }
    if (url.pathname === '/api/mail' && req.method === 'POST') {
      return handleMailSend(req, res);
    }
    if (url.pathname === '/api/mail/unread' && req.method === 'GET') {
      return handleMailUnread(req, res);
    }
    const mailReadMatch = url.pathname.match(/^\/api\/mail\/([^/]+)\/read$/);
    if (mailReadMatch && req.method === 'POST') {
      return handleMailAction(req, res, decodeURIComponent(mailReadMatch[1]), 'read');
    }
    const mailMatch = url.pathname.match(/^\/api\/mail\/([^/]+)$/);
    if (mailMatch && req.method === 'DELETE') {
      return handleMailAction(req, res, decodeURIComponent(mailMatch[1]), 'delete');
    }
    if (url.pathname === '/api/cases' && req.method === 'GET') {
      return handleCases(req, res);
    }
    if (url.pathname === '/api/cases' && req.method === 'POST') {
      return handleCaseCreate(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const caseXlsxMatch = url.pathname.match(/^\/api\/cases\/([^/]+)\/xlsx$/);
    if (caseXlsxMatch && req.method === 'GET') {
      let id = caseXlsxMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleCaseXlsx(req, res, id).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const caseOwnerMatch = url.pathname.match(/^\/api\/cases\/([^/]+)\/owner$/);
    if (caseOwnerMatch && req.method === 'PATCH') {
      return handleCaseOwner(req, res, decodeURIComponent(caseOwnerMatch[1])).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    const caseMatch = url.pathname.match(/^\/api\/cases\/([^/]+)$/);
    if (caseMatch && req.method === 'PATCH') {
      let id = caseMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleCaseUpdate(req, res, id).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (caseMatch && req.method === 'PUT') {
      let id = caseMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleCaseUpdateFull(req, res, id).catch((err) => {
        console.error(err);
        if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
      });
    }
    if (caseMatch && req.method === 'DELETE') {
      let id = caseMatch[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        // Preserve the original value
      }
      return handleCaseDelete(req, res, id);
    }
    return sendJson(res, 404, { error: '接口不存在' });
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(req, res, url.pathname);
  }

  return send(res, 405, '405 Method Not Allowed', { 'Content-Type': 'text/plain; charset=utf-8' });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，可使用 PORT=3001 node server.js 指定其他端口。`);
    process.exit(1);
  }
  throw err;
});

const seeded = ensureSeedAdmin();

server.listen(PORT, HOST, () => {
  if (seeded) {
    console.log('');
    console.log('==============================================');
    console.log('  已创建初始管理员账号');
    console.log(`  警号：${seeded.username}`);
    console.log(`  密  码：${seeded.password}`);
    console.log('  请登录后立即修改密码：');
    console.log('  node manage.js passwd 21000 新密码');
    console.log('==============================================');
    console.log('');
  }
  logEvent(`LSPD 内部系统登录服务已启动: http://localhost:${PORT}`);
});
