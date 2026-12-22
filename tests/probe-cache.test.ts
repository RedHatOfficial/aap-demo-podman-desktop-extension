import { describe, expect, it } from 'vitest';
import { ProbeCache } from '../src/probe-cache';

describe('ProbeCache', () => {
  it('caches positive results for the positive TTL only', async () => {
    let now = 0;
    let calls = 0;
    const cache = new ProbeCache<boolean>({ positiveMs: 1000, negativeMs: 10, now: () => now });
    const probe = async () => { calls += 1; return true; };

    await cache.get(probe, v => v);
    now = 500;
    await cache.get(probe, v => v);
    expect(calls).toBe(1);
    now = 1500;
    await cache.get(probe, v => v);
    expect(calls).toBe(2);
  });

  it('retries a negative result quickly so a transient failure does not stick', async () => {
    let now = 0;
    const results = [false, true];
    let calls = 0;
    const cache = new ProbeCache<boolean>({ positiveMs: 100_000, negativeMs: 10, now: () => now });
    const probe = async () => results[calls++] ?? true;

    expect(await cache.get(probe, v => v)).toBe(false);
    expect(await cache.get(probe, v => v)).toBe(false);
    expect(calls).toBe(1);
    now = 20;
    expect(await cache.get(probe, v => v)).toBe(true);
    now = 5000;
    expect(await cache.get(probe, v => v)).toBe(true);
    expect(calls).toBe(2);
  });

  it('shares an in-flight probe and drops cached values on clear', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const cache = new ProbeCache<number>({ positiveMs: 1000, negativeMs: 1000 });
    const probe = async () => { calls += 1; await gate; return calls; };

    const first = cache.get(probe, () => true);
    const second = cache.get(probe, () => true);
    release();
    expect(await first).toBe(1);
    expect(await second).toBe(1);
    expect(calls).toBe(1);

    cache.clear();
    expect(await cache.get(async () => 42, () => true)).toBe(42);
  });

  it('does not cache a probe that started before clear()', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const cache = new ProbeCache<string>({ positiveMs: 1000, negativeMs: 1000 });
    const stale = cache.get(async () => { await gate; return 'old'; }, () => true);
    cache.clear();
    release();
    await stale;
    expect(await cache.get(async () => 'new', () => true)).toBe('new');
  });
});
