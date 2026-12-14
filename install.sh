#!/usr/bin/env bash
# Stile Lab — установка расширения "под ключ".
# Шаги: Python-окружение с JupyterLab -> npm-зависимости -> сборка -> установка.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"

VENV="$PROJECT_DIR/.venv"

# 1. Python-окружение и JupyterLab (если ещё нет системного jupyter).
if ! command -v jupyter >/dev/null 2>&1; then
  if [ ! -x "$VENV/bin/jupyter" ]; then
    echo "[1/4] Создаю Python-окружение и ставлю JupyterLab..."
    python3 -m venv --without-pip "$VENV"
    curl -fsSL https://bootstrap.pypa.io/get-pip.py -o /tmp/get-pip.py
    "$VENV/bin/python" /tmp/get-pip.py --quiet
    "$VENV/bin/pip" install --quiet jupyterlab
  fi
  export PATH="$VENV/bin:$PATH"
fi

# 2. npm-зависимости.
echo "[2/4] Ставлю npm-зависимости..."
npm install

# 3. Сборка: компиляция TypeScript + сборка Federated-расширения.
echo "[3/4] Собираю расширение..."
npm run build:lib
jupyter labextension build .

# 4. Установка собранного расширения в JupyterLab.
# Prebuilt-расширения ставятся как файлы в share/jupyter/labextensions —
# тот же результат, что у pip install пакета расширения.
echo "[4/4] Устанавливаю расширение в JupyterLab..."
LABEXT_DIR="$(jupyter lab path 2>/dev/null | sed -n 's/^ *Application and configuration data path: //p')"
if [ -z "$LABEXT_DIR" ]; then
  LABEXT_DIR="$(dirname "$(command -v jupyter)")/../share/jupyter/labextensions"
fi
mkdir -p "$LABEXT_DIR/stile-lab"
cp -r stile_lab/labextension/. "$LABEXT_DIR/stile-lab/"

echo
echo "Готово! Проверка:"
jupyter labextension list
echo
echo "Запуск: jupyter lab --no-browser  (или $VENV/bin/jupyter lab)"
