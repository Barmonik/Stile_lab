# Stile Lab

Расширение **JupyterLab 3.6** для настройки **визуала и функций интерфейса** прямо из работающего приложения: панель «Stile Lab» в левой боковой панели, команды в Command Palette и система пресетов.

Все изменения пишутся штатным механизмом `ISettingRegistry` — то есть попадают в `~/.jupyter/lab/settings/overrides.json` и корректно учитываются JupyterLab (включая экран Settings).

## Возможности

**Оформление**
- тема (любая установленная — поле с подсказками);
- тёмные скроллбары;
- размер шрифта интерфейса (CSS-переменная `--jp-ui-font-size1`, сохраняется в собственных настройках расширения и восстанавливается при старте).

**Редактор кода** (плагин `@jupyterlab/codemirror-extension`)
- шрифт и размер шрифта кода;
- номера строк, подсветка активной строки;
- авто-закрытие скобок, подсветка парных скобок;
- code folding, размер табуляции.

**Документы** (плагин `@jupyterlab/docmanager-extension`)
- автосохранение вкл/выкл и интервал в секундах.

**Пресеты**
- «Сохранить» — снимок текущих настроек всех управляемых плагинов сохраняется под именем;
- «Применить» — одним кликом переключает весь набор (например, профили «работа»/«презентация»);
- «Сбросить всё» — возврат к значениям по умолчанию.

**Команды** (Command Palette, категория «Stile Lab»)
- `stile-lab:open-panel` — открыть панель;
- `stile-lab:toggle-theme` — быстрое переключение светлой/тёмной темы.

## Установка — одна команда

JupyterLab уже должен быть установлен (проверено на 3.6.8) и доступен в PATH. pip **не используется вообще** — расширение ставится файлами:

```bash
./install.sh <TOKEN>
```

где `<TOKEN>` — токен корпоративного репозитория `test.url.ss.ru`. Скрипт сам:

1. создаст `.npmrc`:
   ```
   //test.url.ss.ru/repo/npm/:_authToken=<base64(token:TOKEN)>
   registry=https://test.url.ss.ru/repo/npm/
   audit=false
   ```
2. установит npm-зависимости;
3. соберёт расширение (TypeScript + federated bundle);
4. скопирует его в `<sys.prefix>/share/jupyter/labextensions/stile-lab` (при системной установке без прав автоматически повторит через `sudo`) и покажет `jupyter labextension list`.

Токен можно передать и через переменную окружения `STILE_TOKEN`. Если токен не указан, скрипт использует уже существующую конфигурацию npm. Файл `.npmrc` с токеном добавлен в `.gitignore`.

**Свой адрес репозитория** (`test.url.ss.ru` — тестовый): поменяйте две переменные в начале `install.sh` или задайте их при запуске:

```bash
# хост подставляется в шаблон https://<хост>/repo/npm/
STILE_NPM_HOST=real.url.ru ./install.sh <TOKEN>

# или адрес репозитория целиком, если путь отличается от /repo/npm/
STILE_NPM_REGISTRY=https://real.url.ru/repo/npm/ ./install.sh <TOKEN>
```

После установки перезапустите JupyterLab и откройте левую панель **Stile Lab** или команду «Открыть панель Stile Lab» (`Ctrl+Shift+C`).

## Про pip

Установка библиотек через pip с параметрами корпоративного репозитория (если понадобится для других задач) выглядит так — `TOKEN` подставляется пользователем:

```bash
pip install --trusted-host test.url.ss.ru \
  --index-url "https://token:${TOKEN}@test.url.ss.ru/repo/pypi/simple" <пакет>
```

Расширению Stile Lab Python-пакеты не требуются.

## Ручная установка (шаги из install.sh вручную)

```bash
./install.sh <TOKEN>          # рекомендуемый путь — одна команда

# или вручную:
npm install
npm run build:lib
PATH="$PWD/node_modules/.bin:$PATH" jupyter labextension build .
EXT_DIR="$(dirname "$(dirname "$(command -v jupyter)")")/share/jupyter/labextensions"
mkdir -p "$EXT_DIR/stile-lab"
cp -r stile_lab/labextension/. "$EXT_DIR/stile-lab/"
```

## Требования

- JupyterLab 3.6.x, установленный в системе (проверено на 3.6.8);
- Node.js ≥ 14 и npm (проверено на Node v24 / npm 11);
- доступ к корпоративному npm-репозиторию `test.url.ss.ru` (для сборки);
- без интернета и репозитория: достаточно передать готовую папку `stile_lab/labextension` и скопировать её содержимое в `share/jupyter/labextensions/stile-lab`.

## Структура проекта

```
├── package.json          # манифест расширения (jupyterlab.extension = true, API 3.6)
├── tsconfig.json
├── schema/settings.json  # схема собственных настроек (uiFontSize, presets)
├── src/index.ts          # код плагина
├── style/index.css       # стили панели (на палитре --jp-*, дружит с тёмной темой)
├── install.sh            # установка одной командой: ./install.sh <TOKEN>
└── stile_lab/labextension/  # собранные статические ассеты (после сборки)
```

## Ограничения

- Список тем в подсказках фиксированный (`KNOWN_THEMES` в `src/index.ts`); любую другую установленную тему можно ввести вручную.
- Размер шрифта интерфейса применяется через inline CSS-переменные — значение хранится в собственных настройках расширения и восстанавливается при старте.
- Локальная проверка здесь выполнялась только до стадии сборки (webpack/manifest против пакетов 3.6); установка в ваш JupyterLab 3.6.8 выполняется скриптом на целевой машине.

