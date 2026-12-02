'use strict';

// Build Windows native executables
// Usage:
//   node tools/build-native.js                 build the device ID tool only
//   node tools/build-native.js <device-id>     also build the site server locked to that device

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSeaExecutable } = require('./native-builder');

const ROOT = path.join(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const BUILD_DIR = path.join(ROOT, '.build');

function buildDeviceTool() {
  const coreSource = fs.readFileSync(path.join(__dirname, 'device-id-core.js'), 'utf8');
  const mainSource = fs.readFileSync(path.join(__dirname, 'device-id.js'), 'utf8')
    .replace("const DeviceCore = require('./device-id-core');", '');

  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const entryFile = path.join(BUILD_DIR, 'device-entry.js');
  fs.writeFileSync(entryFile, coreSource + '\n' + mainSource, 'utf8');

  return createSeaExecutable(entryFile, path.join(DIST_DIR, 'LSPD-DeviceID.exe'));
}

function main() {
  const input = process.argv[2];

  // Without arguments, only the device ID tool is built
  if (!input) {
    const deviceExe = buildDeviceTool();
    console.log('已生成设备标识工具：' + deviceExe);
    return;
  }

  const DeviceCore = require('./device-id-core');
  const deviceId = DeviceCore.normalizeDeviceId(input);
  if (!deviceId) {
    console.error('设备标识符格式不正确：' + input);
    process.exitCode = 1;
    return;
  }

  // Generate the encrypted bundle and inject it into a native exe
  execFileSync(process.execPath, [path.join(__dirname, 'build-locked.js'), deviceId, '--exe'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

main();
