import { rm } from 'node:fs/promises';

import logger from './logger.js';

export interface AbortableProcess {
  kill(signal?: NodeJS.Signals | number): unknown,
}

export interface RunningProcess<T extends AbortableProcess = AbortableProcess> {
  process: T,
  abortController: AbortController,
  // Files that ffmpeg is writing to. If the job is aborted before finishing, these are deleted,
  // because they only contain incomplete/corrupt data and would pollute the output directory
  // (and make an immediate retry fail).
  outputPaths: string[],
}

// Safety net in case a process doesn't react to the abort signal in time and keeps running
const FORCE_KILL_AFTER_MS = 15_000;

// Windows sometimes keeps a lock on a freshly closed file for a short moment (e.g. antivirus),
// so retry the deletion a few times before giving up.
const DELETE_RETRIES = 3;
const DELETE_RETRY_DELAY_MS = 200;

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function deleteOutputFile(path: string) {
  for (let attempt = 1; attempt <= DELETE_RETRIES; attempt += 1) {
    try {
      // `force` ignores the case where ffmpeg never got to create the file
      await rm(path, { force: true });
      return;
    } catch (err) {
      if (attempt === DELETE_RETRIES) {
        logger.error('Failed to delete incomplete output file', path, err);
        return;
      }
      await sleep(DELETE_RETRY_DELAY_MS);
    }
  }
}

/**
 * Keeps track of all running ffmpeg processes and provides a single, awaited termination
 * boundary shared by the user clicking Abort and the app quitting.
 *
 * Aborting waits for every process to actually exit (so no encoding keeps using CPU in the
 * background and no output file handle is held open), then removes the partial output files
 * of the jobs that didn't finish successfully. Outputs of jobs that completed are never deleted.
 */
export class RunningProcessRegistry<T extends AbortableProcess = AbortableProcess> {
  private readonly processes = new Set<RunningProcess<T>>();

  get size() {
    return this.processes.size;
  }

  register(process: T, abortController: AbortController, outputPaths: string[] = []): RunningProcess<T> {
    const entry: RunningProcess<T> = { process, abortController, outputPaths };
    this.processes.add(entry);
    return entry;
  }

  unregister(entry: RunningProcess<T>) {
    this.processes.delete(entry);
  }

  async abortAll() {
    if (this.processes.size === 0) return;

    logger.info('Aborting', this.processes.size, 'ffmpeg process(es)');

    // Snapshot first, because processes unregister themselves as they exit
    const entries = [...this.processes];
    await Promise.all(entries.map((entry) => this.abortOne(entry)));
  }

  private async abortOne(entry: RunningProcess<T>) {
    const { process, abortController, outputPaths } = entry;

    // A process keeps its output only if it has already finished (or finishes) independently of an
    // abort request. Anything that is still running when *this* boundary aborts it is an incomplete
    // job, even if ffmpeg later flushes a partial file with exit code 0.
    let completedBeforeAbort = false;

    // Make sure a stuck process can never hold the termination boundary (and the output file) forever
    const forceKillTimer = setTimeout(() => {
      logger.warn('Process did not terminate in time, force killing');
      process.kill('SIGKILL');
    }, FORCE_KILL_AFTER_MS);

    try {
      if (abortController.signal.aborted) {
        // A previous abort boundary already requested termination. Wait for the process to finish.
        // Only a successful completion keeps its output; a rejection falls through to the outer
        // catch, leaves completedBeforeAbort false and the partial output is deleted below.
        await process;
        completedBeforeAbort = true;
      } else {
        // The job is still active: request termination and wait for the process to exit.
        abortController.abort();
        try {
          await process;
        } catch {
          // Expected: the process was terminated by the abort signal
        }
      }
    } catch {
      // Expected: the process was terminated by the abort signal
    } finally {
      clearTimeout(forceKillTimer);
    }

    // The process has now fully exited and released any file handles, so it is safe to remove
    // anything it left behind. Only delete when the job did not complete successfully.
    if (!completedBeforeAbort) {
      await Promise.all(outputPaths.map((path) => deleteOutputFile(path)));
    }
  }
}
