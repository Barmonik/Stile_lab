#!/usr/bin/env bash
# Самолечение Windows-окончаний (CRLF): если файл перенесён/сохранён в Windows,
# приводим себя к Unix (LF) и перезапускаемся уже чистыми. Важно запускать
# через "bash hot-install.sh" (при "./hot-install.sh" с CRLF сломается shebang).
# Последний токен строки — комментарий, поэтому сам он от \r не страдает.
grep -q $'\r' "$0" 2>/dev/null && sed -i $'s/\r$//' "$0" >/dev/null 2>&1 && exec bash "$0" "$@" # self-heal CRLF
# Stile Lab — «горячая» установка в ЗАПУЩЕННЫЙ JupyterLab БЕЗ рестарта сервера.
#
# Копирует только собранные ассеты (stile_lab/labextension) в
# <sys.prefix>/share/jupyter/labextensions/stile-lab. Без npm и сборки —
# работает офлайн и занимает секунды.
#
# JupyterLab 3.6.x перечитывает список federated-расширений при каждой
# отдаче страницы, поэтому после копирования достаточно обновить страницу
# браузера (F5) — перезапуск сервера НЕ нужен.
#
# Запуск:
#   bash hot-install.sh
set -eo pipefail

if [ -z "${BASH_VERSION:-}" ]; then
  exec bash "$0" "$@"
fi

trap 'echo "ОШИБКА: hot-install.sh завершился аварийно на строке $LINENO — пришлите вывод выше целиком." >&2' ERR

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
cd "$PROJECT_DIR"

fail() { echo "ОШИБКА: $*" >&2; exit 1; }

command -v jupyter >/dev/null 2>&1 || fail "не найден 'jupyter' — активируйте окружение с JupyterLab"
[ -f "stile_lab/labextension/package.json" ] || fail "нет собранных ассетов stile_lab/labextension — сначала выполните сборку на машине с Node.js (bash install.sh <TOKEN>)"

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
[ "$COPY_OK" = "1" ] || fail "не удалось скопировать ассеты в $LABEXT_DIR — выполните вручную: sudo cp -r stile_lab/labextension/. $LABEXT_DIR/stile-lab/"

echo "Ассеты скопированы в: $LABEXT_DIR/stile-lab"
jupyter labextension list || true
echo
echo "Готово! Сервер перезапускать НЕ нужно:"
echo "  просто обновите страницу JupyterLab в браузере (F5 / Ctrl+R) —"
echo "  панель Stile Lab появится в левой панели."
