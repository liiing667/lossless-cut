import assert from 'node:assert';


type LooseConfig = Record<string, unknown>;

interface LegacyKeyBinding {
  keys: string,
  action: string,
}

export interface ConfigMigrationResult {
  config: LooseConfig,
  migratedSections: string[],
  oldVersion: number | undefined,
}

export interface ConfigMigrationOptions {
  onError?: (message: string, err: unknown) => void,
}

const oldKeyMap: Record<string, string> = {
  /* eslint-disable @stylistic/quote-props */
  'esc': 'Escape',
  '1': 'Digit1',
  '2': 'Digit2',
  '3': 'Digit3',
  '4': 'Digit4',
  '5': 'Digit5',
  '6': 'Digit6',
  '7': 'Digit7',
  '8': 'Digit8',
  '9': 'Digit9',
  '0': 'Digit0',
  '-': 'Minus',
  '=': 'Equal',
  'backspace': 'Backspace',
  'tab': 'Tab',
  'q': 'KeyQ',
  'w': 'KeyW',
  'e': 'KeyE',
  'r': 'KeyR',
  't': 'KeyT',
  'y': 'KeyY',
  'u': 'KeyU',
  'i': 'KeyI',
  'o': 'KeyO',
  'p': 'KeyP',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  'enter': 'Enter',
  'a': 'KeyA',
  's': 'KeyS',
  'd': 'KeyD',
  'f': 'KeyF',
  'g': 'KeyG',
  'h': 'KeyH',
  'j': 'KeyJ',
  'k': 'KeyK',
  'l': 'KeyL',
  ';': 'Semicolon',
  '\'': 'Quote',
  '`': 'Backquote',
  '\\': 'Backslash',
  'z': 'KeyZ',
  'x': 'KeyX',
  'c': 'KeyC',
  'v': 'KeyV',
  'b': 'KeyB',
  'n': 'KeyN',
  'm': 'KeyM',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '*': 'NumpadMultiply',
  'space': 'Space',
  'capslock': 'CapsLock',
  'f1': 'F1',
  'f2': 'F2',
  'f3': 'F3',
  'f4': 'F4',
  'f5': 'F5',
  'f6': 'F6',
  'f7': 'F7',
  'f8': 'F8',
  'f9': 'F9',
  'f10': 'F10',
  'pause': 'Pause',
  'f11': 'F11',
  'f12': 'F12',
  'f13': 'F13',
  'f14': 'F14',
  'f15': 'F15',
  'f16': 'F16',
  'f17': 'F17',
  'f18': 'F18',
  'f19': 'F19',
  'f20': 'F20',
  'f21': 'F21',
  'f22': 'F22',
  'f23': 'F23',
  'f24': 'F24',
  '(': 'NumpadParenLeft',
  ')': 'NumpadParenRight',
  'help': 'Help',
  'numlock': 'NumLock',
  'home': 'Home',
  'up': 'ArrowUp',
  'pageup': 'PageUp',
  'left': 'ArrowLeft',
  'right': 'ArrowRight',
  'end': 'End',
  'down': 'ArrowDown',
  'pagedown': 'PageDown',
  'ins': 'Insert',
  'del': 'Delete',

  // modifiers
  'ctrl': 'ControlLeft',
  'shift': 'ShiftLeft',
  'alt': 'AltLeft',
  'meta': 'MetaLeft',
  /* eslint-enable @stylistic/quote-props */
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

function parseLegacyKeyBindings(rawBindings: unknown): LegacyKeyBinding[] | undefined {
  if (!Array.isArray(rawBindings)) return undefined;

  const bindings: LegacyKeyBinding[] = [];
  for (const binding of rawBindings) {
    if (!isRecord(binding) || typeof binding.keys !== 'string' || typeof binding.action !== 'string') return undefined;
    bindings.push({ keys: binding.keys, action: binding.action });
  }
  return bindings;
}

function migrateKeyBinding({ keys: keysStr, action }: LegacyKeyBinding, onError: ConfigMigrationOptions['onError']): LegacyKeyBinding {
  try {
    const keysOrig = keysStr.split('+');
    assert.ok(keysOrig.length > 0 && keysOrig.every((k) => k.length > 0), 'Invalid keys');

    const newKeys = keysOrig.flatMap((k) => {
      if (k === 'plus') return ['shift', '='];
      if (k === 'command') return ['meta'];
      if (k === 'option') return ['alt'];
      if (k === 'return') return ['enter'];
      if (k === 'escape') return ['esc'];
      return [k];
    }).map((k) => {
      const mapped = oldKeyMap[k.toLowerCase()];
      assert.ok(mapped != null, `Unknown key: ${k}`);
      return mapped;
    });

    return { keys: newKeys.join('+'), action };
  } catch (err) {
    onError?.('Failed to migrate old keyboard binding', err);
    return { keys: keysStr, action };
  }
}

function migrateKeyBindings(config: LooseConfig, options: ConfigMigrationOptions) {
  const bindings = parseLegacyKeyBindings(config.keyBindings);
  if (bindings == null) {
    if (config.keyBindings != null) options.onError?.('Invalid keyBindings, not migrating them', undefined);
    return false;
  }

  // In the old format, keys were stored as strings like "Ctrl+Shift+S". Detect the old format by
  // looking for the "ctrl" key, which all default bindings with a modifier used.
  if (!bindings.some(({ keys }) => keys.split('+').some((k) => k.toLowerCase() === 'ctrl'))) return false;

  config.keyBindings = bindings.map((binding) => migrateKeyBinding(binding, options.onError));
  config.version = 2;
  return true;
}

/**
 * Apply all legacy config migrations to a plain config snapshot. The caller is responsible for
 * committing the returned config as a single write, so that an interrupted migration leaves the
 * previous config fully intact instead of only migrating some keys.
 */
export function migrateConfig(rawConfig: LooseConfig, options: ConfigMigrationOptions = {}): ConfigMigrationResult {
  const config = { ...rawConfig };
  const migratedSections: string[] = [];
  const oldVersion = typeof rawConfig.version === 'number' ? rawConfig.version : undefined;

  const enableTransferTimestamps = config.enableTransferTimestamps;
  if (enableTransferTimestamps != null) {
    delete config.enableTransferTimestamps;
    if (enableTransferTimestamps) config.treatOutputFileModifiedTimeAsStart = true;
    else delete config.treatOutputFileModifiedTimeAsStart;
    migratedSections.push('enableTransferTimestamps');
  }

  const darkMode = config.darkMode;
  if (darkMode != null) {
    delete config.darkMode;
    config.theme = darkMode ? 'dark' : 'light';
    migratedSections.push('darkMode');
  }

  const cleanupChoices = config.cleanupChoices;
  if (isRecord(cleanupChoices) && cleanupChoices.closeFile == null) {
    config.cleanupChoices = { ...cleanupChoices, closeFile: true };
    migratedSections.push('cleanupChoices');
  }

  const customOutDir = config.customOutDir;
  if (customOutDir != null) {
    delete config.customOutDir;
    config.recentCustomOutDirs = [customOutDir];
    config.enableCustomOutDir = true;
    migratedSections.push('customOutDir');
  }

  if (migrateKeyBindings(config, options)) migratedSections.push('keyBindings');

  return { config, migratedSections, oldVersion };
}
