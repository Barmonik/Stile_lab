#!/usr/bin/env node
/**
 * Логический тест HTML-режима StileLab.user.js без браузера.
 * Эмулирует DOM, localStorage, XHR и Contents API (виртуальная ФС) и проверяет:
 *   1) DELETE непустой директории -> рекурсивное удаление детей -> затем исходный запрос;
 *   2) DELETE файла -> сразу исходный запрос;
 *   3) DELETE пустой директории -> сразу исходный запрос;
 *   4) на DELETE-запросах к Contents API передаётся X-XSRFToken.
 * Запуск: node scripts/test-html-mode.js
 */
const fs = require('fs');
const path = require('path');

const scriptPath = path.join(__dirname, '..', 'html-mode', 'StileLab.user.js');
let src = fs.readFileSync(scriptPath, 'utf8')
  .replace(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\n/, '');

// ---- Виртуальная файловая система ------------------------------------------
// work/proj/ -> a.txt, sub/note.ipynb
const fsTree = {
  files: new Set(['work/proj/a.txt', 'work/proj/sub/note.ipynb']),
  dirs: new Set(['work/proj', 'work/proj/sub'])
};

const apiLog = [];
const origSendLog = [];

function modelOf(p) {
  if (fsTree.files.has(p)) return { type: 'file', path: p, content: null };
  if (fsTree.dirs.has(p)) {
    const content = [];
    for (const f of fsTree.files) {
      if (f.startsWith(p + '/') && !f.slice(p.length + 1).includes('/')) {
        content.push({ type: 'file', path: f });
      }
    }
    for (const d of fsTree.dirs) {
      if (d !== p && d.startsWith(p + '/') && !d.slice(p.length + 1).includes('/')) {
        content.push({ type: 'directory', path: d });
      }
    }
    return { type: 'directory', path: p, content };
  }
  return null;
}

async function mockFetch(url, opts) {
  const u = new URL(url, 'http://x/lab');
  const method = (opts && opts.method) || 'GET';
  apiLog.push(method + ' ' + u.pathname);
  mockFetch.lastXsrf = opts && opts.headers && opts.headers['X-XSRFToken'];
  const m = u.pathname.match(/\/api\/contents\/(.+)$/);
  if (!m) return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  const p = m[1].split('/').map(decodeURIComponent).join('/');
  if (method === 'DELETE') {
    if (!fsTree.files.has(p) && !fsTree.dirs.has(p)) {
      return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
    }
    fsTree.files.delete(p);
    fsTree.dirs.delete(p);
    return { ok: true, status: 204, json: async () => null };
  }
  const model = modelOf(p);
  if (!model) return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  return { ok: true, status: 200, json: async () => model };
}

// ---- Моки браузерного окружения ----------------------------------------------
function makeEl(tag) {
  return {
    tag, style: { cssText: '' }, children: [],
    setAttribute: () => {}, appendChild: () => {}, addEventListener: () => {},
    onclick: null, oninput: null, textContent: '', innerHTML: '',
    value: '', checked: false, title: ''
  };
}
const styleEl = makeEl('style');
const els = { 'stile-lab-html-style': styleEl };
global.document = {
  cookie: '_xsrf=testtoken123; other=1',
  querySelector: (sel) => (sel === '.jp-LabShell' ? {} : null),
  querySelectorAll: () => [],
  getElementById: (id) => els[id] || (els[id] = makeEl('div')),
  createElement: (tag) => (tag === 'style' ? styleEl : makeEl(tag)),
  head: { appendChild: () => {} },
  body: { appendChild: () => {} }
};
global.localStorage = { getItem: () => null, setItem: () => {} };
global.MutationObserver = class { observe() {} };
global.requestAnimationFrame = (fn) => fn();
global.prompt = () => null;
global.location = { href: 'http://x/lab' };
global.window = { crypto: null, addEventListener: () => {} };
global.fetch = mockFetch;
const rawOpen = function (m, u) { this._m = m; this._u = u; };
const rawSend = function () { origSendLog.push(this._m + ' ' + this._u); };
global.XMLHttpRequest = class FakeXHR {
  open(m, u) { this._m = m; this._u = u; }
  send() { origSendLog.push(this._m + ' ' + this._u); }
};

eval(src);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let failed = 0;

  // 1. DELETE непустой директории: дети удаляются снизу вверх, затем исходный запрос.
  apiLog.length = 0;
  origSendLog.length = 0;
  const xhr1 = new XMLHttpRequest();
  xhr1.open('DELETE', '/api/contents/work/proj');
  xhr1.send();
  await sleep(30);
  const gotDeletes = apiLog.filter((l) => l.startsWith('DELETE')).map((l) => l.replace('DELETE ', ''));
  const expected = [
    '/api/contents/work/proj/a.txt',
    '/api/contents/work/proj/sub/note.ipynb',
    '/api/contents/work/proj/sub'
  ];
  const dirEmpty = !fsTree.files.has('work/proj/a.txt') &&
                   !fsTree.files.has('work/proj/sub/note.ipynb') &&
                   !fsTree.dirs.has('work/proj/sub');
  const sentOnce = origSendLog.length === 1 &&
                   origSendLog[0] === 'DELETE /api/contents/work/proj';
  const orderOk = JSON.stringify(gotDeletes) === JSON.stringify(expected);
  const xsrfOk = mockFetch.lastXsrf === 'testtoken123';
  console.log('1) непустая директория:');
  console.log('   DELETE по порядку:', orderOk ? 'ok' : 'FAIL: ' + gotDeletes.join(' | '));
  console.log('   содержимое опустошено:', dirEmpty,
              '| исходный запрос отправлен 1 раз:', sentOnce,
              '| X-XSRFToken передан:', xsrfOk);
  if (!(dirEmpty && sentOnce && orderOk && xsrfOk)) { failed++; }

  // 2. DELETE файла: без рекурсии, только исходный запрос.
  fsTree.files.add('work/proj/a.txt');
  apiLog.length = 0;
  origSendLog.length = 0;
  const xhr2 = new XMLHttpRequest();
  xhr2.open('DELETE', '/api/contents/work/proj/a.txt');
  xhr2.send();
  await sleep(30);
  const fileDeletes = apiLog.filter((l) => l.startsWith('DELETE')).length;
  console.log('2) файл: лишних DELETE (0):', fileDeletes === 0,
              '| исходный запрос отправлен:', origSendLog.length === 1);
  if (!(fileDeletes === 0 && origSendLog.length === 1)) { failed++; }

  // 3. DELETE пустой директории: без рекурсии, только исходный запрос.
  fsTree.dirs.add('work/empty');
  apiLog.length = 0;
  origSendLog.length = 0;
  const xhr3 = new XMLHttpRequest();
  xhr3.open('DELETE', '/api/contents/work/empty');
  xhr3.send();
  await sleep(30);
  const emptyDeletes = apiLog.filter((l) => l.startsWith('DELETE')).length;
  console.log('3) пустая директория: лишних DELETE (0):', emptyDeletes === 0,
              '| исходный запрос отправлен:', origSendLog.length === 1);
  if (!(emptyDeletes === 0 && origSendLog.length === 1)) { failed++; }

  // 4. Выключатель в панели отключает перехват: скрипт перезапускается
  //    с settings.recursiveDelete=false и чистыми прототипами XHR.
  apiLog.length = 0;
  origSendLog.length = 0;
  XMLHttpRequest.prototype.open = rawOpen;
  XMLHttpRequest.prototype.send = rawSend;
  global.localStorage.getItem = () => JSON.stringify({ recursiveDelete: false });
  eval(src);
  fsTree.files.add('work/proj/a.txt');
  const xhr4 = new XMLHttpRequest();
  xhr4.open('DELETE', '/api/contents/work/proj');
  xhr4.send();
  await sleep(30);
  const intercepted = apiLog.filter((l) => l.startsWith('GET /api/contents')).length;
  console.log('4) перехват выключен настройкой: GET-проверок (0):', intercepted === 0,
              '| исходный запрос отправлен:', origSendLog.length === 1);
  if (!(intercepted === 0 && origSendLog.length === 1)) { failed++; }

  if (failed) {
    console.log('ПРОВАЛЕНО ПРОВЕРОК: ' + failed);
    process.exit(1);
  }
  console.log('ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ');
  // В юзерскрипте есть setInterval — без явного выхода Node не завершится.
  process.exit(0);
})().catch((e) => { console.log('ERROR:', e); process.exit(1); });
