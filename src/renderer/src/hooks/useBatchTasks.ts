import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from 'i18next';

import {
  appendBatchPaths,
  clearBatchTasks,
  markBatchTaskCompleted,
  markBatchTaskFailed,
  markBatchTaskPending,
  markBatchTaskRunning,
  parseBatchTasks,
  removeBatchTask,
  reorderBatchTasks,
  replaceBatchPaths,
  retryFailedBatchTasks,
} from '../../common/batchTasks.js';
import type { BatchTask, BatchTaskRunResult } from '../../common/batchTasks.js';
import { errorToast } from '../swal';

const remote = window.require('@electron/remote');
const { configStore } = remote.require('./index.js');

const BATCH_TASKS_CONFIG_KEY = 'batchTasks' as const;

function loadBatchTasks(): BatchTask[] {
  try {
    const raw = configStore.get(BATCH_TASKS_CONFIG_KEY);
    // Electron remote proxies objects; clone before validation/use.
    return parseBatchTasks(raw === undefined ? [] : JSON.parse(JSON.stringify(raw)));
  } catch (err) {
    console.error('Failed to load persisted batch tasks', err);
    return [];
  }
}

export default function useBatchTasks() {
  const [batchTasks, setBatchTasks] = useState<BatchTask[]>(loadBatchTasks);
  const batchTasksRef = useRef(batchTasks);

  useEffect(() => {
    batchTasksRef.current = batchTasks;
  }, [batchTasks]);

  useEffect(() => {
    try {
      configStore.set(BATCH_TASKS_CONFIG_KEY, batchTasks);
    } catch (err) {
      console.error('Failed to persist batch tasks', err);
      errorToast(i18n.t('Unable to save the batch list. Check that the application data directory is writable.'));
    }
  }, [batchTasks]);

  const addBatchPaths = useCallback((
    paths: readonly string[],
    options: { append?: boolean, now?: number } = {},
  ) => {
    const append = options.append ?? true;
    const current = batchTasksRef.current;
    const next = append
      ? appendBatchPaths(current, paths, options.now)
      : replaceBatchPaths(current, paths, options.now);
    const existingPaths = new Set(current.map((task) => task.path));
    const added = next.filter((task) => !existingPaths.has(task.path));

    batchTasksRef.current = next;
    setBatchTasks(next);
    return { tasks: next, added };
  }, []);

  const reorderBatchTaskList = useCallback((orderedPaths: readonly string[]) => {
    setBatchTasks((current) => reorderBatchTasks(current, orderedPaths));
  }, []);

  const removeBatchTaskFromList = useCallback((path: string) => {
    setBatchTasks((current) => removeBatchTask(current, path));
  }, []);

  const clearBatchTaskList = useCallback(() => {
    setBatchTasks(clearBatchTasks);
  }, []);

  const markRunning = useCallback((path: string, now?: number) => {
    setBatchTasks((current) => markBatchTaskRunning(current, path, now));
  }, []);

  const markCompleted = useCallback((path: string, result?: BatchTaskRunResult, now?: number) => {
    setBatchTasks((current) => markBatchTaskCompleted(current, path, result, now));
  }, []);

  const markFailed = useCallback((path: string, error: unknown, now?: number) => {
    setBatchTasks((current) => markBatchTaskFailed(current, path, error, now));
  }, []);

  const markPending = useCallback((path: string, now?: number) => {
    setBatchTasks((current) => markBatchTaskPending(current, path, now));
  }, []);

  const retryFailed = useCallback((now?: number) => {
    setBatchTasks((current) => retryFailedBatchTasks(current, now));
  }, []);

  return {
    batchTasks,
    setBatchTasks,
    addBatchPaths,
    reorderBatchTaskList,
    removeBatchTaskFromList,
    clearBatchTaskList,
    markRunning,
    markCompleted,
    markFailed,
    markPending,
    retryFailed,
  };
}
