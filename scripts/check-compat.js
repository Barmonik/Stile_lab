#!/usr/bin/env node
/**
 * Сверка установленных версий с ranges ядра JupyterLab (staging package.json).
 * Использование: node scripts/check-compat.js <путь-к-staging-package.json>
 * Пакеты, отсутствующие в локальном node_modules, пропускаются: их webpack
 * берёт из core-path целевой машины.
 */
const fs = require('fs');
const path = require('path');

const corePath = process.argv[2] || '/tmp/stile-core/package.json';
const core = JSON.parse(fs.readFileSync(corePath, 'utf8'));
const semver = require('semver');

let checked = 0;
const missing = [];
const bad = [];

for (const scope of ['dependencies', 'devDependencies']) {
  for (const [name, range] of Object.entries(core[scope] || {})) {
    const pj = path.join(__dirname, '..', 'node_modules', name, 'package.json');
    if (!fs.existsSync(pj)) {
      missing.push(name);
      continue;
    }
    const v = JSON.parse(fs.readFileSync(pj, 'utf8')).version;
    checked++;
    if (!semver.satisfies(v, range)) {
      bad.push(`${name}@${v} vs core ${range}`);
    }
  }
}

console.log(`Сверено установленных пакетов: ${checked}`);
console.log(`Отсутствуют локально (резолвятся из core-path целевой машины): ${missing.length}`);
if (bad.length) {
  console.log('НЕСОВПАДЕНИЯ:');
  for (const line of bad) console.log('  ' + line);
  process.exit(1);
}
console.log('OK: все установленные версии удовлетворяют диапазонам ядра ' + core.version);
