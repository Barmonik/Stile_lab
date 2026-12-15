#!/usr/bin/env bash
# Самолечение Windows-окончаний (CRLF): если файл перенесён/сохранён в Windows,
# приводим себя к Unix (LF) и перезапускаемся уже чистыми. Важно запускать
# через "bash install.sh" (при "./install.sh" с CRLF сломается shebang).
# Последний токен строки — комментарий, поэтому сам он от \r не страдает.
grep -q $'\r' "$0" 2>/dev/null && sed -i $'s/\r$//' "$0" >/dev/null 2>&1 && exec bash "$0" "$@" # self-heal CRLF
# Stile Lab — установка расширения в уже установленный JupyterLab (3.x).
#
# Запуск (одна команда):
#   bash install.sh <TOKEN>
#   ./install.sh <TOKEN>
# где TOKEN — токен корпоративного npm-репозитория. Токен можно передать и
# через переменную окружения STILE_TOKEN; без токена используется текущая
# конфигурация npm (.npmrc).
#
# Сам JupyterLab не устанавливается (он уже есть), pip не используется:
# prebuilt-расширение ставится файлами в <sys.prefix>/share/jupyter/labextensions.
set -eo pipefail

# Работаем под bash, даже если запустили как "sh install.sh".
if [ -z "${BASH_VERSION:-}" ]; then
  exec bash "$0" "$@"
fi

# Диагностика: при аварийном завершении показываем строку скрипта.
trap 'echo "ОШИБКА: install.sh завершился аварийно на строке $LINENO — пришлите вывод выше целиком." >&2' ERR

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
cd "$PROJECT_DIR"

# --- Адрес корпоративного npm-репозитория (см. README) -----------------------
# По умолчанию — тестовый test.url.ss.ru. Поменять можно двумя способами:
#   1) здесь, в этих двух строках;
#   2) переменными окружения при запуске, например:
#      STILE_NPM_HOST=real.url.ru bash install.sh <TOKEN>
# STILE_NPM_HOST подставляется в шаблон https://<хост>/repo/npm/,
# STILE_NPM_REGISTRY задаёт адрес репозитория целиком (если путь отличается).
REG_HOST="${STILE_NPM_HOST:-test.url.ss.ru}"
REGISTRY="${STILE_NPM_REGISTRY:-https://${REG_HOST}/repo/npm/}"
TOKEN="${1:-${STILE_TOKEN:-}}"

fail() { echo "ОШИБКА: $*" >&2; exit 1; }

# --- Preflight ---------------------------------------------------------------
# node/npm/base64 нужны только для сборки; если собранные ассеты уже есть,
# достаточно jupyter (+ base64 при передаче токена).
command -v jupyter >/dev/null 2>&1 || fail "не найден 'jupyter' — активируйте окружение с JupyterLab 3.6.x"
echo "[0/4] Preflight: jupyter найден."

# Готовые ассеты? Тогда npm и сборку пропускаем — установка мгновенная.
if [ -f "stile_lab/labextension/package.json" ] && [ "${STILE_FORCE_BUILD:-0}" != "1" ]; then
  echo "[1-3/4] Пропускаю npm и сборку: найдены готовые ассеты stile_lab/labextension."
  echo "        (STILE_FORCE_BUILD=1 принудительно пересобирает из исходников)"
else
  if [ -n "$TOKEN" ] || [ "${STILE_FORCE_BUILD:-0}" = "1" ]; then
    for tool in node npm base64; do
      command -v "$tool" >/dev/null 2>&1 || fail "не найдена утилита '$tool' — проверьте PATH"
    done
  else
    for tool in node npm; do
      command -v "$tool" >/dev/null 2>&1 || fail "не найдена утилита '$tool' — проверьте PATH"
    done
  fi
  echo "Preflight: node $(node --version), npm $(npm --version)."

  # --- 1. Конфигурация npm для корпоративного репозитория --------------------
  if [ -n "$TOKEN" ]; then
    BASE64_TOKEN="$(printf 'token:%s' "$TOKEN" | base64 | tr -d '\n')"
    cat > .npmrc <<EOF
//${REG_HOST}/repo/npm/:_authToken=${BASE64_TOKEN}
registry=${REGISTRY}
audit=false
EOF
    echo "[1/4] Создан .npmrc для ${REGISTRY} (токен в base64)."
  else
    echo "[1/4] TOKEN не задан — использую существующую конфигурацию npm."
  fi

  # --- 2. npm-зависимости ------------------------------------------------------
  echo "[2/4] Установка npm-зависимостей..."
  npm install

  # --- 3. Сборка: TypeScript + federated bundle --------------------------------
  echo "[3/4] Сборка расширения..."
  npm run build:lib

  BUILDER="$PROJECT_DIR/node_modules/@jupyterlab/builder/lib/build-labextension.js"
  [ -f "$BUILDER" ] || fail "не найден сборщик @jupyterlab/builder — проверьте вывод npm install"

  if jupyter labextension build .; then
    echo "Сборка выполнена через 'jupyter labextension build'."
  else
    # Запасной путь: прямой вызов node-сборщика, как это делает сам JupyterLab
    # 3.6.x: node <builder.js> --core-path <jupyterlab/staging> <ext_path>.
    # Core path ищем через python того окружения, где живёт jupyter (shebang).
    echo "'jupyter labextension build' не сработал — пробую прямой вызов сборщика..." >&2
    JUPYTER_BIN="$(command -v jupyter)"
    JUPYTER_PY="$(head -n1 "$JUPYTER_BIN" | sed 's/^#!//; s/[[:space:]]*$//')"
    CORE_PATH=""
    for PY in "$JUPYTER_PY" python3 python; do
      command -v "$PY" >/dev/null 2>&1 || continue
      CORE_PATH="$("$PY" -c 'import jupyterlab, os; print(os.path.join(os.path.dirname(jupyterlab.__file__), "staging"))' 2>/dev/null || true)"
      if [ -n "$CORE_PATH" ] && [ -f "$CORE_PATH/package.json" ]; then
        echo "Найден staging JupyterLab: $CORE_PATH (через $PY)"
        break
      fi
      CORE_PATH=""
    done
    [ -n "$CORE_PATH" ] || fail "не найден staging-каталог jupyterlab — проверьте установку JupyterLab 3.6.x"
    node "$BUILDER" --core-path "$CORE_PATH" "$PROJECT_DIR"
  fi

  [ -f "stile_lab/labextension/package.json" ] || fail "сборка не создала stile_lab/labextension — проверьте вывод выше"
fi

# --- 4. Установка в уже установленный JupyterLab -----------------------------
echo "[4/4] Установка в JupyterLab..."
JUPYTER_BIN="$(command -v jupyter)"
PREFIX="$(dirname "$(dirname "$JUPYTER_BIN")")"
LABEXT_DIR="$PREFIX/share/jupyter/labextensions"
COPY_OK=0
if rm -rf "$LABEXT_DIR/stile-lab" 2>/dev/null && mkdir -p "$LABEXT_DIR/stile-lab" 2>/dev/null && cp -r stile_lab/labextension/. "$LABEXT_DIR/stile-lab/" 2>/dev/null; then
  COPY_OK=1
elif command -v sudo >/dev/null 2>&1; then
  echo "Недостаточно прав на $LABEXT_DIR — повторяю через sudo (может потребоваться пароль)..."
  sudo rm -rf "$LABEXT_DIR/stile-lab"
  sudo mkdir -p "$LABEXT_DIR/stile-lab"
  sudo cp -r stile_lab/labextension/. "$LABEXT_DIR/stile-lab/"
  COPY_OK=1
fi
[ "$COPY_OK" = "1" ] || fail "не удалось скопировать расширение в $LABEXT_DIR — выполните вручную: sudo cp -r stile_lab/labextension/. $LABEXT_DIR/stile-lab/"

echo
jupyter labextension list || true
echo
echo "Готово! Перезапуск сервера НЕ требуется:"
echo "  если JupyterLab уже запущен — просто обновите страницу в браузере (F5 / Ctrl+R);"
echo "  при следующем старте сервера расширение подхватится автоматически."

