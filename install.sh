#!/usr/bin/env bash
# Stile Lab — установка расширения в уже установленный JupyterLab (3.x).
#
# Одна команда:
#   ./install.sh <TOKEN>
# где TOKEN — токен корпоративного npm-репозитория (test.url.ss.ru).
# Токен можно передать и через переменную окружения STILE_TOKEN.
# Если токен не задан, npm использует текущую конфигурацию (.npmrc).
#
# Сам JupyterLab не устанавливается (он уже есть), pip не используется:
# prebuilt-расширение ставится файлами в <sys.prefix>/share/jupyter/labextensions.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"

# Адрес корпоративного npm-репозитория.
# По умолчанию — тестовый test.url.ss.ru. Поменять можно двумя способами:
#   1) здесь, в этих двух строках;
#   2) переменными окружения при запуске, например:
#      STILE_NPM_HOST=real.url.ru STILE_NPM_REGISTRY=https://real.url.ru/repo/npm/ ./install.sh <TOKEN>
# STILE_NPM_HOST подставляется в шаблон https://<хост>/repo/npm/,
# STILE_NPM_REGISTRY задаёт адрес репозитория целиком (если путь отличается).
REG_HOST="${STILE_NPM_HOST:-test.url.ss.ru}"
REGISTRY="${STILE_NPM_REGISTRY:-https://${REG_HOST}/repo/npm/}"

command -v jupyter >/dev/null 2>&1 || {
  echo "ОШИБКА: jupyter не найден в PATH. Активируйте окружение с JupyterLab." >&2
  exit 1
}

# 1. Конфигурация npm для корпоративного репозитория.
TOKEN="${1:-${STILE_TOKEN:-}}"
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

# 2. npm-зависимости.
echo "[2/4] Установка npm-зависимостей..."
npm install

# 3. Сборка: компиляция TypeScript + сборка Federated-расширения.
#    jupyter-builder берётся из node_modules, чтобы не зависеть от PATH.
echo "[3/4] Сборка расширения..."
npm run build:lib
PATH="$PWD/node_modules/.bin:$PATH" jupyter labextension build .

# 4. Установка в уже установленный JupyterLab.
echo "[4/4] Установка в JupyterLab..."
JUPYTER_BIN="$(command -v jupyter)"
PREFIX="$(dirname "$(dirname "$JUPYTER_BIN")")"
LABEXT_DIR="$PREFIX/share/jupyter/labextensions"
if ! (mkdir -p "$LABEXT_DIR/stile-lab" && cp -r stile_lab/labextension/. "$LABEXT_DIR/stile-lab/") 2>/dev/null; then
  echo "Недостаточно прав на $LABEXT_DIR — повторяю через sudo..."
  sudo mkdir -p "$LABEXT_DIR/stile-lab"
  sudo cp -r stile_lab/labextension/. "$LABEXT_DIR/stile-lab/"
fi

echo
jupyter labextension list
echo
echo "Готово! Перезапустите JupyterLab и откройте левую панель Stile Lab."

