import { randomBytes, randomInt } from 'node:crypto';
import type { Clock, IdGenerator, IdPrefix, Locks } from '../../ports/system.ts';

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
};

/** Letters and digits that are hard to confuse when read aloud or typed. */
const LABEL_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Identifiers from the operating system's random source: 128 bits, base64url. */
export const randomIds: IdGenerator = {
  next: (prefix: IdPrefix) => `${prefix}_${randomBytes(16).toString('base64url')}`,

  orderLabel: () => {
    let label = 'CM-';
    for (let index = 0; index < 8; index += 1) {
      label += LABEL_ALPHABET[randomInt(LABEL_ALPHABET.length)];
    }
    return label;
  },
};

/**
 * Locks that hold within one process: tasks for the same key run in the order
 * they were asked for. Enough for a single server process, which is all the
 * in-memory and SQLite stores support. Several processes sharing a store need
 * a lock, or versioned writes, in the store itself.
 */
export function createProcessLocks(): Locks {
  const tails = new Map<string, Promise<void>>();
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const result = (tails.get(key) ?? Promise.resolve()).then(task);
      const tail = result.then(
        () => undefined,
        () => undefined,
      );
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) {
          tails.delete(key);
        }
      });
      return result;
    },
  };
}
