'use strict';

// Build Windows native executables with Node SEA
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BUILD_DIR = path.join(ROOT, '.build');
const POSTJECT_CLI = path.join(ROOT, 'node_modules', 'postject', 'dist', 'cli.js');
const SEA_SENTINEL = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

function toRelative(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function createSeaExecutable(entryFile, outputFile) {
  if (!fs.existsSync(POSTJECT_CLI)) {
    throw new Error('未找到 postject，请先执行：npm install --no-save postject');
  }

  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(outputFile), { recursive: true });

  const stamp = Date.now() + '-' + Math.random().toString(16).slice(2, 8);
  const configFile = path.join(BUILD_DIR, 'sea-' + stamp + '.json');
  const blobFile = path.join(BUILD_DIR, 'sea-' + stamp + '.blob');

  fs.writeFileSync(configFile, JSON.stringify({
    main: toRelative(entryFile),
    output: toRelative(blobFile),
    disableExperimentalSEAWarning: true,
  }, null, 2), 'utf8');

  execFileSync(process.execPath, ['--experimental-sea-config', toRelative(configFile)], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  fs.copyFileSync(process.execPath, outputFile);
  execFileSync(process.execPath, [
    POSTJECT_CLI,
    outputFile,
    'NODE_SEA_BLOB',
    blobFile,
    '--sentinel-fuse',
    SEA_SENTINEL,
  ], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  fs.unlinkSync(configFile);
  fs.unlinkSync(blobFile);

  return outputFile;
}

module.exports = { createSeaExecutable };
