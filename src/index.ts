// ----------------------------------------------------------------------------
// Stile Lab — расширение JupyterLab для настройки визуала и функций
// интерфейса. Все изменения пишутся штатно через ISettingRegistry и
// сохраняются в overrides.json JupyterLab.
// ----------------------------------------------------------------------------

import {
  ILabShell,
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';

import { ICommandPalette } from '@jupyterlab/apputils';

import { ISettingRegistry } from '@jupyterlab/settingregistry';

import { Widget } from '@lumino/widgets';

// Идентификаторы плагинов JupyterLab, настройками которых управляет Stile Lab.
const PLUGIN_ID = 'stile-lab:settings';
const THEMES_PLUGIN = '@jupyterlab/apputils-extension:themes';
const CODEMIRROR_PLUGIN = '@jupyterlab/codemirror-extension:plugin';
const DOCMANAGER_PLUGIN = '@jupyterlab/docmanager-extension:plugin';

export const CommandIDs = {
  openPanel: 'stile-lab:open-panel',
  toggleTheme: 'stile-lab:toggle-theme'
};

const KNOWN_THEMES = [
  'JupyterLab Light',
  'JupyterLab Dark',
  'JupyterLab Dark High Contrast'
];

/**
 * Ключи, которые попадают в пресет для каждого управляемого плагина.
 */
const SNAPSHOT_KEYS: { [pluginId: string]: string[] } = {
  [THEMES_PLUGIN]: ['theme', 'theme-scrollbars'],
  [CODEMIRROR_PLUGIN]: [
    'fontFamily',
    'fontSize',
    'lineNumbers',
    'highlightActiveLine',
    'autoClosingBrackets',
    'matchBrackets',
    'codeFolding',
    'tabSize'
  ],
  [DOCMANAGER_PLUGIN]: ['autosave', 'autosaveInterval']
};

interface IPreset {
  name: string;
  settings: { [pluginId: string]: { [key: string]: any } };
}

interface ISettingsHandles {
  stile: ISettingRegistry.ISettings;
  themes: ISettingRegistry.ISettings;
  codeMirror: ISettingRegistry.ISettings;
  docManager: ISettingRegistry.ISettings;
}

/**
 * Выбирает дескриптор настроек по идентификатору плагина.
 */
function settingsFor(
  handles: ISettingsHandles,
  pluginId: string
): ISettingRegistry.ISettings {
  switch (pluginId) {
    case THEMES_PLUGIN:
      return handles.themes;
    case CODEMIRROR_PLUGIN:
      return handles.codeMirror;
    case DOCMANAGER_PLUGIN:
      return handles.docManager;
    default:
      return handles.stile;
  }
}

/**
 * Применяет размер шрифта интерфейса через CSS-переменные темы JupyterLab.
 * Переменные не персистентны в SettingRegistry, поэтому значение хранится
 * в собственных настройках расширения и восстанавливается при старте.
 */
function applyUiFontSize(px: number): void {
  const root = document.documentElement;
  const base = Math.max(10, Math.min(24, Math.round(px)));
  root.style.setProperty('--jp-ui-font-size0', `${base - 1}px`);
  root.style.setProperty('--jp-ui-font-size1', `${base}px`);
  root.style.setProperty('--jp-ui-font-size2', `${base + 1}px`);
  root.style.setProperty('--jp-ui-font-size3', `${base + 3}px`);
}

/**
 * Снимок текущих настроек всех управляемых плагинов — основа пресета.
 */
function snapshot(handles: ISettingsHandles): IPreset['settings'] {
  const result: IPreset['settings'] = {};
  for (const [pluginId, keys] of Object.entries(SNAPSHOT_KEYS)) {
    const settings = settingsFor(handles, pluginId);
    const values: { [key: string]: any } = {};
    for (const key of keys) {
      const value = settings.composite[key];
      if (value !== undefined) {
        values[key] = value;
      }
    }
    if (Object.keys(values).length > 0) {
      result[pluginId] = values;
    }
  }
  const uiFontSize = handles.stile.composite['uiFontSize'];
  if (typeof uiFontSize === 'number') {
    result[PLUGIN_ID] = { uiFontSize };
  }
  return result;
}

/**
 * Панель настройки интерфейса. Каждое изменение немедленно записывается
 * через SettingRegistry — то есть штатно сохраняется в overrides.json.
 */
class StilePanel extends Widget {
  constructor(handles: ISettingsHandles) {
    super();
    this.id = 'jp-stile-lab';
    this.title.caption = 'Stile Lab — настройка интерфейса';
    this.title.label = 'Stile Lab';
    this.addClass('jp-StileLabPanel');
    this._handles = handles;
    this._controls = {};
    this.buildUI();
    this.refresh();
  }

  /**
   * Переключает светлую/тёмную тему; вызывается командой toggleTheme.
   */
  async toggleTheme(): Promise<void> {
    const current = String(this._handles.themes.composite['theme'] ?? '');
    const next = current.toLowerCase().includes('dark')
      ? 'JupyterLab Light'
      : 'JupyterLab Dark';
    try {
      await this._handles.themes.set('theme', next);
      this.refresh();
    } catch (err) {
      console.error(`Stile Lab: переключение темы на «${next}» не удалось`, err);
    }
  }

  /**
   * Перечитывает текущие значения из composites и синхронизирует контролы.
   */
  refresh(): void {
    const { themes, codeMirror, docManager, stile } = this._handles;
    this._setControl('theme', String(themes.composite['theme'] ?? ''));
    this._setControl('theme-scrollbars', themes.composite['theme-scrollbars']);
    this._setControl('fontFamily', String(codeMirror.composite['fontFamily'] ?? ''));
    this._setControl('fontSize', codeMirror.composite['fontSize']);
    this._setControl('lineNumbers', codeMirror.composite['lineNumbers']);
    this._setControl('highlightActiveLine', codeMirror.composite['highlightActiveLine']);
    this._setControl('autoClosingBrackets', codeMirror.composite['autoClosingBrackets']);
    this._setControl('matchBrackets', codeMirror.composite['matchBrackets']);
    this._setControl('codeFolding', codeMirror.composite['codeFolding']);
    this._setControl('tabSize', codeMirror.composite['tabSize']);
    this._setControl('autosave', docManager.composite['autosave']);
    this._setControl('autosaveInterval', docManager.composite['autosaveInterval']);
    this._setControl('uiFontSize', stile.composite['uiFontSize']);
    this.renderPresets();
  }

  private getPresets(): IPreset[] {
    const raw = this._handles.stile.composite['presets'];
    return Array.isArray(raw) ? (raw as IPreset[]) : [];
  }

  private renderPresets(): void {
    if (!this._presetsBody) {
      return;
    }
    this._presetsBody.textContent = '';
    const presets = this.getPresets();
    if (presets.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'jp-StileLab-empty';
      empty.textContent = 'Пресетов пока нет — сохраните текущий набор настроек.';
      this._presetsBody.appendChild(empty);
      return;
    }
    for (const preset of presets) {
      const row = document.createElement('div');
      row.className = 'jp-StileLab-preset-row';

      const name = document.createElement('span');
      name.className = 'jp-StileLab-preset-name';
      name.textContent = preset.name;

      const apply = document.createElement('button');
      apply.className = 'jp-StileLab-button jp-mod-styled jp-mod-accept';
      apply.textContent = 'Применить';
      apply.onclick = () => void this.applyPreset(preset);

      const remove = document.createElement('button');
      remove.className = 'jp-StileLab-button jp-mod-styled jp-mod-reject';
      remove.textContent = 'Удалить';
      remove.onclick = () => void this.removePreset(preset.name);

      row.appendChild(name);
      row.appendChild(apply);
      row.appendChild(remove);
      this._presetsBody.appendChild(row);
    }
  }

  private async savePreset(): Promise<void> {
    const input = this._controls['preset-name'] as HTMLInputElement | undefined;
    const name = (input?.value ?? '').trim();
    if (!name) {
      console.warn('Stile Lab: имя пресета пусто — сохранение отменено.');
      return;
    }
    const presets = this.getPresets().filter(p => p.name !== name);
    presets.push({ name, settings: snapshot(this._handles) });
    try {
      // IPreset структурно совместим с JSON, но lacks index signature —
      // приводим к JSON-значению, которое ожидает SettingRegistry.
      await this._handles.stile.set('presets', presets as unknown as any);
      if (input) {
        input.value = '';
      }
      this.renderPresets();
    } catch (err) {
      console.error(`Stile Lab: не удалось сохранить пресет «${name}»`, err);
    }
  }

  private async applyPreset(preset: IPreset): Promise<void> {
    for (const [pluginId, values] of Object.entries(preset.settings)) {
      const settings = settingsFor(this._handles, pluginId);
      for (const [key, value] of Object.entries(values)) {
        try {
          await settings.set(key, value);
        } catch (err) {
          console.warn(`Stile Lab: ${pluginId}.${key} не применён`, err);
        }
      }
    }
    const uiFontSize = preset.settings[PLUGIN_ID]?.['uiFontSize'];
    if (typeof uiFontSize === 'number') {
      applyUiFontSize(uiFontSize);
    }
    this.refresh();
  }

  private async removePreset(name: string): Promise<void> {
    const presets = this.getPresets().filter(p => p.name !== name);
    try {
      await this._handles.stile.set('presets', presets as unknown as any);
      this.renderPresets();
    } catch (err) {
      console.error(`Stile Lab: не удалось удалить пресет «${name}»`, err);
    }
  }

  private async resetAll(): Promise<void> {
    const defaults: Array<[ISettingRegistry.ISettings, { [key: string]: any }]> = [
      [
        this._handles.themes,
        { theme: 'JupyterLab Light', 'theme-scrollbars': false }
      ],
      [
        this._handles.codeMirror,
        {
          fontFamily: null,
          fontSize: null,
          lineNumbers: true,
          highlightActiveLine: true,
          autoClosingBrackets: true,
          matchBrackets: false,
          codeFolding: false,
          tabSize: 4
        }
      ],
      [this._handles.docManager, { autosave: true, autosaveInterval: 120 }]
    ];
    for (const [settings, values] of defaults) {
      for (const [key, value] of Object.entries(values)) {
        try {
          await settings.set(key, value);
        } catch (err) {
          console.warn(`Stile Lab: сброс ${key} не удался`, err);
        }
      }
    }
    applyUiFontSize(13);
    try {
      await this._handles.stile.set('uiFontSize', 13);
    } catch (err) {
      console.warn('Stile Lab: сброс uiFontSize не удался', err);
    }
    this.refresh();
  }

  private _setControl(key: string, value: any): void {
    const control = this._controls[key];
    if (!control) {
      return;
    }
    if (control instanceof HTMLInputElement) {
      if (control.type === 'checkbox') {
        control.checked = Boolean(value);
      } else {
        control.value = value === null || value === undefined ? '' : String(value);
      }
    }
  }

  private buildUI(): void {
    const root = document.createElement('div');
    root.className = 'jp-StileLab-root';

    const header = document.createElement('div');
    header.className = 'jp-StileLab-header';
    header.textContent = 'Stile Lab';
    root.appendChild(header);

    const { themes, codeMirror, docManager, stile } = this._handles;

    // --- Оформление --------------------------------------------------------
    const [themeSection, themeBody] = makeSection('Оформление');
    themeBody.appendChild(
      makeRow('Тема', makeTextInput('theme', KNOWN_THEMES, value =>
        themes.set('theme', value).catch(err => console.error('Stile Lab:', err))
      ))
    );
    themeBody.appendChild(
      makeRow('Тёмные скроллбары', makeCheckbox('theme-scrollbars', value =>
        themes.set('theme-scrollbars', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    root.appendChild(themeSection);

    // --- Редактор кода ------------------------------------------------------
    const [editorSection, editorBody] = makeSection('Редактор кода');
    editorBody.appendChild(
      makeRow('Шрифт кода', makeTextInput('fontFamily', null, value =>
        codeMirror.set('fontFamily', value || null)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    editorBody.appendChild(
      makeRow('Размер шрифта кода', makeNumberInput('fontSize', 9, 30, value =>
        codeMirror.set('fontSize', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    editorBody.appendChild(
      makeRow('Номера строк', makeCheckbox('lineNumbers', value =>
        codeMirror.set('lineNumbers', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    editorBody.appendChild(
      makeRow('Подсветка активной строки', makeCheckbox('highlightActiveLine', value =>
        codeMirror.set('highlightActiveLine', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    editorBody.appendChild(
      makeRow('Авто-закрытие скобок', makeCheckbox('autoClosingBrackets', value =>
        codeMirror.set('autoClosingBrackets', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    editorBody.appendChild(
      makeRow('Подсветка парных скобок', makeCheckbox('matchBrackets', value =>
        codeMirror.set('matchBrackets', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    editorBody.appendChild(
      makeRow('Code folding', makeCheckbox('codeFolding', value =>
        codeMirror.set('codeFolding', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    editorBody.appendChild(
      makeRow('Размер табуляции', makeNumberInput('tabSize', 1, 8, value =>
        codeMirror.set('tabSize', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    root.appendChild(editorSection);

    // --- Документы ----------------------------------------------------------
    const [docsSection, docsBody] = makeSection('Документы');
    docsBody.appendChild(
      makeRow('Автосохранение', makeCheckbox('autosave', value =>
        docManager.set('autosave', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    docsBody.appendChild(
      makeRow('Интервал автосохранения (сек)', makeNumberInput('autosaveInterval', 30, 600, value =>
        docManager.set('autosaveInterval', value)
          .catch(err => console.error('Stile Lab:', err))
      ))
    );
    root.appendChild(docsSection);

    // --- Интерфейс ----------------------------------------------------------
    const [uiSection, uiBody] = makeSection('Интерфейс');
    uiBody.appendChild(
      makeRow('Размер шрифта интерфейса', makeNumberInput('uiFontSize', 10, 24, value => {
        applyUiFontSize(value);
        stile.set('uiFontSize', value)
          .catch(err => console.error('Stile Lab:', err));
      }))
    );
    root.appendChild(uiSection);

    // --- Пресеты и сброс ----------------------------------------------------
    root.appendChild(this.buildPresetsSection());
    root.appendChild(this.buildResetButton());

    this.node.appendChild(root);
  }

  private buildPresetsSection(): HTMLFieldSetElement {
    const [section, body] = makeSection('Пресеты');

    const nameRow = document.createElement('div');
    nameRow.className = 'jp-StileLab-preset-save';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Имя пресета…';
    nameInput.className = 'jp-StileLab-input';
    const saveBtn = document.createElement('button');
    saveBtn.className = 'jp-StileLab-button jp-mod-styled jp-mod-accept';
    saveBtn.textContent = 'Сохранить';
    saveBtn.onclick = () => void this.savePreset();
    nameRow.appendChild(nameInput);
    nameRow.appendChild(saveBtn);
    body.appendChild(nameRow);
    this._controls['preset-name'] = nameInput;

    const list = document.createElement('div');
    list.className = 'jp-StileLab-preset-list';
    body.appendChild(list);
    this._presetsBody = list;
    return section;
  }

  private buildResetButton(): HTMLButtonElement {
    const resetBtn = document.createElement('button');
    resetBtn.className =
      'jp-StileLab-button jp-mod-styled jp-mod-reject jp-StileLab-reset';
    resetBtn.textContent = 'Сбросить всё к значениям по умолчанию';
    resetBtn.onclick = () => void this.resetAll();
    return resetBtn;
  }

  private _handles: ISettingsHandles;
  private _controls: { [key: string]: HTMLElement };
  private _presetsBody: HTMLElement | null = null;
}

// ----------------------------------------------------------------------------
// Вспомогательные конструкторы DOM.
// ----------------------------------------------------------------------------

function makeSection(title: string): [HTMLFieldSetElement, HTMLDivElement] {
  const field = document.createElement('fieldset');
  field.className = 'jp-StileLab-section';
  const legend = document.createElement('legend');
  legend.textContent = title;
  const body = document.createElement('div');
  body.className = 'jp-StileLab-section-body';
  field.appendChild(legend);
  field.appendChild(body);
  return [field, body];
}

function makeRow(labelText: string, control: HTMLElement): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'jp-StileLab-row';
  const label = document.createElement('label');
  label.className = 'jp-StileLab-label';
  label.textContent = labelText;
  row.appendChild(label);
  row.appendChild(control);
  return row;
}

function makeCheckbox(
  _key: string,
  onChange: (value: boolean) => void
): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = 'jp-StileLab-checkbox';
  input.onchange = () => onChange(input.checked);
  return input;
}

function makeNumberInput(
  _key: string,
  min: number,
  max: number,
  onChange: (value: number) => void
): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.className = 'jp-StileLab-input';
  input.onchange = () => {
    const parsed = Number(input.value);
    if (!Number.isNaN(parsed)) {
      onChange(Math.max(min, Math.min(max, Math.round(parsed))));
    }
  };
  return input;
}

function makeTextInput(
  key: string,
  suggestions: string[] | null,
  onChange: (value: string) => void
): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'jp-StileLab-input';
  input.onchange = () => onChange(input.value.trim());
  if (suggestions) {
    const datalist = document.createElement('datalist');
    datalist.id = `stile-lab-dl-${key.replace(/[^a-z-]/gi, '')}`;
    for (const item of suggestions) {
      const option = document.createElement('option');
      option.value = item;
      datalist.appendChild(option);
    }
    input.setAttribute('list', datalist.id);
    input.appendChild(datalist);
  }
  return input;
}

// ----------------------------------------------------------------------------
// Активация расширения.
// ----------------------------------------------------------------------------

/**
 * Плагин Stile Lab: панель настройки визуала и функций интерфейса JupyterLab.
 */
const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Панель настройки визуала и функций интерфейса JupyterLab',
  autoStart: true,
  requires: [ISettingRegistry, ICommandPalette, ILabShell],
  activate: async (
    app: JupyterFrontEnd,
    settingRegistry: ISettingRegistry,
    palette: ICommandPalette,
    labShell: ILabShell
  ): Promise<void> => {
    const [stile, themes, codeMirror, docManager] = await Promise.all([
      settingRegistry.load(PLUGIN_ID),
      settingRegistry.load(THEMES_PLUGIN),
      settingRegistry.load(CODEMIRROR_PLUGIN),
      settingRegistry.load(DOCMANAGER_PLUGIN)
    ]);
    const handles: ISettingsHandles = { stile, themes, codeMirror, docManager };

    // Восстановить сохранённый размер шрифта интерфейса до отрисовки панели.
    const savedUiFontSize = stile.composite['uiFontSize'];
    if (typeof savedUiFontSize === 'number') {
      applyUiFontSize(savedUiFontSize);
    }

    const panel = new StilePanel(handles);
    labShell.add(panel, 'left', { rank: 850 });

    app.commands.addCommand(CommandIDs.openPanel, {
      label: 'Открыть панель Stile Lab',
      caption: 'Настройка визуала и функций интерфейса JupyterLab',
      execute: () => labShell.activateById(panel.id)
    });
    app.commands.addCommand(CommandIDs.toggleTheme, {
      label: 'Переключить светлую/тёмную тему',
      caption: 'Быстрое переключение между JupyterLab Light и JupyterLab Dark',
      execute: () => void panel.toggleTheme()
    });

    palette.addItem({ command: CommandIDs.openPanel, category: 'Stile Lab' });
    palette.addItem({ command: CommandIDs.toggleTheme, category: 'Stile Lab' });

    console.log('Stile Lab: расширение активировано.');
  }
};

export default plugin;






