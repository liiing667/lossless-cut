import { describe, expect, it, vi } from 'vitest';

import {
  appendBatchPaths,
  createBatchTask,
  getBatchTaskCounts,
  markBatchTaskCompleted,
  markBatchTaskFailed,
  parseBatchTasks,
  rehydrateBatchTasks,
  retryFailedBatchTasks,
  runBatchTaskQueue,
  serializeBatchTasks,
} from './batchTasks.js';

const pathA = '/media/a.mp4';
const pathB = '/media/b.mp4';
const pathC = '/media/c.mp4';

describe('batch task identity and persistence', () => {
  it('keeps stable path-based identities when restart and append happen in either order', () => {
    const initial = appendBatchPaths([], [pathA, pathB], 1000);
    const withStatuses = markBatchTaskCompleted(
      markBatchTaskFailed(initial, pathB, 'ffmpeg failed', 1100),
      pathA,
      { outputPaths: ['/out/a-cut.mp4'] },
      1200,
    );

    // Restart first, then append.
    const restartedThenAppended = appendBatchPaths(
      rehydrateBatchTasks(serializeBatchTasks(withStatuses)),
      [pathC],
      1300,
    );

    // Append first, then restart.
    const appendedThenRestarted = rehydrateBatchTasks(
      serializeBatchTasks(appendBatchPaths(withStatuses, [pathC], 1300)),
    );

    expect(restartedThenAppended.map((task) => task.id)).toEqual([pathA, pathB, pathC]);
    expect(appendedThenRestarted.map((task) => task.id)).toEqual([pathA, pathB, pathC]);
    expect(restartedThenAppended).toEqual(appendedThenRestarted);
    expect(restartedThenAppended[0]).toMatchObject({
      path: pathA,
      status: 'completed',
      outputPaths: ['/out/a-cut.mp4'],
    });
    expect(restartedThenAppended[1]).toMatchObject({ path: pathB, status: 'failed', error: 'ffmpeg failed' });
    expect(restartedThenAppended[2]).toMatchObject({ path: pathC, status: 'pending' });
  });

  it('does not replace or duplicate the existing batch when appending', () => {
    const existing = [
      createBatchTask(pathA, 1),
      markBatchTaskCompleted([createBatchTask(pathB, 2)], pathB, {}, 3)[0]!,
    ];

    const next = appendBatchPaths(existing, [pathB, pathC, pathC], 4);

    expect(next).toHaveLength(3);
    expect(next.map((task) => task.path)).toEqual([pathA, pathB, pathC]);
    expect(next[1]).toBe(existing[1]);
    expect(next[1]!.status).toBe('completed');
    expect(next[2]).toMatchObject({ path: pathC, status: 'pending', createdAt: 4 });
  });

  it('repairs persisted state and clears transient running state', () => {
    const restored = parseBatchTasks([
      { id: 'old-id', path: pathA, name: 'a.mp4', status: 'completed', attempts: 2, createdAt: 1, updatedAt: 2 },
      { path: pathB, status: 'running', attempts: 1, createdAt: 1, updatedAt: 3 },
      { path: pathB, status: 'failed' },
      { path: '', status: 'pending' },
      null,
      'invalid',
    ]);

    expect(restored).toHaveLength(2);
    expect(restored[0]).toMatchObject({ id: 'old-id', path: pathA, status: 'completed', attempts: 2 });
    expect(restored[1]).toMatchObject({ id: pathB, path: pathB, status: 'pending', attempts: 1 });
  });

  it('counts statuses for the batch list summary', () => {
    let tasks = appendBatchPaths([], [pathA, pathB, pathC], 1);
    tasks = markBatchTaskCompleted(tasks, pathA, {}, 2);
    tasks = markBatchTaskFailed(tasks, pathB, 'boom', 3);

    expect(getBatchTaskCounts(tasks)).toEqual({ pending: 1, running: 0, completed: 1, failed: 1 });
  });
});

describe('batch task retry and export idempotency', () => {
  it('retries only failed tasks and returns them to pending', () => {
    let tasks = appendBatchPaths([], [pathA, pathB, pathC], 1);
    tasks = markBatchTaskCompleted(tasks, pathA, {}, 2);
    tasks = markBatchTaskFailed(tasks, pathB, 'temporary failure', 3);
    tasks = markBatchTaskFailed(tasks, pathC, 'another failure', 4);

    const retried = retryFailedBatchTasks(tasks, 5);

    expect(retried.map((task) => [task.path, task.status])).toEqual([
      [pathA, 'completed'],
      [pathB, 'pending'],
      [pathC, 'pending'],
    ]);
    expect(retried[1]!.error).toBeUndefined();
    expect(retried[2]!.error).toBeUndefined();
  });

  it('runs pending and failed tasks but never exports completed tasks again', async () => {
    let tasks = appendBatchPaths([], [pathA, pathB, pathC], 1);
    tasks = markBatchTaskCompleted(tasks, pathA, { outputPaths: ['/out/a.mp4'] }, 2);
    tasks = markBatchTaskFailed(tasks, pathB, 'first failure', 3);

    const exported: string[] = [];
    const exporter = vi.fn(async (task) => {
      exported.push(task.path);
      if (task.path === pathB && task.attempts === 1) throw new Error('still failing');
      return { outputPaths: [`/out/${task.name}`] };
    });

    const result = await runBatchTaskQueue(tasks, exporter, { clock: () => 100 });

    expect(exported).toEqual([pathB, pathC]);
    expect(exporter).toHaveBeenCalledTimes(2);
    expect(result.map((task) => [task.path, task.status])).toEqual([
      [pathA, 'completed'],
      [pathB, 'failed'],
      [pathC, 'completed'],
    ]);
    expect(result[0]!.outputPaths).toEqual(['/out/a.mp4']);
    expect(result[1]!.error).toBe('still failing');
    expect(result[2]!.outputPaths).toEqual(['/out/c.mp4']);

    // A second queue pass must not touch the completed items or the still-failed
    // item unless the caller explicitly retries it.
    const secondExporter = vi.fn(async () => ({ outputPaths: ['/new/output.mp4'] }));
    const secondResult = await runBatchTaskQueue(result, secondExporter, { clock: () => 200 });
    expect(secondExporter).toHaveBeenCalledTimes(1);
    expect(secondExporter.mock.calls[0]![0]!.path).toBe(pathB);
    expect(secondResult[0]!.outputPaths).toEqual(['/out/a.mp4']);
    expect(secondResult[2]!.outputPaths).toEqual(['/out/c.mp4']);
  });

  it('can run only explicitly retried failed tasks', async () => {
    let tasks = appendBatchPaths([], [pathA, pathB], 1);
    tasks = markBatchTaskCompleted(tasks, pathA, {}, 2);
    tasks = markBatchTaskFailed(tasks, pathB, 'failed', 3);

    const exporter = vi.fn(async () => ({ outputPaths: ['/out/b.mp4'] }));
    const result = await runBatchTaskQueue(tasks, exporter, { onlyFailed: true, clock: () => 4 });

    expect(exporter).toHaveBeenCalledTimes(1);
    expect(exporter.mock.calls[0]![0]!.path).toBe(pathB);
    expect(result).toMatchObject([
      { path: pathA, status: 'completed' },
      { path: pathB, status: 'completed', outputPaths: ['/out/b.mp4'] },
    ]);
  });
});
