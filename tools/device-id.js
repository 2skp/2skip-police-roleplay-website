'use strict';

// Server device identifier tool
// Usage: node tools/device-id.js [--json]

const DeviceCore = require('./device-id-core');

function printJson() {
  const info = DeviceCore.collectDeviceInfo();
  let id = '';
  try {
    id = DeviceCore.computeDeviceId(info);
  } catch {
    id = '';
  }
  console.log(
    JSON.stringify(
      {
        deviceId: id,
        platform: info.platform,
        components: {
          machineGuid: info.machineGuid,
          systemUuid: info.systemUuid,
          boardSerial: info.boardSerial,
          cpuId: info.cpuId,
          fallback: info.fallback,
        },
      },
      null,
      2
    )
  );
  if (!id) process.exitCode = 1;
}

function printHuman() {
  const info = DeviceCore.collectDeviceInfo();
  let id = '';
  try {
    id = DeviceCore.computeDeviceId(info);
  } catch {
    id = '';
  }

  console.log('');
  console.log('==================================================');
  console.log('   LSPD 内部警务系统 · 服务器设备标识');
  console.log('==================================================');
  console.log('');

  if (!id) {
    console.log('   无法读取本机硬件信息，请以管理员身份重新运行。');
    console.log('');
    process.exitCode = 1;
    return '';
  }

  console.log('   设备标识符（请完整复制这一行）：');
  console.log('');
  console.log('   ' + id);
  console.log('');
  console.log('--------------------------------------------------');
  console.log('   采集到的硬件信息：');
  if (info.machineGuid) console.log('   MachineGuid : ' + info.machineGuid);
  if (info.systemUuid) console.log('   系统 UUID   : ' + info.systemUuid);
  if (info.boardSerial) console.log('   主板序列号  : ' + info.boardSerial);
  if (info.cpuId) console.log('   CPU 标识    : ' + info.cpuId);
  if (info.fallback) console.log('   备用标识    : ' + info.fallback);
  if (info.platform !== 'win32') {
    console.log('   提示        : 当前系统为 ' + info.platform + '，建议在目标 Windows 服务器上运行本工具。');
  }
  console.log('--------------------------------------------------');
  console.log('   将上面的设备标识符发送给管理员，即可生成仅能在');
  console.log('   本机运行的加密运行文件。更换系统或更换主板后');
  console.log('   标识符会变化，需要重新生成运行文件。');
  console.log('==================================================');
  console.log('');
  return id;
}

// When double-clicked: copy to clipboard, save as a text file, and wait before closing
function holdWindow(id) {
  // When double-clicked, stdin is the console; do not block when invoked by scripts or pipes
  if (process.stdin.isTTY !== true) return;

  if (id) {
    const copied = copyToClipboard(id);
    const saved = saveIdFile(id);
    console.log('');
    if (copied) console.log('   设备标识符已复制到剪贴板，可直接粘贴发送给管理员。');
    if (saved) console.log('   同时已保存为文件：' + saved);
    console.log('');
  }

  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('   按回车键关闭此窗口...', function () {
    rl.close();
  });
}

function copyToClipboard(text) {
  try {
    const { spawnSync } = require('child_process');
    const result = spawnSync('clip', [], { input: text, timeout: 5000, windowsHide: true });
    return result.status === 0;
  } catch {
    return false;
  }
}

function saveIdFile(text) {
  try {
    const fs = require('fs');
    const path = require('path');
    const file = path.join(path.dirname(process.execPath), 'LSPD-DeviceID.txt');
    fs.writeFileSync(file, text + '\r\n', 'utf8');
    return file;
  } catch {
    return '';
  }
}

if (process.argv.indexOf('--json') !== -1) {
  printJson();
} else {
  printHuman();
  holdWindow();
}
