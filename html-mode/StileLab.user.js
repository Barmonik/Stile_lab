// ==UserScript==
// @name         Stile Lab (HTML mode)
// @namespace    stile-lab
// @version      1.2.0
// @description  Визуальная настройка JupyterLab прямо в браузере: без установки расширений, без npm, без рестарта сервера. Работает через userscript-менеджер (Tampermonkey/Violentmonkey) или вставкой в консоль DevTools. Умеет рекурсивно удалять непустые директории и показывать загрузку CPU/RAM/GPU (через вспомогательный kernel — без правок сервера).
// @match        *://*/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // Работаем только на странице JupyterLab: ищем характерные DOM-признаки.
  function isJupyterLab() {
    return !!document.querySelector('.jp-LabShell') ||
           !!document.querySelector('[data-jp-theme-light]') ||
           !!document.querySelector('.jp-MainAreaWidget');
  }
  if (!isJupyterLab()) return;

  const KEY = 'stile-lab-html:v1';
  const DEFAULTS = {
    uiFontSize: 13,
    codeFont: 'monospace',
    codeFontSize: 13,
    lineNumbers: true,
    dark: false,
    recursiveDelete: true,
    presets: []
  };

  // Настройки живут в localStorage браузера: сервер не участвует вообще,
  // поэтому корпоративные ограничения на запись в окружение не важны.
  function loadSettings() {
    try {
      return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}'));
    } catch (e) {
      return Object.assign({}, DEFAULTS);
    }
  }
  function saveSettings(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* quota */ }
  }

  let S = loadSettings();

  // ---- Применение настроек --------------------------------------------------
  function applySettings() {
    let style = document.getElementById('stile-lab-html-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'stile-lab-html-style';
      document.head.appendChild(style);
    }
    // Все правила помечены !important, чтобы перекрыть стили темы JupyterLab.
    style.textContent = [
      ':root {',
      '  --jp-ui-font-size0: ' + (S.uiFontSize - 1) + 'px;',
      '  --jp-ui-font-size1: ' + S.uiFontSize + 'px;',
      '  --jp-ui-font-size2: ' + (S.uiFontSize + 1) + 'px;',
      '  --jp-ui-font-size3: ' + (S.uiFontSize + 3) + 'px;',
      '}',
      '.CodeMirror, .jp-CodeMirrorEditor .cm-editor {',
      '  font-family: ' + S.codeFont + ' !important;',
      '  font-size: ' + S.codeFontSize + 'px !important;',
      '}',
      S.lineNumbers ? '' : '.CodeMirror-gutters, .cm-gutters { display: none !important; }'
    ].join('\n');

    // CodeMirror 5 (ядро редактора в JupyterLab 3.x): номера строк и отступ
    // переключаются живым API редактора, без пересоздания ячеек.
    document.querySelectorAll('.CodeMirror').forEach(function (el) {
      try {
        if (el.CodeMirror) {
          el.CodeMirror.setOption('lineNumbers', S.lineNumbers);
          el.CodeMirror.setOption('indentUnit', 4);
        }
      } catch (e) { /*ignore*/ }
    });

    // Если приложение доступно глобально, штатно переключаем тему;
    // иначе работает только CSS-часть (шрифты, номера строк).
    try {
      const app = window.jupyterlab || window.jupyterapp;
      if (app && app.commands) {
        const target = S.dark ? 'JupyterLab Dark' : 'JupyterLab Light';
        app.commands.execute('apputils:change-theme', { theme: target }).catch(function () {});
      }
    } catch (e) { /*ignore*/ }
  }

  // ---- Рекурсивное удаление директорий ---------------------------------------
  // Сервер (jupyter_server 1.x под JupyterLab 3.6.x) отказывается удалять
  // непустые директории: 400 "Directory not empty" — корзина (send2trash)
  // пропускается, когда директория лежит на другом устройстве, или когда
  // delete_to_trash=False в конфиге. Обход на клиенте: перехватываем исходящий
  // DELETE, рекурсивно удаляем содержимое через тот же Contents API (файлы
  // удаляются нормально), и когда директория пуста — пропускаем стандартный
  // запрос, который уже срабатывает штатно. Сервер не модифицируется.
  function getXsrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)(?:_xsrf|XSRFToken)=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function apiHeaders() {
    const h = { 'Content-Type': 'application/json' };
    const t = getXsrfToken();
    if (t) h['X-XSRFToken'] = t;
    return h;
  }

  function encodeContentsPath(path) {
    return path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  }

  function apiJson(url, opts) {
    return fetch(url, Object.assign({ credentials: 'same-origin' }, opts)).then(function (resp) {
      if (!resp.ok) throw new Error(resp.status + ' ' + resp.statusText);
      return resp.status === 204 ? null : resp.json();
    });
  }

  const MAX_TREE_DEPTH = 30;

  // Рекурсивно удаляет запись: сначала содержимое директорий, потом саму запись.
  async function deleteEntry(entry, depth) {
    if (depth > MAX_TREE_DEPTH) {
      throw new Error('слишком глубокая вложенность (>' + MAX_TREE_DEPTH + ')');
    }
    if (entry.type === 'directory') {
      const full = await apiJson(
        'api/contents/' + encodeContentsPath(entry.path) + '?content=1',
        { headers: apiHeaders() }
      );
      for (const child of (full.content || [])) {
        await deleteEntry(child, depth + 1);
      }
    }
    await apiJson(
      'api/contents/' + encodeContentsPath(entry.path),
      { method: 'DELETE', headers: apiHeaders() }
    );
  }

  // Если DELETE адресован непустой директории — опустошаем её; иначе ничего не делаем.
  async function emptyDirectoryIfNonEmpty(path) {
    const model = await apiJson(
      'api/contents/' + encodeContentsPath(path) + '?content=1',
      { headers: apiHeaders() }
    );
    if (model.type !== 'directory') return; // файл — сервер разберётся сам
    const content = model.content || [];
    if (content.length === 0) return;       // пустая — сервер удалит штатно
    console.info('Stile Lab: рекурсивное удаление ' + path + ' (' + content.length + ' записей)...');
    for (const child of content) {
      await deleteEntry(child, 0);
    }
    console.info('Stile Lab: содержимое удалено, директория передаётся штатному Delete.');
  }

  // Перехват XHR: JupyterLab ходит на сервер через XMLHttpRequest.
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__slMethod = String(method || '').toUpperCase();
    this.__slUrl = String(url || '');
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const xhr = this;
    let interceptPath = null;
    if (S.recursiveDelete !== false && xhr.__slMethod === 'DELETE') {
      try {
        const u = new URL(xhr.__slUrl, location.href);
        const m = u.pathname.match(/\/api\/contents\/(.+)$/);
        if (m) interceptPath = m[1].split('/').map(decodeURIComponent).join('/');
      } catch (e) { /* невалидный URL — идём штатно */ }
    }
    if (!interceptPath) {
      return origSend.call(this, body);
    }
    // Сначала опустошаем директорию (при ошибке — запрос уйдёт как есть,
    // и диалог ошибки покажет настоящую причину сервера).
    emptyDirectoryIfNonEmpty(interceptPath)
      .catch(function (e) {
        console.warn('Stile Lab: рекурсивное удаление не удалось — запрос передан серверу как есть:', e);
      })
      .then(function () {
        origSend.call(xhr, body);
      });
  };

  // ---- Мониторинг CPU/RAM/GPU -------------------------------------------------
  // Данные о загрузке — серверные, поэтому берём их штатным Jupyter API:
  //   1) RAM ядра: /api/metrics/v1, если в образе есть jupyter-resource-usage;
  //   2) CPU/RAM/GPU машины: вспомогательный kernel (python3), созданный через
  //      /api/sessions, в котором выполняется код мониторинга. Сервер не
  //      модифицируется — используются только стандартные endpoints.
  const MONITOR_MARKER = 'STILEMETRICS';
  const MONITOR_CODE = [
    'import json, time',
    'def _sl_metrics():',
    '    out = {}',
    '    try:',
    '        def _cpu():',
    '            with open("/proc/stat") as f:',
    '                vals = list(map(int, f.readline().split()[1:]))',
    '            return sum(vals), vals[3] + vals[4]',
    '        t1, i1 = _cpu()',
    '        time.sleep(0.25)',
    '        t2, i2 = _cpu()',
    '        dt = t2 - t1',
    '        out["cpu"] = round((1 - (i2 - i1) / dt) * 100, 1) if dt > 0 else None',
    '    except Exception:',
    '        out["cpu"] = None',
    '    try:',
    '        mi = {}',
    '        with open("/proc/meminfo") as f:',
    '            for line in f:',
    '                k, v = line.split(":", 1)',
    '                mi[k.strip()] = int(v.strip().split()[0]) * 1024',
    '        out["ram_total"] = mi.get("MemTotal")',
    '        out["ram_used"] = mi.get("MemTotal", 0) - mi.get("MemAvailable", 0)',
    '    except Exception:',
    '        out["ram_total"] = None',
    '        out["ram_used"] = None',
    '    gpus = []',
    '    try:',
    '        import subprocess',
    '        q = subprocess.run(["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5)',
    '        if q.returncode == 0:',
    '            for line in q.stdout.strip().splitlines():',
    '                parts = [x.strip() for x in line.split(",")]',
    '                if len(parts) == 4:',
    '                    gpus.append({"name": parts[0], "util": float(parts[1]), "mem_used": float(parts[2]), "mem_total": float(parts[3])})',
    '    except Exception:',
    '        pass',
    '    out["gpus"] = gpus',
    '    print("STILEMETRICS" + json.dumps(out))',
    '_sl_metrics()'
  ].join('\n');

  function slUuid() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
          const r = Math.random() * 16 | 0;
          return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
  }

  function jupyterBase() {
    // Базовый путь сервера (/lab, /user/<имя>/lab и т.п.) — нужен для WebSocket.
    return location.pathname.replace(/\/(lab|tree|workspaces)(\/.*)?$/, '/') || '/';
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function fmtBytes(b) {
    if (b === null || b === undefined || isNaN(b)) return 'n/a';
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    return Math.round(b / 1048576) + ' MB';
  }

  function updateMetricsDisplay(data) {
    const box = document.getElementById('sl-metrics');
    if (!box) return;
    let html = '';
    if (data) {
      html += '<div>CPU: ' + (data.cpu === null || data.cpu === undefined ? 'n/a' : data.cpu + '%') + '</div>';
      html += '<div>RAM: ' + fmtBytes(data.ram_used) + ' / ' + fmtBytes(data.ram_total) + '</div>';
      if (data.gpus && data.gpus.length) {
        data.gpus.forEach(function (g, i) {
          const label = 'GPU' + (data.gpus.length > 1 ? ' ' + (i + 1) : '') + ': ' + esc(g.name);
          html += '<div>' + label + ' — ' + g.util + '%, ' +
                  fmtBytes(g.mem_used * 1048576) + ' / ' + fmtBytes(g.mem_total * 1048576) + '</div>';
        });
      } else {
        html += '<div>GPU: не обнаружено</div>';
      }
    } else {
      html = '<div>подключение…</div>';
    }
    box.innerHTML = html;
  }

  let monitor = null;         // {session, kernelId, ws, timer, busy, busySince}
  let monitorApiRamOk = null; // null = не проверено, true/false

  function monitorWsUrl() {
    const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    let url = proto + location.host + jupyterBase() + 'api/kernels/' + monitor.kernelId +
      '/channels?session_id=' + encodeURIComponent(monitor.session);
    const urlToken = new URLSearchParams(location.search).get('token');
    if (urlToken) url += '&token=' + encodeURIComponent(urlToken);
    return url;
  }

  // RAM ядра из jupyter-resource-usage, если он установлен в образе.
  function pollKernelRam() {
    fetch('api/metrics/v1', { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (j) {
      monitorApiRamOk = true;
      const el = document.getElementById('sl-ram-api');
      if (el) el.innerHTML = 'RAM ядра: <b>' + fmtBytes(j.rss) + '</b>';
    }).catch(function () {
      if (monitorApiRamOk === null) {
        monitorApiRamOk = false;
        const el = document.getElementById('sl-ram-api');
        if (el) el.textContent = 'RAM ядра: недоступно (нет jupyter-resource-usage)';
      }
    });
  }

  function connectMonitorWs() {
    if (!monitor) return;
    const ws = new WebSocket(monitorWsUrl());
    monitor.ws = ws;
    ws.onmessage = function (evt) {
      if (!monitor) return;
      let msg;
      try { msg = JSON.parse(evt.data); } catch (e) { return; }
      if (msg.channel === 'iopub' && msg.msg_type === 'stream' &&
          String(msg.content.text || '').indexOf(MONITOR_MARKER) >= 0) {
        const raw = String(msg.content.text);
        const idx = raw.indexOf(MONITOR_MARKER) + MONITOR_MARKER.length;
        try {
          updateMetricsDisplay(JSON.parse(raw.slice(idx).trim()));
        } catch (e) { /* обрезанный вывод — пропускаем */ }
        monitor.busy = false;
      } else if (msg.channel === 'iopub' && msg.msg_type === 'status' &&
                 msg.content.execution_state === 'dead') {
        console.warn('Stile Lab: мониторинг-kernel завершился');
      }
    };
    ws.onclose = function () {
      if (monitor) monitor.ws = null;
    };
    ws.onerror = function () { /* восстановление в pollMetrics */ };
  }

  function pollMetrics() {
    if (!monitor) return;
    if (!monitor.ws || monitor.ws.readyState !== 1) {
      monitor.ws = null;
      try { connectMonitorWs(); } catch (e) { console.warn('Stile Lab: WS не открыт', e); }
      return;
    }
    // Watchdog: зависший опрос (нет ответа 10с) разблокируется сам.
    if (monitor.busy && Date.now() - monitor.busySince < 10000) return;
    monitor.busy = true;
    monitor.busySince = Date.now();
    monitor.ws.send(JSON.stringify({
      header: {
        msg_id: slUuid(),
        session: monitor.session,
        username: 'stile-lab',
        date: new Date().toISOString(),
        msg_type: 'execute_request',
        version: '5.3'
      },
      parent_header: {},
      metadata: {},
      content: { code: MONITOR_CODE, silent: false, store_history: false },
      buffers: []
    }));
  }

  async function startMonitor() {
    if (monitor) return;
    updateMetricsDisplay(null);
    const resp = await fetch('api/sessions', {
      method: 'POST',
      credentials: 'same-origin',
      headers: apiHeaders(),
      body: JSON.stringify({
        path: 'StileLab-Monitor-' + Date.now(),
        name: 'Stile Lab Monitor',
        type: 'console',
        kernel: { name: 'python3' }
      })
    });
    if (!resp.ok) {
      throw new Error('не удалось создать kernel: ' + resp.status + ' ' + resp.statusText);
    }
    const data = await resp.json();
    monitor = { session: data.id, kernelId: data.kernel.id, ws: null, timer: null, busy: false, busySince: 0 };
    monitor.timer = setInterval(pollMetrics, 3000);
    connectMonitorWs();
    updateMonitorButton();
  }

  function stopMonitor() {
    if (!monitor) return;
    clearInterval(monitor.timer);
    if (monitor.ws) {
      try { monitor.ws.onclose = null; monitor.ws.close(); } catch (e) { /*ignore*/ }
    }
    // Убираем за собой: сессия+kernel удаляются штатным API.
    fetch('api/sessions/' + encodeURIComponent(monitor.session), {
      method: 'DELETE', credentials: 'same-origin', headers: apiHeaders()
    }).catch(function () {});
    monitor = null;
    const box = document.getElementById('sl-metrics');
    if (box) box.innerHTML = '<div>мониторинг остановлен</div>';
    updateMonitorButton();
  }

  function updateMonitorButton() {
    const btn = document.getElementById('sl-mon');
    if (btn) btn.textContent = monitor ? 'Отключить мониторинг' : 'CPU/RAM/GPU: подключить';
  }

  // ---- Реакция на новые ячейки ----------------------------------------------
  // JupyterLab создаёт редакторы CodeMirror лениво (при открытии/добавлении
  // ячеек), поэтому следим за DOM и донастраиваем появившиеся редакторы.
  // Чтобы не грузить страницу, наблюдаю с троттлингом через requestAnimationFrame.
  let rafPending = false;
  const observer = new MutationObserver(function () {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () {
      rafPending = false;
      applySettings();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // ---- Плавающая панель управления ------------------------------------------
  function el(tag, attrs) {
    const e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    return e;
  }

  const panel = el('div', { id: 'stile-lab-html-panel' });
  // Стили задаю инлайново: панель должна выглядеть одинаково в любой теме
  // и не зависеть от CSS-переменных JupyterLab.
  panel.style.cssText = [
    'position:fixed', 'right:14px', 'bottom:14px', 'z-index:99999',
    'background:#1f1f1f', 'color:#eee', 'border:1px solid #444', 'border-radius:8px',
    'padding:10px 12px', 'font:13px/1.4 system-ui,sans-serif',
    'box-shadow:0 4px 16px rgba(0,0,0,.4)', 'min-width:235px'
  ].join(';');
  panel.innerHTML = [
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">',
    '  <span style="font-weight:600;">Stile Lab (HTML mode)</span>',
    '  <button id="sl-min" title="Свернуть" style="background:none;border:none;color:#eee;cursor:pointer;">—</button>',
    '</div>',
    '<div id="sl-body">',
    '  <label style="display:block;margin:4px 0;">Шрифт UI: <b id="sl-ui-v">' + S.uiFontSize + '</b>px',
    '    <input id="sl-ui" type="range" min="10" max="24" value="' + S.uiFontSize + '" style="width:100%;"></label>',
    '  <label style="display:block;margin:4px 0;">Шрифт кода',
    '    <input id="sl-cf" type="text" value="' + S.codeFont.replace(/"/g, '&quot;') + '" style="width:100%;"></label>',
    '  <label style="display:block;margin:4px 0;">Размер кода',
    '    <input id="sl-cs" type="number" min="9" max="30" value="' + S.codeFontSize + '" style="width:100%;"></label>',
    '  <label style="display:block;margin:4px 0;"><input id="sl-ln" type="checkbox" ' + (S.lineNumbers ? 'checked' : '') + '> Номера строк</label>',
    '  <label style="display:block;margin:4px 0;"><input id="sl-dark" type="checkbox" ' + (S.dark ? 'checked' : '') + '> Тёмная тема (штатная)</label>',
    '  <label style="display:block;margin:4px 0;"><input id="sl-rec" type="checkbox" ' + (S.recursiveDelete !== false ? 'checked' : '') + '> Рекурсивное удаление папок</label>',
    '  <div style="display:flex;gap:6px;margin-top:8px;">',
    '    <button id="sl-apply" style="flex:1;padding:3px 0;cursor:pointer;">Применить</button>',
    '    <button id="sl-save" style="flex:1;padding:3px 0;cursor:pointer;">Сохранить пресет</button>',
    '  </div>',
    '  <div id="sl-presets" style="margin-top:8px;font-size:12px;"></div>',
    '  <div style="margin-top:8px;border-top:1px solid #555;padding-top:6px;">',
    '    <div style="font-weight:600;">Мониторинг</div>',
    '    <div id="sl-ram-api" style="font-size:12px;">RAM ядра: проверяю…</div>',
    '    <div id="sl-metrics" style="font-size:12px;white-space:pre-line;">—</div>',
    '    <button id="sl-mon" style="width:100%;margin-top:4px;padding:3px 0;cursor:pointer;">CPU/RAM/GPU: подключить</button>',
    '  </div>',
    '  <div style="margin-top:6px;font-size:11px;opacity:.7;">Настройки хранятся в localStorage браузера.</div>',
    '</div>'
  ].join('');
  document.body.appendChild(panel);

  // Читает значения контролов панели в объект настроек S.
  function readPanel() {
    S.uiFontSize = parseInt(document.getElementById('sl-ui').value, 10);
    S.codeFont = document.getElementById('sl-cf').value.trim() || 'monospace';
    S.codeFontSize = parseInt(document.getElementById('sl-cs').value, 10) || 13;
    S.lineNumbers = document.getElementById('sl-ln').checked;
    S.dark = document.getElementById('sl-dark').checked;
    S.recursiveDelete = document.getElementById('sl-rec').checked;
  }

  // Обновляет контролы панели из S (после применения пресета или загрузки).
  function syncPanel() {
    document.getElementById('sl-ui').value = S.uiFontSize;
    document.getElementById('sl-ui-v').textContent = S.uiFontSize;
    document.getElementById('sl-cf').value = S.codeFont;
    document.getElementById('sl-cs').value = S.codeFontSize;
    document.getElementById('sl-ln').checked = S.lineNumbers;
    document.getElementById('sl-dark').checked = S.dark;
    document.getElementById('sl-rec').checked = S.recursiveDelete !== false;
  }

  function renderPresets() {
    const box = document.getElementById('sl-presets');
    box.textContent = '';
    if (!S.presets || S.presets.length === 0) {
      box.textContent = 'Пресетов нет';
      return;
    }
    S.presets.forEach(function (p) {
      const row = el('div');
      row.style.cssText = 'display:flex;align-items:center;gap:4px;margin:2px 0;';
      const name = el('span', { text: p.name });
      name.style.flex = '1';
      name.style.overflow = 'hidden';
      name.style.textOverflow = 'ellipsis';
      const applyBtn = el('button', { text: '▸', title: 'Применить «' + p.name + '»' });
      applyBtn.style.cursor = 'pointer';
      applyBtn.onclick = function () {
        Object.assign(S, JSON.parse(JSON.stringify(p.settings)));
        saveSettings(S);
        syncPanel();
        applySettings();
      };
      const delBtn = el('button', { text: '×', title: 'Удалить «' + p.name + '»' });
      delBtn.style.cursor = 'pointer';
      delBtn.onclick = function () {
        S.presets = S.presets.filter(function (x) { return x.name !== p.name; });
        saveSettings(S);
        renderPresets();
      };
      row.appendChild(name);
      row.appendChild(applyBtn);
      row.appendChild(delBtn);
      box.appendChild(row);
    });
  }

  // Сворачивание панели в маленький кружок, чтобы не мешала работе.
  document.getElementById('sl-min').onclick = function () {
    const body = document.getElementById('sl-body');
    const collapsed = body.style.display === 'none';
    body.style.display = collapsed ? '' : 'none';
    this.textContent = collapsed ? '—' : '+';
  };

  // Кнопка «Применить»: сохранить + применить немедленно.
  document.getElementById('sl-apply').onclick = function () {
    readPanel();
    saveSettings(S);
    applySettings();
  };

  // Кнопка «Сохранить пресет»: снимок текущих настроек под именем.
  document.getElementById('sl-save').onclick = function () {
    readPanel();
    const name = prompt('Имя пресета:');
    if (!name) return;
    S.presets = (S.presets || []).filter(function (p) { return p.name !== name; });
    S.presets.push({
      name: name,
      settings: {
        uiFontSize: S.uiFontSize, codeFont: S.codeFont,
        codeFontSize: S.codeFontSize, lineNumbers: S.lineNumbers,
        dark: S.dark, recursiveDelete: S.recursiveDelete
      }
    });
    saveSettings(S);
    renderPresets();
  };

  // Живое применение ползунка шрифта UI ещё до нажатия «Применить».
  document.getElementById('sl-ui').oninput = function () {
    document.getElementById('sl-ui-v').textContent = this.value;
    S.uiFontSize = parseInt(this.value, 10);
    applySettings();
  };

  // Мониторинг CPU/RAM/GPU: подключение/отключение по кнопке.
  document.getElementById('sl-mon').onclick = function () {
    if (monitor) {
      try { stopMonitor(); } catch (e) { console.warn('Stile Lab:', e); }
    } else {
      startMonitor().catch(function (e) {
        const box = document.getElementById('sl-metrics');
        if (box) box.textContent = 'Ошибка: ' + e.message;
        console.warn('Stile Lab: мониторинг не запустился', e);
      });
    }
  };

  // RAM ядра опрашиваем сразу и далее раз в 5 секунд.
  pollKernelRam();
  setInterval(pollKernelRam, 5000);

  // При уходе со страницы — убрать за собой сессию мониторинга.
  window.addEventListener('beforeunload', function () {
    if (monitor) {
      try { stopMonitor(); } catch (e) { /*ignore*/ }
    }
  });

  renderPresets();
  applySettings();
})();
