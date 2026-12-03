// eslint-disable-next-line import-js/no-extraneous-dependencies
import { describe, expect, test } from 'vitest';

import { migrateConfig } from './configMigration.ts';

describe('migrateConfig', () => {
  test('migrates all old settings in one complete snapshot', () => {
    const result = migrateConfig({
      version: 1,
      lastAppVersion: '3.69.0',
      enableTransferTimestamps: true,
      darkMode: true,
      cleanupChoices: { trashTmpFiles: true, askForCleanup: true, cleanupAfterExport: false },
      customOutDir: '/media/out',
      keyBindings: [
        { keys: 'Ctrl+Shift+S', action: 'captureSnapshotToClipboard' },
        { keys: 'Space', action: 'togglePlayResetSpeed' },
      ],
      unrelatedSetting: 'keep me',
    });

    expect(result.migratedSections).toStrictEqual([
      'enableTransferTimestamps',
      'darkMode',
      'cleanupChoices',
      'customOutDir',
      'keyBindings',
    ]);
    expect(result.config).toStrictEqual({
      version: 2,
      lastAppVersion: '3.69.0',
      treatOutputFileModifiedTimeAsStart: true,
      theme: 'dark',
      cleanupChoices: { trashTmpFiles: true, askForCleanup: true, cleanupAfterExport: false, closeFile: true },
      recentCustomOutDirs: ['/media/out'],
      enableCustomOutDir: true,
      keyBindings: [
        { keys: 'ControlLeft+ShiftLeft+KeyS', action: 'captureSnapshotToClipboard' },
        { keys: 'Space', action: 'togglePlayResetSpeed' },
      ],
      unrelatedSetting: 'keep me',
    });
  });

  test('is idempotent, so restarting after a completed migration changes nothing', () => {
    const first = migrateConfig({
      version: 1,
      customOutDir: '/media/out',
      keyBindings: [{ keys: 'Ctrl+S', action: 'captureSnapshot' }],
    });

    const second = migrateConfig(first.config);

    expect(second.migratedSections).toStrictEqual([]);
    expect(second.config).toStrictEqual(first.config);
  });

  test('leaves modern configs untouched', () => {
    const modernConfig = {
      version: 2,
      recentCustomOutDirs: ['/media/out'],
      enableCustomOutDir: true,
      keyBindings: [{ keys: 'ControlLeft+KeyS', action: 'captureSnapshot' }],
    };

    const result = migrateConfig(modernConfig);

    expect(result.migratedSections).toStrictEqual([]);
    expect(result.config).toStrictEqual(modernConfig);
  });

  test('does not convert a custom output dir when it is explicitly disabled', () => {
    const result = migrateConfig({ customOutDir: null });

    expect(result.migratedSections).toStrictEqual([]);
    expect(result.config).toStrictEqual({ customOutDir: null });
  });

  test('keeps an unknown old key binding instead of replacing the whole config', () => {
    const errors: unknown[] = [];
    const result = migrateConfig({
      keyBindings: [
        { keys: 'Ctrl+S', action: 'captureSnapshot' },
        { keys: 'Ctrl+UnknownKey', action: 'toggleMuted' },
      ],
    }, { onError: (_message, err) => errors.push(err) });

    expect(result.config.keyBindings).toStrictEqual([
      { keys: 'ControlLeft+KeyS', action: 'captureSnapshot' },
      { keys: 'Ctrl+UnknownKey', action: 'toggleMuted' },
    ]);
    expect(errors).toHaveLength(1);
  });

  test('supports the old key aliases', () => {
    const result = migrateConfig({
      keyBindings: [
        { keys: 'command+option+plus', action: 'captureSnapshot' },
        { keys: 'return', action: 'export' },
        { keys: 'escape', action: 'quit' },
        { keys: 'Ctrl+S', action: 'captureSnapshot' },
      ],
    });

    expect(result.config.keyBindings).toStrictEqual([
      { keys: 'MetaLeft+AltLeft+ShiftLeft+Equal', action: 'captureSnapshot' },
      { keys: 'Enter', action: 'export' },
      { keys: 'Escape', action: 'quit' },
      { keys: 'ControlLeft+KeyS', action: 'captureSnapshot' },
    ]);
  });
});
