import { describe, expect, it } from 'vitest';
import { KeyedQueue, QueueFull } from './keyed-queue';

function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release };
}

describe('KeyedQueue', () => {
  it('runs the tasks of one key one at a time, in arrival order', async () => {
    const queue = new KeyedQueue();
    const order: string[] = [];
    const first = gate();
    const run = (name: string, wait?: Promise<void>) =>
      queue.run(
        'k',
        async () => {
          order.push(`start ${name}`);
          await wait;
          order.push(`end ${name}`);
        },
        5,
      );

    const a = run('a', first.opened);
    const b = run('b');
    const c = run('c');
    await Promise.resolve();
    first.release();
    await Promise.all([a, b, c]);

    expect(order).toEqual([
      'start a',
      'end a',
      'start b',
      'end b',
      'start c',
      'end c',
    ]);
  });

  it('does not make different keys wait for each other', async () => {
    const queue = new KeyedQueue();
    const held = gate();
    const slow = queue.run('one', () => held.opened, 5);

    const quick = await queue.run('two', () => Promise.resolve('done'), 5);

    expect(quick).toBe('done');
    held.release();
    await slow;
  });

  it('refuses a task beyond maxWaiting at once, and goes on afterwards', async () => {
    const queue = new KeyedQueue();
    const held = gate();
    const running = queue.run('k', () => held.opened, 1);
    const waiting = queue.run('k', () => Promise.resolve('waited'), 1);

    await expect(
      queue.run('k', () => Promise.resolve('x'), 1),
    ).rejects.toBeInstanceOf(QueueFull);

    held.release();
    await running;
    expect(await waiting).toBe('waited');
    expect(await queue.run('k', () => Promise.resolve('again'), 1)).toBe(
      'again',
    );
  });

  it('a task that throws does not block the next one', async () => {
    const queue = new KeyedQueue();
    const failing = queue.run('k', () => Promise.reject(new Error('boom')), 5);
    const next = queue.run('k', () => Promise.resolve('ok'), 5);

    await expect(failing).rejects.toThrow('boom');
    expect(await next).toBe('ok');
  });
});
