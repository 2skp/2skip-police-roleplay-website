'use strict';

// Encrypted runtime bundle generator
// Usage: node tools/build-locked.js <device-id> [--exe]

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const DeviceCore = require('./device-id-core');
const { createSeaExecutable } = require('./native-builder');

const ROOT = path.join(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const TEMPLATE_FILE = path.join(__dirname, 'runtime-template.js');
const CORE_FILE = path.join(__dirname, 'device-id-core.js');

function walkFiles(dir, prefix, result) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const key = prefix + '/' + entry.name;
    if (entry.isDirectory()) {
      walkFiles(full, key, result);
    } else if (entry.isFile()) {
      result[key] = fs.readFileSync(full);
    }
  }
}

function collectModules() {
  const modules = {};
  const serverFile = path.join(ROOT, 'server.js');
  modules['server.js'] = fs.readFileSync(serverFile, 'utf8');

  const libDir = path.join(ROOT, 'lib');
  const libEntries = fs.readdirSync(libDir, { withFileTypes: true });
  for (const entry of libEntries) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    modules['lib/' + entry.name] = fs.readFileSync(path.join(libDir, entry.name), 'utf8');
  }
  return modules;
}

function collectStaticFiles() {
  const files = {};
  walkFiles(path.join(ROOT, 'public'), '', files);
  walkFiles(path.join(ROOT, 'assets'), '/assets', files);
  return files;
}

function encodeFiles(files) {
  const encoded = {};
  Object.keys(files).forEach(function (name) {
    encoded[name] = files[name].toString('base64');
  });
  return encoded;
}

function listProductionPackages() {
  const rootPackage = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const queue = Object.keys(rootPackage.dependencies || {});
  const seen = Object.create(null);
  const dirs = [];

  while (queue.length) {
    const name = queue.shift();
    if (seen[name]) continue;
    seen[name] = true;

    const dir = path.join(ROOT, 'node_modules', name);
    const pkgFile = path.join(dir, 'package.json');
    if (!fs.existsSync(pkgFile)) continue;
    dirs.push(dir);

    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    } catch {
      continue;
    }
    const deps = Object.assign({}, pkg.dependencies, pkg.optionalDependencies);
    Object.keys(deps).forEach(function (dep) {
      if (!seen[dep]) queue.push(dep);
    });
  }

  return dirs;
}

const PRUNE_DIRS = [
  'test',
  'tests',
  '__tests__',
  'spec',
  'specs',
  'example',
  'examples',
  'coverage',
  'benchmark',
  'benchmarks',
  '.github',
];

// Browser builds, source maps, and type declaration files not needed at runtime
const PRUNE_PREFIXES = [
  'exceljs/dist/',
  'fontkit/dist/browser/',
  'brotli/',
  'pdfkit/js/pdfkit.standalone',
  'pdfkit/js/pdfkit.browser',
];

function shouldPruneFile(relPath) {
  if (/\.(map|d\.ts|md|markdown)$/i.test(relPath)) return true;
  return PRUNE_PREFIXES.some(function (prefix) {
    return relPath.indexOf(prefix) === 0;
  });
}

function walkPackage(dir, nodeModulesRoot, result) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.bin') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (PRUNE_DIRS.indexOf(entry.name) !== -1) continue;
      walkPackage(full, nodeModulesRoot, result);
    } else if (entry.isFile()) {
      const rel = path.relative(nodeModulesRoot, full).split(path.sep).join('/');
      if (result[rel] || shouldPruneFile(rel)) continue;
      result[rel] = fs.readFileSync(full);
    }
  }
}

function buildRuntimeBlob() {
  const packages = listProductionPackages();
  const files = {};
  const nodeModulesRoot = path.join(ROOT, 'node_modules');
  for (const dir of packages) {
    walkPackage(dir, nodeModulesRoot, files);
  }

  const encoded = {};
  Object.keys(files).forEach(function (rel) {
    encoded[rel] = files[rel].toString('base64');
  });

  const json = JSON.stringify(encoded);
  const gz = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
  const version = crypto.createHash('sha256').update(gz).digest('hex').slice(0, 16);

  return {
    blob: gz.toString('base64'),
    version: version,
    fileCount: Object.keys(files).length,
    size: gz.length,
  };
}

function build(deviceId, withExe) {
  const payload = {
    version: DeviceCore.ID_VERSION,
    modules: collectModules(),
    files: encodeFiles(collectStaticFiles()),
  };

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(deviceId, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  const fingerprint = crypto
    .createHash('sha256')
    .update(DeviceCore.ID_VERSION + '|' + deviceId)
    .digest('hex');

  const payloadLiteral = [
    '{',
    '  salt: ' + JSON.stringify(salt.toString('base64')) + ',',
    '  iv: ' + JSON.stringify(iv.toString('base64')) + ',',
    '  tag: ' + JSON.stringify(tag.toString('base64')) + ',',
    '  data: ' + JSON.stringify(encrypted.toString('base64')),
    '}',
  ].join('\n');

  const runtimeDeps = buildRuntimeBlob();

  let runtime = fs.readFileSync(TEMPLATE_FILE, 'utf8');
  const coreSource = fs.readFileSync(CORE_FILE, 'utf8');

  runtime = runtime.replace('// __DEVICE_CORE__', function () {
    return coreSource;
  });
  runtime = runtime.replace("'__EXPECTED_FINGERPRINT__'", function () {
    return JSON.stringify(fingerprint);
  });
  runtime = runtime.replace('__PAYLOAD__', function () {
    return payloadLiteral;
  });
  runtime = runtime.replace("'__RUNTIME_VERSION__'", function () {
    return JSON.stringify(runtimeDeps.version);
  });
  runtime = runtime.replace("'__RUNTIME_BLOB__'", function () {
    return JSON.stringify(runtimeDeps.blob);
  });

  const suffix = deviceId.split('-').slice(-2).join('');
  const outputFile = path.join(DIST_DIR, 'LSPD-Server-' + suffix + '.cjs');
  const exeFile = path.join(DIST_DIR, 'LSPD-Server-' + suffix + '.exe');

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(outputFile, runtime, 'utf8');

  if (withExe) {
    createSeaExecutable(outputFile, exeFile);
  }

  return {
    outputFile: outputFile,
    exeFile: withExe ? exeFile : '',
    size: Buffer.byteLength(runtime, 'utf8'),
    moduleCount: Object.keys(payload.modules).length,
    fileCount: Object.keys(payload.files).length,
    runtimeDeps: runtimeDeps,
  };
}

function main() {
  const input = process.argv[2];
  const withExe = process.argv.indexOf('--exe') !== -1;
  const deviceId = DeviceCore.normalizeDeviceId(input);

  if (!deviceId) {
    console.error('用法：node tools/build-locked.js <设备标识符> [--exe]');
    console.error('示例：node tools/build-locked.js LSPD-1A2B-3C4D-5E6F-7081-92A3-B4C5-D6E7 --exe');
    process.exitCode = 1;
    return;
  }

  const result = build(deviceId, withExe);
  console.log('');
  console.log('已生成加密运行文件：');
  console.log('  ' + result.outputFile);
  console.log('  体积：' + (result.size / 1024).toFixed(1) + ' KB');
  console.log('  模块：' + result.moduleCount + ' 个，静态文件：' + result.fileCount + ' 个');
  console.log('  内置软件组件：' + result.runtimeDeps.fileCount + ' 个文件，' +
    (result.runtimeDeps.size / 1024).toFixed(1) + ' KB');
  if (result.exeFile) {
    console.log('  Windows 可执行文件：' + result.exeFile);
    console.log('  （双击或命令行运行，无需安装 Node.js）');
  }
  console.log('');
  console.log('首次在目标设备运行时，校验通过后会自动安装网站所需软件组件。');
}

main();
