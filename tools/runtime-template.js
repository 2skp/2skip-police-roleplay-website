'use strict';

/* LSPD Internal Police System - device-bound encrypted runtime
 * Website files exist only in memory and are never written to disk.
 */

// __DEVICE_CORE__

const EXPECTED_FINGERPRINT = '__EXPECTED_FINGERPRINT__';
const PAYLOAD = __PAYLOAD__;
const RUNTIME_VERSION = '__RUNTIME_VERSION__';
const RUNTIME_BLOB = '__RUNTIME_BLOB__';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { createRequire } = require('module');

// When packaged as an exe, use the executable's directory as the working root; when run directly as .cjs, use the script directory
const BASE_DIR = process.pkg
  ? path.dirname(process.execPath)
  : path.dirname(path.resolve(process.argv[1] || __filename));

const RUNTIME_DIR = path.join(BASE_DIR, '.lapd-runtime');
const RUNTIME_TARGET = path.join(RUNTIME_DIR, 'node_modules');
const RUNTIME_MARKER = path.join(RUNTIME_DIR, '.installed');

// Common Windows error messages (randomized) shown when the environment does not match
const FAILURE_MESSAGES = [
  {
    lines: ['应用程序无法正常启动(0xc000007b)。', '请单击“确定”关闭应用程序。'],
    exitCode: -1073741701,
  },
  {
    lines: ['应用程序无法正常启动(0xc0000142)。', '请单击“确定”关闭应用程序。'],
    exitCode: -1073741502,
  },
  {
    lines: [
      '无法启动此程序，因为计算机中丢失 api-ms-win-crt-runtime-l1-1-0.dll。',
      '尝试重新安装该程序以解决此问题。',
    ],
    exitCode: -1073741515,
  },
  {
    lines: [
      '无法启动此程序，因为计算机中丢失 VCRUNTIME140.dll。',
      '尝试重新安装该程序以解决此问题。',
    ],
    exitCode: -1073741515,
  },
  {
    lines: ['系统资源不足，无法完成请求的服务。'],
    exitCode: -1073741670,
  },
  {
    lines: ['此应用无法在你的电脑上运行。', '若要找到适用于你的电脑的版本，请咨询软件发布者。'],
    exitCode: -1073741823,
  },
  {
    lines: ['应用程序发生异常 unknown software exception (0x40000015)，位置为 0x00000000。'],
    exitCode: 1073741845,
  },
  {
    lines: ['应用程序发生异常 unknown software exception (0xc0000005)，位置为 0x00000000。'],
    exitCode: -1073741819,
  },
  {
    lines: [
      '"0x00401a2f" 指令引用的 "0x00000000" 内存。该内存不能为 "written"。',
      '要终止程序，请单击“确定”。',
    ],
    exitCode: -1073741819,
  },
  {
    lines: ['由于找不到 MSVCP140.dll，无法继续执行代码。重新安装程序可能会解决此问题。'],
    exitCode: -1073741515,
  },
];

function abortWithWindowsError() {
  const failure = FAILURE_MESSAGES[Math.floor(Math.random() * FAILURE_MESSAGES.length)];
  const delay = 700 + Math.floor(Math.random() * 1800);
  setTimeout(function () {
    try {
      failure.lines.forEach(function (line) {
        console.error(line);
      });
    } finally {
      process.exit(failure.exitCode);
    }
  }, delay);
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function decryptBundle(deviceId) {
  const salt = Buffer.from(PAYLOAD.salt, 'base64');
  const iv = Buffer.from(PAYLOAD.iv, 'base64');
  const tag = Buffer.from(PAYLOAD.tag, 'base64');
  const data = Buffer.from(PAYLOAD.data, 'base64');
  // The key is derived from local hardware identifiers, so another machine cannot decrypt it
  const key = crypto.scryptSync(deviceId, salt, 32, { N: 16384, r: 8, p: 1 });
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

function installVirtualFiles(files) {
  const store = Object.create(null);
  Object.keys(files).forEach(function (name) {
    store[name] = Buffer.from(files[name], 'base64');
  });
  global.__LSPD_VFS__ = store;
}

function installRuntimeComponents() {
  if (!RUNTIME_BLOB) return null;

  try {
    if (fs.existsSync(RUNTIME_MARKER)) {
      const installed = fs.readFileSync(RUNTIME_MARKER, 'utf8').trim();
      if (installed === RUNTIME_VERSION) return RUNTIME_TARGET;
    }
  } catch {
    // Reinstall when the marker file is corrupted
  }

  console.log('[运行组件] 正在检查并安装网站所需软件...');
  const raw = zlib.gunzipSync(Buffer.from(RUNTIME_BLOB, 'base64')).toString('utf8');
  const files = JSON.parse(raw);

  fs.mkdirSync(RUNTIME_TARGET, { recursive: true });
  Object.keys(files).forEach(function (relPath) {
    const dest = path.join(RUNTIME_TARGET, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(files[relPath], 'base64'));
  });
  fs.writeFileSync(RUNTIME_MARKER, RUNTIME_VERSION, 'utf8');
  console.log('[运行组件] 软件组件安装完成。');
  return RUNTIME_TARGET;
}

function createModuleLoader(bundle, runtimeRequire) {
  const cache = Object.create(null);

  function resolveId(fromDir, request) {
    let id = path.posix.normalize(path.posix.join(fromDir, request));
    if (!/\.js$/.test(id)) id += '.js';
    return id.replace(/^\.\//, '');
  }

  function loadModule(id) {
    if (cache[id]) return cache[id].exports;
    const source = bundle.modules[id];
    if (typeof source !== 'string') throw new Error('module not found');
    const moduleObject = { exports: {}, loaded: false };
    cache[id] = moduleObject;

    const moduleDir = path.posix.dirname(id);
    const requireFn = function (request) {
      if (request.charAt(0) === '.') {
        return loadModule(resolveId(moduleDir === '.' ? '' : moduleDir, request));
      }
      if (runtimeRequire) {
        try {
          return runtimeRequire(request);
        } catch {
          // Fall back to the current environment when runtime components are missing
        }
      }
      return require(request);
    };

    const virtualDir = path.join(BASE_DIR, moduleDir === '.' ? '' : moduleDir);
    const wrapper = new Function(
      'exports',
      'require',
      'module',
      '__filename',
      '__dirname',
      source
    );
    wrapper(
      moduleObject.exports,
      requireFn,
      moduleObject,
      path.join(BASE_DIR, id),
      virtualDir
    );
    moduleObject.loaded = true;
    return moduleObject.exports;
  }

  return loadModule;
}

function bootstrap() {
  let deviceId = '';
  try {
    deviceId = DeviceCore.normalizeDeviceId(DeviceCore.getDeviceId());
  } catch {
    deviceId = '';
  }

  if (!deviceId) {
    abortWithWindowsError();
    return;
  }

  if (sha256Hex(DeviceCore.ID_VERSION + '|' + deviceId) !== EXPECTED_FINGERPRINT) {
    abortWithWindowsError();
    return;
  }

  let bundle;
  try {
    bundle = decryptBundle(deviceId);
  } catch {
    abortWithWindowsError();
    return;
  }

  let runtimeRequire = null;
  try {
    // Deploy the software components the site needs only after validation passes
    const runtimeTarget = installRuntimeComponents();
    if (runtimeTarget) {
      runtimeRequire = createRequire(path.join(RUNTIME_DIR, 'index.js'));
      if (!fs.existsSync(runtimeTarget)) runtimeRequire = null;
    }
  } catch {
    runtimeRequire = null;
  }

  try {
    installVirtualFiles(bundle.files || {});
    const loadModule = createModuleLoader(bundle, runtimeRequire);
    loadModule('server.js');
  } catch {
    abortWithWindowsError();
  }
}

bootstrap();
