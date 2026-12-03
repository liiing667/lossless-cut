export const BATCH_TASK_STATUSES = ['pending', 'running', 'completed', 'failed'] as const;

export type BatchTaskStatus = (typeof BATCH_TASK_STATUSES)[number];

export interface BatchTask {
  /**
   * Stable task identity. The absolute source path is used because a batch is
   * a list of files and the same path must keep its identity across restart,
   * reordering and appending more files.
   */
  id: string;
  path: string;
  name: string;
  status: BatchTaskStatus;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number | undefined;
  completedAt?: number | undefined;
  error?: string | undefined;
  outputPaths?: string[] | undefined;
}

export interface BatchTaskRunResult {
  outputPaths?: string[] | undefined;
}

export interface RunBatchTaskQueueOptions {
  clock?: () => number;
  /** Run only tasks that previously failed. Pending tasks are left untouched. */
  onlyFailed?: boolean;
  /** Additional gate used by callers that need to coordinate with the UI. */
  shouldRun?: (task: BatchTask) => boolean;
}

export type BatchTaskExporter = (task: BatchTask) => Promise<BatchTaskRunResult | void>;

const statusRank: Record<BatchTaskStatus, number> = {
  pending: 0,
  running: 1,
  failed: 2,
  completed: 3,
};

export function isBatchTaskStatus(value: unknown): value is BatchTaskStatus {
  return typeof value === 'string' && (BATCH_TASK_STATUSES as readonly string[]).includes(value);
}

export function getBatchTaskName(path: string): string {
  const segments = path.replaceAll('\\', '/').split('/');
  return segments.at(-1) || path;
}

export function createBatchTask(path: string, now: number = Date.now()): BatchTask {
  return {
    id: path,
    path,
    name: getBatchTaskName(path),
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function finiteNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function optionalStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return undefined;
  return [...value] as string[];
}

/**
 * Validate and repair persisted batch state. A running task cannot still be
 * running after an application restart, so it becomes pending again.
 */
export function parseBatchTasks(input: unknown): BatchTask[] {
  if (!Array.isArray(input)) return [];

  const tasks: BatchTask[] = [];
  const paths = new Set<string>();

  for (const raw of input) {
    if (raw == null || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    const { path } = record;
    if (typeof path !== 'string' || path.length === 0 || paths.has(path)) continue;

    const now = finiteNonNegativeNumber(record.updatedAt) ?? Date.now();
    const rawStatus = isBatchTaskStatus(record.status) ? record.status : 'pending';
    const status: BatchTaskStatus = rawStatus === 'running' ? 'pending' : rawStatus;

    const task: BatchTask = {
      id: typeof record.id === 'string' && record.id.length > 0 ? record.id : path,
      path,
      name: optionalString(record.name) || getBatchTaskName(path),
      status,
      attempts: finiteNonNegativeNumber(record.attempts) ?? 0,
      createdAt: finiteNonNegativeNumber(record.createdAt) ?? now,
      updatedAt: now,
    };

    const startedAt = finiteNonNegativeNumber(record.startedAt);
    const completedAt = finiteNonNegativeNumber(record.completedAt);
    const error = optionalString(record.error);
    const outputPaths = optionalStringArray(record.outputPaths);
    if (startedAt != null) task.startedAt = startedAt;
    if (completedAt != null) task.completedAt = completedAt;
    if (error != null) task.error = error;
    if (outputPaths != null) task.outputPaths = outputPaths;

    paths.add(path);
    tasks.push(task);
  }

  return tasks;
}

export function rehydrateBatchTasks(serialized: string): BatchTask[] {
  try {
    return parseBatchTasks(JSON.parse(serialized) as unknown);
  } catch {
    return [];
  }
}

export function serializeBatchTasks(tasks: readonly BatchTask[]): string {
  return JSON.stringify(tasks);
}

function uniquePaths(paths: readonly string[]): string[] {
  return [...new Set(paths.filter((path) => typeof path === 'string' && path.length > 0))];
}

/**
 * Append paths without touching the identity, order or status of existing
 * tasks. Duplicate paths are ignored, including duplicates inside the new list.
 */
export function appendBatchPaths(
  tasks: readonly BatchTask[],
  paths: readonly string[],
  now: number = Date.now(),
): BatchTask[] {
  const tasksByPath = new Map(tasks.map((task) => [task.path, task]));
  const next = [...tasks];

  for (const path of uniquePaths(paths)) {
    if (tasksByPath.has(path)) continue;
    const task = createBatchTask(path, now);
    tasksByPath.set(path, task);
    next.push(task);
  }

  return next;
}

/**
 * Replace the visible selection/list while reusing the persisted task record
 * for paths that were already present. This keeps identities stable when a
 * caller intentionally opens a different set instead of appending.
 */
export function replaceBatchPaths(
  tasks: readonly BatchTask[],
  paths: readonly string[],
  now: number = Date.now(),
): BatchTask[] {
  const tasksByPath = new Map(tasks.map((task) => [task.path, task]));
  return uniquePaths(paths).map((path) => tasksByPath.get(path) ?? createBatchTask(path, now));
}

export function reorderBatchTasks(tasks: readonly BatchTask[], orderedPaths: readonly string[]): BatchTask[] {
  const tasksByPath = new Map(tasks.map((task) => [task.path, task]));
  const result: BatchTask[] = [];
  const included = new Set<string>();

  for (const path of orderedPaths) {
    const task = tasksByPath.get(path);
    if (task == null || included.has(path)) continue;
    result.push(task);
    included.add(path);
  }

  // Never lose a task if a drag event supplied an incomplete order.
  for (const task of tasks) {
    if (!included.has(task.path)) result.push(task);
  }

  return result;
}

export function removeBatchTask(tasks: readonly BatchTask[], path: string): BatchTask[] {
  return tasks.filter((task) => task.path !== path);
}

export function clearBatchTasks(): BatchTask[] {
  return [];
}

function updateTask(
  tasks: readonly BatchTask[],
  path: string,
  update: (task: BatchTask) => Partial<BatchTask>,
  now: number,
): BatchTask[] {
  if (!tasks.some((task) => task.path === path)) return [...tasks];
  return tasks.map((task) => (task.path === path ? { ...task, ...update(task), updatedAt: now } : task));
}

export function markBatchTaskRunning(tasks: readonly BatchTask[], path: string, now: number = Date.now()): BatchTask[] {
  return updateTask(tasks, path, (task) => ({
    status: 'running',
    attempts: task.attempts + 1,
    startedAt: now,
    error: undefined,
  }), now);
}

export function markBatchTaskCompleted(
  tasks: readonly BatchTask[],
  path: string,
  result: BatchTaskRunResult = {},
  now: number = Date.now(),
): BatchTask[] {
  return updateTask(tasks, path, (task) => ({
    status: 'completed',
    completedAt: now,
    error: undefined,
    outputPaths: result.outputPaths ?? task.outputPaths,
  }), now);
}

export function markBatchTaskFailed(
  tasks: readonly BatchTask[],
  path: string,
  error: unknown,
  now: number = Date.now(),
): BatchTask[] {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : String(error);
  return updateTask(tasks, path, () => ({
    status: 'failed',
    completedAt: now,
    error: message,
  }), now);
}

/** Move a failed or interrupted task back to the retryable pending state. */
export function markBatchTaskPending(tasks: readonly BatchTask[], path: string, now: number = Date.now()): BatchTask[] {
  return updateTask(tasks, path, () => ({
    status: 'pending',
    startedAt: undefined,
    completedAt: undefined,
    error: undefined,
  }), now);
}

export function retryFailedBatchTasks(tasks: readonly BatchTask[], now: number = Date.now()): BatchTask[] {
  return tasks.map((task) => (task.status === 'failed' ? markBatchTaskPending([task], task.path, now)[0]! : task));
}

export function getBatchTaskCounts(tasks: readonly BatchTask[]): Record<BatchTaskStatus, number> {
  const counts: Record<BatchTaskStatus, number> = { pending: 0, running: 0, completed: 0, failed: 0 };
  for (const task of tasks) counts[task.status] += 1;
  return counts;
}

export function isBatchTaskRunnable(task: BatchTask, options: RunBatchTaskQueueOptions = {}): boolean {
  if (task.status === 'completed' || task.status === 'running') return false;
  if (options.onlyFailed && task.status !== 'failed') return false;
  return options.shouldRun?.(task) ?? true;
}

/**
 * Run a queue through an injected exporter. Completed and running tasks are
 * never exported again; failed tasks can be selected for another attempt.
 * The returned array contains the final persisted-ready task state.
 */
export async function runBatchTaskQueue(
  initialTasks: readonly BatchTask[],
  exporter: BatchTaskExporter,
  options: RunBatchTaskQueueOptions = {},
): Promise<BatchTask[]> {
  const clock = options.clock ?? Date.now;
  let tasks = parseBatchTasks(initialTasks);

  for (let index = 0; index < tasks.length; index += 1) {
    const task = tasks[index]!;
    if (!isBatchTaskRunnable(task, options)) continue;

    const startedAt = clock();
    tasks = markBatchTaskRunning(tasks, task.path, startedAt);
    const runningTask = tasks.find((candidate) => candidate.path === task.path)!;

    try {
      const result = await exporter(runningTask);
      tasks = markBatchTaskCompleted(tasks, task.path, result ?? {}, clock());
    } catch (error) {
      tasks = markBatchTaskFailed(tasks, task.path, error, clock());
    }
  }

  return tasks;
}

/** @internal Used by tests and migrations to compare status progression. */
export function compareBatchTaskStatus(a: BatchTaskStatus, b: BatchTaskStatus): number {
  return statusRank[a] - statusRank[b];
}
