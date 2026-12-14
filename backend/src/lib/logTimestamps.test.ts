import { describe, expect, it, vi } from 'vitest';
import { installLogTimestamps } from './logTimestamps.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/;

describe('installLogTimestamps', () => {
  it('prefixes every console method and keeps the arguments', () => {
    const methods = { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const target = { ...methods };
    installLogTimestamps(target);
    const err = new Error('boom');

    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      target[method]('[X] failed %s:', 'here', err);
      const [first, ...rest] = methods[method].mock.calls[0];
      expect(first).toMatch(ISO);
      expect(first).toMatch(/ \[X\] failed %s:$/);
      expect(rest).toEqual(['here', err]);
    }
  });

  it('puts the time before a first argument that is not a string', () => {
    const log = vi.fn();
    const target = { log, info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    installLogTimestamps(target);
    target.log({ a: 1 });
    expect(log).toHaveBeenCalledWith(expect.stringMatching(ISO), { a: 1 });
  });
});
