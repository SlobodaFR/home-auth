/** More callers are already waiting for this key than the queue accepts. */
export class QueueFull extends Error {
  constructor() {
    super('Queue full');
    this.name = 'QueueFull';
  }
}

interface Lane {
  waiting: (() => void)[];
}

/**
 * Runs the tasks of one key one at a time, in arrival order, in memory (single instance). At most
 * `maxWaiting` tasks may wait behind the one running: the next one gets QueueFull at once.
 */
export class KeyedQueue {
  private readonly lanes = new Map<string, Lane>();

  async run<T>(
    key: string,
    task: () => Promise<T>,
    maxWaiting: number,
  ): Promise<T> {
    const lane = this.lanes.get(key);
    if (lane) {
      if (lane.waiting.length >= maxWaiting) {
        throw new QueueFull();
      }
      // The turn is handed over by the task ahead, which keeps the lane busy.
      await new Promise<void>((resolve) => lane.waiting.push(resolve));
    } else {
      this.lanes.set(key, { waiting: [] });
    }
    try {
      return await task();
    } finally {
      const current = this.lanes.get(key);
      const next = current?.waiting.shift();
      if (next) {
        next();
      } else {
        this.lanes.delete(key);
      }
    }
  }
}
