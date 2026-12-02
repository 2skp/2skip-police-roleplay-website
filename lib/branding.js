'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { DATA_DIR } = require('./store');

const BRANDING_FILE = path.join(DATA_DIR, 'branding.json');
const BRANDING_DIR = path.join(DATA_DIR, 'branding');
const AUDIT_FILE = path.join(DATA_DIR, 'audit-log.json');

// The encrypted deployment bundle injects an in-memory file system at startup; default files never touch disk
const VIRTUAL_FILES = global.__LSPD_VFS__ || null;
const SEAL_ASSET_DIR = path.join(__dirname, '..', 'assets', 'lspd');
const PUBLIC_ASSET_DIR = path.join(__dirname, '..', 'public', 'assets');

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_AUDIT_ENTRIES = 500;

const DEFAULTS = {
  orgName: '洛圣都警察局',
  orgNameEn: 'Los Santos Police Department',
  systemName: 'LSPD 内部警务系统',
  logoFile: 'lspd-logo.png',
  sealFile: 'lspd-seal.png',
};

const DEFAULT_BADGES = {
  logo: {
    name: 'lspd-logo.png',
    vfs: '/assets/lspd-logo.png',
    file: path.join(PUBLIC_ASSET_DIR, 'lspd-logo.png'),
  },
  seal: {
    name: 'lspd-seal.png',
    vfs: '/assets/lspd/lspd-seal.png',
    file: path.join(SEAL_ASSET_DIR, 'lspd-seal.png'),
  },
};

const IMAGE_TYPES = {
  'image/png': { ext: 'png', check: (buf) => buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 },
  'image/jpeg': { ext: 'jpg', check: (buf) => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff },
  'image/webp': { ext: 'webp', check: (buf) => buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP' },
};

const CUSTOM_NAME_RE = /^(logo|seal)-[a-f0-9]{12}\.(png|jpg|webp)$/;

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function ensureBrandingDir() {
  ensureDataDir();
  fs.mkdirSync(BRANDING_DIR, { recursive: true });
}

function cleanText(value, fallback, maxLength) {
  if (typeof value !== 'string') return fallback;
  const text = value.trim();
  if (!text || text.length > maxLength) return fallback;
  if (/[<>\u0000-\u001f]/.test(text)) return fallback;
  return text;
}

function readRaw() {
  try {
    if (!fs.existsSync(BRANDING_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(BRANDING_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function isValidCustomName(kind, name) {
  if (typeof name !== 'string' || !CUSTOM_NAME_RE.test(name)) return false;
  return name.startsWith(`${kind}-`);
}

function customFile(kind, name) {
  if (!isValidCustomName(kind, name)) return null;
  const file = path.join(BRANDING_DIR, name);
  return fs.existsSync(file) ? file : null;
}

function loadBranding() {
  const raw = readRaw();
  return {
    orgName: cleanText(raw.orgName, DEFAULTS.orgName, 40),
    orgNameEn: cleanText(raw.orgNameEn, DEFAULTS.orgNameEn, 80),
    systemName: cleanText(raw.systemName, DEFAULTS.systemName, 60),
    logoFile: isValidCustomName('logo', raw.logoFile) ? raw.logoFile : DEFAULTS.logoFile,
    sealFile: isValidCustomName('seal', raw.sealFile) ? raw.sealFile : DEFAULTS.sealFile,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
  };
}

function mimeFor(name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

// Returns { buffer, mime, version } for the configured badge, falling back to the bundled file
function readBadge(kind) {
  const config = loadBranding();
  const configured = kind === 'logo' ? config.logoFile : config.sealFile;
  const file = customFile(kind, configured);
  if (file) {
    return { buffer: fs.readFileSync(file), mime: mimeFor(file), version: path.basename(file) };
  }

  const fallback = DEFAULT_BADGES[kind];
  if (VIRTUAL_FILES) {
    const buffer = VIRTUAL_FILES[fallback.vfs];
    if (buffer && buffer.length) return { buffer, mime: 'image/png', version: 'default' };
  }
  if (fs.existsSync(fallback.file)) {
    return { buffer: fs.readFileSync(fallback.file), mime: 'image/png', version: 'default' };
  }
  return null;
}

function brandingForClient() {
  const config = loadBranding();
  const logo = readBadge('logo');
  const seal = readBadge('seal');
  return {
    orgName: config.orgName,
    orgNameEn: config.orgNameEn,
    systemName: config.systemName,
    logoUrl: `/branding/logo?v=${encodeURIComponent(logo ? logo.version : 'default')}`,
    sealUrl: `/branding/seal?v=${encodeURIComponent(seal ? seal.version : 'default')}`,
    updatedAt: config.updatedAt,
    updatedBy: config.updatedBy,
  };
}

function decodeImage(kind, upload) {
  if (!upload) return null;
  const mime = typeof upload.mime === 'string' ? upload.mime.toLowerCase() : '';
  const type = IMAGE_TYPES[mime];
  if (!type) throw Object.assign(new Error('仅支持 PNG、JPEG 或 WEBP 图片'), { status: 400 });
  const base64 = String(upload.data || '').replace(/^data:[^;]+;base64,/, '');
  let buffer;
  try {
    buffer = Buffer.from(base64, 'base64');
  } catch {
    throw Object.assign(new Error('图片数据格式不正确'), { status: 400 });
  }
  if (!buffer.length) throw Object.assign(new Error('图片数据为空'), { status: 400 });
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw Object.assign(new Error('图片不能超过 2MB'), { status: 413 });
  }
  if (!type.check(buffer)) throw Object.assign(new Error('图片内容与格式不符'), { status: 400 });

  ensureBrandingDir();
  const digest = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12);
  const name = `${kind}-${digest}.${type.ext}`;
  const file = path.join(BRANDING_DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buffer, { mode: 0o600 });
  return name;
}

function removeStaleImage(kind, currentName, nextName) {
  if (!currentName || currentName === nextName) return;
  const stale = customFile(kind, currentName);
  if (stale) {
    try {
      fs.unlinkSync(stale);
    } catch {
      // Ignore cleanup failures
    }
  }
}

function saveBranding(input, actor) {
  const body = input && typeof input === 'object' ? input : {};
  const next = {
    orgName: cleanText(body.orgName, '', 40),
    orgNameEn: cleanText(body.orgNameEn, '', 80),
    systemName: cleanText(body.systemName, '', 60),
  };
  if (!next.orgName) throw Object.assign(new Error('请输入机构中文名'), { status: 400 });
  if (!next.orgNameEn) throw Object.assign(new Error('请输入机构英文名'), { status: 400 });
  if (!next.systemName) throw Object.assign(new Error('请输入系统名'), { status: 400 });

  const current = loadBranding();
  const logoFile = decodeImage('logo', body.logo) || current.logoFile;
  const sealFile = decodeImage('seal', body.seal) || current.sealFile;

  const payload = {
    ...next,
    logoFile,
    sealFile,
    updatedAt: new Date().toISOString(),
    updatedBy: actor && actor.username ? actor.username : '',
  };

  ensureBrandingDir();
  const tmp = `${BRANDING_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, BRANDING_FILE);

  removeStaleImage('logo', current.logoFile, logoFile);
  removeStaleImage('seal', current.sealFile, sealFile);

  appendAudit({
    action: 'branding.update',
    actor: payload.updatedBy,
    detail: {
      orgName: payload.orgName,
      orgNameEn: payload.orgNameEn,
      systemName: payload.systemName,
      logoChanged: logoFile !== current.logoFile,
      sealChanged: sealFile !== current.sealFile,
    },
  });

  return brandingForClient();
}

function appendAudit(entry) {
  ensureDataDir();
  let list = [];
  try {
    if (fs.existsSync(AUDIT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUDIT_FILE, 'utf8'));
      if (Array.isArray(parsed)) list = parsed;
    }
  } catch {
    list = [];
  }
  list.push({ at: new Date().toISOString(), ...entry });
  if (list.length > MAX_AUDIT_ENTRIES) list = list.slice(-MAX_AUDIT_ENTRIES);
  const tmp = `${AUDIT_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
  fs.renameSync(tmp, AUDIT_FILE);
}

module.exports = {
  BRANDING_FILE,
  BRANDING_DIR,
  DEFAULTS,
  loadBranding,
  brandingForClient,
  readBadge,
  saveBranding,
};
