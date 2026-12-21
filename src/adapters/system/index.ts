import { randomBytes, randomInt } from 'node:crypto';
import type { Clock, IdGenerator, IdPrefix } from '../../ports/system.ts';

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
