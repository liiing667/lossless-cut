// eslint-disable-next-line import-js/no-extraneous-dependencies
import { describe, expect, test, vi, beforeEach } from 'vitest';
import { mkdtemp, rm, access, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// logger imports electron, which is not available under vitest
vi.mock('./logger.js', () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { RunningProcessRegistry, type AbortableProcess } from './runningProcesses.ts';

interface FakeProcessOptions {
  // when true, the process doesn't settle on its own (simulates a long running ffmpeg)
  controllable?: boolean,
  // reject instead of resolve when killed (simulates a terminated process)
  exitWithError?: boolean,
}

interface FakeProcess extends AbortableProcess, Promise<void> {
  killedSignals: (NodeJS.Signals | number)[],
  complete(): void,
  fail(): void,
}

// Builds a real Promise augmented with the `kill` method that execa's ResultPromise exposes.
// Being an actual Promise (not a hand-written thenable) ensures `await` never produces an
// unhandled derived chain, and the eager rejection handler mimics execa's internal catch.
function createFakeProcess(abortSignal: AbortSignal, options: FakeProcessOptions = {}): FakeProcess {
  let resolveFn!: () => void;
  let rejectFn!: (err: Error) => void;
  const killedSignals: (NodeJS.Signals | number)[] = [];

  const process = new Promise<void>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  }) as FakeProcess;

  process.killedSignals = killedSignals;
  process.kill = (signal: NodeJS.Signals | number = 'SIGTERM') => {
    killedSignals.push(signal);
    if (!options.controllable) {
      // Defer settlement to a macrotask so every handler is attached before the promise settles
      setTimeout(() => {
        if (options.exitWithError) rejectFn(new Error('killed'));
        else resolveFn();
      }, 0);
    }
    return process;
  };
  process.complete = () => resolveFn();
  process.fail = () => setTimeout(() => rejectFn(new Error('boom')), 0);

  // Mimic execa's internal catch (the IIFE in runFfmpegProcess): the promise always has a
  // rejection handler, so an abort-driven rejection is never reported as unhandled.
  process.catch(() => undefined);

  // Mimic execa: when the cancel signal aborts, the process is killed and its promise settles.
  // Defer to a macrotask so the promise settles outside the abort event's dispatch stack
  // (keeps vitest from flagging the rejection as unhandled) and after handlers are attached.
  abortSignal.addEventListener('abort', () => {
    setTimeout(() => process.kill(), 0);
  });
  return process;
}

// In production, runFfmpegProcess unregisters each process when its promise settles.
// Test helper to mimic that wrapper behaviour.
function registerAndAutoUnregister<T extends AbortableProcess>(registry: RunningProcessRegistry<T>, process: T, abortController: AbortController, outputPaths?: string[]) {
  const entry = registry.register(process, abortController, outputPaths);
  // Attach both handlers synchronously (before any rejection can happen).
  const onSettled = () => registry.unregister(entry);
  process.then(onSettled, onSettled);
  return entry;
}

describe('RunningProcessRegistry', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'llc-running-processes-'));
  });

  async function pathExists(path: string) {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  }

  test('abortAll with no processes resolves immediately', async () => {
    const registry = new RunningProcessRegistry();
    await expect(registry.abortAll()).resolves.toBeUndefined();
  });

  test('aborts a process, waits for it to exit and deletes its partial output', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const abortController = new AbortController();
    const process = createFakeProcess(abortController.signal);
    const outPath = join(dir, 'partial.mp4');
    await writeFile(outPath, 'partial data');

    registerAndAutoUnregister(registry, process, abortController, [outPath]);
    expect(registry.size).toBe(1);

    await registry.abortAll();

    expect(abortController.signal.aborted).toBe(true);
    expect(process.killedSignals).toHaveLength(1);
    expect(await pathExists(outPath)).toBe(false);
    expect(registry.size).toBe(0);
  });

  test('keeps the output when the process finishes while a previous abort is in flight', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const abortController = new AbortController();
    const process = createFakeProcess(abortController.signal, { controllable: true });
    const outPath = join(dir, 'finished.mp4');
    await writeFile(outPath, 'complete data');

    registerAndAutoUnregister(registry, process, abortController, [outPath]);

    // A first boundary already requested termination; the process then finishes on its own
    abortController.abort();
    process.complete();
    await registry.abortAll();

    expect(await pathExists(outPath)).toBe(true);
    await rm(outPath);
  });

  test('a terminated process gets its partial output removed', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const abortController = new AbortController();
    const process = createFakeProcess(abortController.signal, { exitWithError: true });
    const outPath = join(dir, 'broken.mp4');
    await writeFile(outPath, 'garbage');

    registerAndAutoUnregister(registry, process, abortController, [outPath]);
    await registry.abortAll();

    expect(await pathExists(outPath)).toBe(false);
  });

  test('aborts and waits for multiple processes in parallel', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const processes: FakeProcess[] = [];

    for (let i = 0; i < 3; i += 1) {
      const abortController = new AbortController();
      const process = createFakeProcess(abortController.signal);
      const outPath = join(dir, `out-${i}.mp4`);
      await writeFile(outPath, 'x');
      registerAndAutoUnregister(registry, process, abortController, [outPath]);
      processes.push(process);
    }

    await registry.abortAll();

    expect(registry.size).toBe(0);
    for (let i = 0; i < 3; i += 1) {
      expect(await pathExists(join(dir, `out-${i}.mp4`))).toBe(false);
    }
    expect(processes.every((p) => p.killedSignals.length === 1)).toBe(true);
  });

  test('repeated abort waits for an already-aborted process and cleans output', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const abortController = new AbortController();
    const process = createFakeProcess(abortController.signal, { controllable: true });
    const outPath = join(dir, 'partial2.mp4');
    await writeFile(outPath, 'x');

    registerAndAutoUnregister(registry, process, abortController, [outPath]);
    abortController.abort();

    const abortPromise = registry.abortAll();
    // the process is still alive at this point, so the termination boundary must not have resolved
    expect(registry.size).toBe(1);
    process.fail(); // it eventually dies
    await abortPromise;

    expect(await pathExists(outPath)).toBe(false);
  });

  test('an already-aborted process that finishes successfully keeps its output', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const abortController = new AbortController();
    const process = createFakeProcess(abortController.signal, { controllable: true });
    const outPath = join(dir, 'partial3.mp4');
    await writeFile(outPath, 'x');

    registerAndAutoUnregister(registry, process, abortController, [outPath]);
    abortController.abort();

    const abortPromise = registry.abortAll();
    expect(registry.size).toBe(1);
    process.complete(); // it finishes successfully despite the earlier abort request
    await abortPromise;

    expect(await pathExists(outPath)).toBe(true);
    await rm(outPath);
  });

  test('missing output files do not cause abortAll to fail', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const abortController = new AbortController();
    const process = createFakeProcess(abortController.signal);
    const neverCreated = join(dir, 'never-created.mp4');

    registerAndAutoUnregister(registry, process, abortController, [neverCreated]);
    await expect(registry.abortAll()).resolves.toBeUndefined();
  });

  test('a retry after abort starts from a clean output directory', async () => {
    const registry = new RunningProcessRegistry<FakeProcess>();
    const outPath = join(dir, 'same-name-output.mp4');

    // First attempt: ffmpeg creates a partial file, then the user aborts
    await writeFile(outPath, 'partial');
    const firstController = new AbortController();
    const firstProcess = createFakeProcess(firstController.signal);
    registerAndAutoUnregister(registry, firstProcess, firstController, [outPath]);

    await registry.abortAll();

    // The termination boundary has completed: no process is tracked and the partial file is gone
    expect(registry.size).toBe(0);
    expect(await pathExists(outPath)).toBe(false);

    // Retry with the same output path registers and runs without any leftover state
    const retryController = new AbortController();
    const retryProcess = createFakeProcess(retryController.signal);
    registerAndAutoUnregister(registry, retryProcess, retryController, [outPath]);
    expect(registry.size).toBe(1);
    retryProcess.complete();
    await retryProcess;
    expect(registry.size).toBe(0);
  });
});
