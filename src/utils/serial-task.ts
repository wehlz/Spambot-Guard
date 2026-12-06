export interface SerialTask {
  (): Promise<void>;
  readonly running: boolean;
}

/**
 * Run `task` one at a time without losing requests: calls that arrive
 * mid-run collapse into exactly one follow-up run, even if the run fails.
 */
export function serialTask(task: () => Promise<void>): SerialTask {
  let running = false;
  let pending = false;
  const run = async (): Promise<void> => {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      await task();
    } catch {
      // the task reports its own errors; the queue keeps going
    } finally {
      running = false;
      if (pending) {
        pending = false;
        void run();
      }
    }
  };
  return Object.defineProperty(run, 'running', { get: () => running }) as SerialTask;
}
