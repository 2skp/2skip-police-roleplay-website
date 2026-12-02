'use strict';

// Core device identifier algorithm
// This file is shared by the device info tool and the encrypted runtime bundle; both copies must stay identical.

var DeviceCore = (function () {
  'use strict';

  const os = require('os');
  const crypto = require('crypto');
  const { execFileSync } = require('child_process');

  const ID_PREFIX = 'LSPD';
  const ID_VERSION = 'LSPD-DEVICE-V1';

  function runPowerShell(script) {
    try {
      return execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 25000,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
    } catch {
      return '';
    }
  }

  function runRegQuery() {
    try {
      return execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 10000,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
    } catch {
      return '';
    }
  }

  function cleanValue(value) {
    let text = String(value || '').trim();
    if (!text) return '';
    const lower = text.toLowerCase();
    const placeholders = [
      'none',
      'null',
      'default string',
      'to be filled by o.e.m.',
      'system serial number',
      'chassis serial number',
      'not applicable',
      'invalid',
      'unknown',
      '0',
      '00000000',
    ];
    if (placeholders.indexOf(lower) !== -1) return '';
    if (/^0+$/.test(text)) return '';
    if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/i.test(text)) return '';
    if (/^ffffffff-ffff-ffff-ffff-ffffffffffff$/i.test(text)) return '';
    // Common VM shared UUID; must not be used for unique binding
    if (/^03000200-0400-0500-0006-000700080009$/i.test(text)) return '';
    return text;
  }

  function parseMarkedOutput(output) {
    const result = {};
    const lines = String(output || '').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      const index = trimmed.indexOf('=');
      if (index === -1) continue;
      const key = trimmed.slice(0, index).trim();
      if (key.indexOf('__LSPD_') !== 0) continue;
      result[key] = trimmed.slice(index + 1).trim();
    }
    return result;
  }

  const HARDWARE_SCRIPT = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$guid = (Get-ItemProperty \'HKLM:\\SOFTWARE\\Microsoft\\Cryptography\' -Name MachineGuid).MachineGuid',
    '$product = Get-CimInstance -ClassName Win32_ComputerSystemProduct',
    '$board = Get-CimInstance -ClassName Win32_BaseBoard',
    '$cpu = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1',
    '"__LSPD_MACHINE_GUID=$guid"',
    '"__LSPD_SYSTEM_UUID=$($product.UUID)"',
    '"__LSPD_BOARD_SERIAL=$($board.SerialNumber)"',
    '"__LSPD_CPU_ID=$($cpu.ProcessorId)"',
  ].join('\n');

  function readMachineGuidByReg() {
    const output = runRegQuery();
    const match = String(output || '').match(/MachineGuid\s+REG_\w+\s+([^\s]+)/i);
    return match ? cleanValue(match[1]) : '';
  }

  function collectMacAddresses() {
    const result = [];
    const interfaces = os.networkInterfaces();
    Object.keys(interfaces).forEach((name) => {
      const list = interfaces[name] || [];
      list.forEach((item) => {
        if (!item || item.internal) return;
        const mac = String(item.mac || '').toLowerCase();
        if (!mac || mac === '00:00:00:00:00:00') return;
        if (result.indexOf(mac) === -1) result.push(mac);
      });
    });
    result.sort();
    return result;
  }

  function collectDeviceInfo() {
    const info = {
      platform: process.platform,
      machineGuid: '',
      systemUuid: '',
      boardSerial: '',
      cpuId: '',
      fallback: '',
    };

    if (process.platform === 'win32') {
      const marked = parseMarkedOutput(runPowerShell(HARDWARE_SCRIPT));
      info.machineGuid = cleanValue(marked.__LSPD_MACHINE_GUID) || readMachineGuidByReg();
      info.systemUuid = cleanValue(marked.__LSPD_SYSTEM_UUID);
      info.boardSerial = cleanValue(marked.__LSPD_BOARD_SERIAL);
      info.cpuId = cleanValue(marked.__LSPD_CPU_ID);
    }

    if (!info.machineGuid && !info.systemUuid && !info.boardSerial && !info.cpuId) {
      const cpus = os.cpus() || [];
      info.fallback = [
        os.hostname(),
        cpus[0] && cpus[0].model ? cpus[0].model : '',
        os.arch(),
        String(os.totalmem()),
        collectMacAddresses().join(','),
      ].join('|');
    }

    return info;
  }

  function buildSeed(info) {
    // Prefer the most stable unique source so occasional query failures do not make the identifier drift
    if (info.machineGuid) return 'MACHINE|' + info.machineGuid.toUpperCase();
    if (info.systemUuid) return 'UUID|' + info.systemUuid.toUpperCase();
    if (info.boardSerial) return 'BOARD|' + info.boardSerial.toUpperCase();
    if (info.cpuId) return 'CPU|' + info.cpuId.toUpperCase();
    if (info.fallback) return 'FALLBACK|' + info.fallback.toUpperCase();
    return '';
  }

  function formatDeviceId(hex) {
    const groups = String(hex || '').slice(0, 32).toUpperCase().match(/.{4}/g) || [];
    return ID_PREFIX + '-' + groups.join('-');
  }

  function computeDeviceId(info) {
    const source = info || collectDeviceInfo();
    const seed = buildSeed(source);
    if (!seed) throw new Error('无法读取本机硬件标识');
    const digest = crypto.createHash('sha256').update(ID_VERSION + '|' + seed).digest('hex');
    return formatDeviceId(digest);
  }

  function normalizeDeviceId(value) {
    const compact = String(value || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (!compact) return '';
    if (compact.indexOf(ID_PREFIX) !== 0) return '';
    const rest = compact.slice(ID_PREFIX.length);
    if (!/^[0-9A-F]{32}$/.test(rest)) return '';
    return formatDeviceId(rest);
  }

  function getDeviceId() {
    return computeDeviceId(collectDeviceInfo());
  }

  return {
    ID_VERSION: ID_VERSION,
    collectDeviceInfo: collectDeviceInfo,
    computeDeviceId: computeDeviceId,
    normalizeDeviceId: normalizeDeviceId,
    getDeviceId: getDeviceId,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = DeviceCore;
}
