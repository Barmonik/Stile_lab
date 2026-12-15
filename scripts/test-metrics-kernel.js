#!/usr/bin/env node
/**
 * Живой тест мониторинга CPU/RAM/GPU: реальный сервер JupyterLab и реальный kernel.
 * Предусловие: сервер запущен (например, .venv/bin/jupyter lab --port 8902
 * --IdentityProvider.token='') и есть kernelspec python3.
 * Проверяет полный путь, который делает юзерскрипт:
 *   POST /api/sessions -> WebSocket channels -> execute_request -> iopub stream.
 * Запуск: node scripts/test-metrics-kernel.js [PORT]
 */
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:' + (process.argv[2] || '8902');

// Берём ТОТ ЖЕ код мониторинга, что исполняет юзерскрипт.
let src = fs.readFileSync(path.join(__dirname, '..', 'html-mode', 'StileLab.user.js'), 'utf8');
const mCode = src.match(/const MONITOR_CODE = ([\s\S]*?);\n/);
if (!mCode) { console.log('FAIL: MONITOR_CODE не найден в StileLab.user.js'); process.exit(1); }
const MONITOR_CODE = eval(mCode[1]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // 1. Страница /lab — получаем cookie (в т.ч. _xsrf).
  const page = await fetch(BASE + '/lab');
  const setCookies = (page.headers.getSetCookie ? page.headers.getSetCookie() : [])
    .map((c) => c.split(';')[0]);
  const cookie = setCookies.join('; ');
  const xsrfM = cookie.match(/(?:^|;\s*)(?:_xsrf|XSRFToken)=([^;]+)/);
  const xsrf = xsrfM ? decodeURIComponent(xsrfM[1]) : '';
  console.log('cookie получены:', Boolean(cookie), '| xsrf:', Boolean(xsrf));

  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (xsrf) headers['X-XSRFToken'] = xsrf;

  // 2. Создаём сессию с kernel python3 (как делает startMonitor в юзерскрипте).
  const resp = await fetch(BASE + '/api/sessions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      path: 'sl-test-' + Date.now(),
      name: 'sl-test',
      type: 'console',
      kernel: { name: 'python3' }
    })
  });
  if (!resp.ok) {
    console.log('FAIL: POST /api/sessions ->', resp.status, await resp.text());
    process.exit(1);
  }
  const sess = await resp.json();
  console.log('сессия создана:', sess.id.slice(0, 8) + '…', '| kernel:', sess.kernel.id.slice(0, 8) + '…');

  // 3. WebSocket-каналы kernel'а.
  const wsUrl = BASE.replace(/^http/, 'ws') + '/api/kernels/' + sess.kernel.id +
    '/channels?session_id=' + encodeURIComponent(sess.id);
  const ws = new WebSocket(wsUrl);
  const msgId = 'sl-test-' + Date.now();

  ws.addEventListener('open', () => {
    console.log('WS открыт, отправляю execute_request…');
    ws.send(JSON.stringify({
      header: {
        msg_id: msgId,
        session: sess.id,
        username: 'sl-test',
        date: new Date().toISOString(),
        msg_type: 'execute_request',
        version: '5.3'
      },
      parent_header: {},
      metadata: {},
      content: { code: MONITOR_CODE, silent: false, store_history: false },
      buffers: []
    }));
  });

  const result = await new Promise((resolve) => {
    const to = setTimeout(() => resolve(null), 90000);
    ws.addEventListener('message', (evt) => {
      const raw = typeof evt.data === 'string' ? evt.data : String(evt.data);
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { return; }
      if (msg.channel === 'iopub' && msg.msg_type === 'stream' &&
          String(msg.content.text || '').includes('STILEMETRICS')) {
        clearTimeout(to);
        resolve(String(msg.content.text));
      }
    });
    ws.addEventListener('error', () => { clearTimeout(to); resolve(null); });
  });

  if (!result) {
    console.log('FAIL: ответ kernel не получен за 90с');
    await fetch(BASE + '/api/sessions/' + sess.id, { method: 'DELETE', headers });
    process.exit(1);
  }

  // 4. Разбор метрик.
  const json = result.substring(result.indexOf('STILEMETRICS') + 'STILEMETRICS'.length).trim();
  const metrics = JSON.parse(json);
  console.log('метрики:', JSON.stringify(metrics));
  const cpuOk = typeof metrics.cpu === 'number' && metrics.cpu >= 0;
  const ramOk = typeof metrics.ram_total === 'number' && metrics.ram_total > 0;
  const gpuOk = Array.isArray(metrics.gpus); // пусто на машине без GPU — это норма
  console.log('CPU:', cpuOk ? 'ok' : 'FAIL', '| RAM:', ramOk ? 'ok' : 'FAIL', '| GPU-поле:', gpuOk ? 'ok' : 'FAIL');

  // 5. Убираем за собой (как stopMonitor в юзерскрипте).
  ws.close();
  await fetch(BASE + '/api/sessions/' + sess.id, { method: 'DELETE', headers });
  console.log('сессия удалена');

  if (cpuOk && ramOk && gpuOk) {
    console.log('ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ');
    process.exit(0);
  }
  console.log('ЕСТЬ ПРОВАЛЫ');
  process.exit(1);
})().catch((e) => { console.log('ERROR:', e); process.exit(1); });
