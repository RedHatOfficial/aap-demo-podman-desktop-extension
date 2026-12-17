import { describe, expect, it } from 'vitest';
import { AddonRunGuard, isLifecycleAction } from '../src/addon-run-guard';
import {
  LifecyclePendingState,
  BusyReconciler,
  BUSY_RECONCILE_GRACE_MS,
  applyLifecyclePending,
  rememberButtonLabel,
  type LifecycleButton,
} from '../src/webview/lifecycle-ui';

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}

function fakeButton(label: string): LifecycleButton & { classes: Set<string>; attrs: Map<string, string> } {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  return {
    textContent: label,
    disabled: false,
    classes,
    attrs,
    classList: { add: n => classes.add(n), remove: n => classes.delete(n) },
    setAttribute: (n, v) => { attrs.set(n, v); },
    removeAttribute: n => { attrs.delete(n); },
  };
}

describe('lifecycle lock', () => {
  it('classifies lifecycle actions and leaves status/diagnose unlocked', () => {
    for (const action of ['create', 'start', 'deploy', 'stop', 'destroy', 'repair', 'idle', 'trust-ca']) {
      expect(isLifecycleAction(action)).toBe(true);
    }
    expect(isLifecycleAction('status')).toBe(false);
    expect(isLifecycleAction('diagnose')).toBe(false);
  });

  it('rejects a duplicate while running and accepts again after completion', async () => {
    const guard = new AddonRunGuard();
    const gate = deferred();
    let runs = 0;
    const first = guard.runLifecycle('deploy', async () => { runs++; await gate.promise; });
    const second = await guard.runLifecycle('deploy', async () => { runs++; });
    const other = await guard.runLifecycle('stop', async () => { runs++; });
    expect(second.ran).toBe(false);
    expect(other.ran).toBe(false);
    expect(guard.activeLifecycleAction).toBe('deploy');
    gate.resolve();
    expect((await first).ran).toBe(true);
    expect(guard.activeLifecycleAction).toBeUndefined();
    expect((await guard.runLifecycle('deploy', async () => { runs++; })).ran).toBe(true);
    expect(runs).toBe(2);
  });

  it('releases the lock when the task throws', async () => {
    const guard = new AddonRunGuard();
    await expect(guard.runLifecycle('start', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(guard.activeLifecycleAction).toBeUndefined();
    expect((await guard.runLifecycle('start', async () => 1)).ran).toBe(true);
  });

  it('never blocks status, including nested inside a running lifecycle action', async () => {
    const guard = new AddonRunGuard();
    const nested = await guard.runLifecycle('deploy', async () => {
      const inner = await guard.runLifecycle('status', async () => 'ok');
      expect(inner).toEqual({ ran: true, value: 'ok' });
      return 'done';
    });
    expect(nested).toEqual({ ran: true, value: 'done' });
    expect(guard.tryStartAddon('ao')).toBe(true);
    expect((await guard.runLifecycle('status', async () => 's')).ran).toBe(true);
  });

  it('is mutually exclusive with add-on and batch runs', async () => {
    const guard = new AddonRunGuard();
    expect(guard.tryStartAddon('ao')).toBe(true);
    expect((await guard.runLifecycle('deploy', async () => 1)).ran).toBe(false);
    guard.finishAddon('ao');
    expect(guard.tryStartBatch()).toBe(true);
    expect((await guard.runLifecycle('deploy', async () => 1)).ran).toBe(false);
    guard.finishBatch();

    const gate = deferred();
    const running = guard.runLifecycle('repair', () => gate.promise);
    expect(guard.tryStartAddon('ao')).toBe(false);
    expect(guard.tryStartBatch()).toBe(false);
    gate.resolve();
    await running;
    expect(guard.tryStartAddon('ao')).toBe(true);
  });
});

describe('webview lifecycle pending helpers', () => {
  it('allows one pending lifecycle action and ignores non-lifecycle actions', () => {
    const state = new LifecyclePendingState();
    expect(state.tryBegin('status')).toBe(false);
    expect(state.tryBegin('deploy')).toBe(true);
    expect(state.tryBegin('stop')).toBe(false);
    expect(state.finish('stop')).toBe(false);
    expect(state.action).toBe('deploy');
    expect(state.finish('deploy')).toBe(true);
    expect(state.tryBegin('stop')).toBe(true);
    expect(state.finish()).toBe(true);
    expect(state.action).toBeUndefined();
  });

  it('shows pending on one button, disables the rest, and restores labels', () => {
    const deploy = fakeButton('Deploy AAP');
    const stop = fakeButton('Stop VM');
    const entries = [{ action: 'deploy', button: deploy }, { action: 'stop', button: stop }];
    applyLifecyclePending(entries, 'deploy');
    expect(deploy.textContent).toBe('⏳ Deploy AAP');
    expect(deploy.disabled).toBe(true);
    expect(deploy.classes.has('pending')).toBe(true);
    expect(deploy.attrs.get('aria-busy')).toBe('true');
    expect(stop.disabled).toBe(true);
    expect(stop.textContent).toBe('Stop VM');
    applyLifecyclePending(entries, 'deploy');
    expect(deploy.textContent).toBe('⏳ Deploy AAP');

    applyLifecyclePending(entries, undefined);
    expect(deploy.textContent).toBe('Deploy AAP');
    expect(deploy.disabled).toBe(false);
    expect(deploy.classes.has('pending')).toBe(false);
    expect(deploy.attrs.has('aria-busy')).toBe(false);
    expect(stop.disabled).toBe(false);
  });

  it('disables lifecycle buttons while an add-on is busy and restores updated labels', () => {
    const idle = fakeButton('Set idle');
    const entries = [{ action: 'idle', button: idle }];
    applyLifecyclePending(entries, undefined, true);
    expect(idle.disabled).toBe(true);
    applyLifecyclePending(entries, 'idle');
    rememberButtonLabel(idle, 'Wake AAP');
    applyLifecyclePending(entries, undefined);
    expect(idle.textContent).toBe('Wake AAP');
    expect(idle.disabled).toBe(false);
  });
});

describe('busy-state reconciliation', () => {
  it('reports the guard busy snapshot', () => {
    const guard = new AddonRunGuard();
    expect(guard.busySnapshot()).toEqual({ lifecycleAction: undefined, addons: [], batchActive: false });
    guard.tryStartLifecycle('deploy');
    expect(guard.busySnapshot().lifecycleAction).toBe('deploy');
    guard.finishLifecycle();
    guard.tryStartAddon('fleet');
    expect(guard.busySnapshot().addons).toEqual(['fleet']);
    guard.finishAddon('fleet');
    guard.tryStartBatch();
    expect(guard.busySnapshot().batchActive).toBe(true);
  });

  it('clears stuck pending state once the grace period has passed', () => {
    const r = new BusyReconciler();
    r.markBegun(1000);
    const idle = { addons: [], batchActive: false };
    expect(r.shouldClear(idle, true, 1000 + BUSY_RECONCILE_GRACE_MS + 1)).toBe(true);
  });

  it('does not clear a fresh pending state, a busy host or an idle webview', () => {
    const r = new BusyReconciler();
    r.markBegun(1000);
    const idle = { addons: [], batchActive: false };
    expect(r.shouldClear(idle, true, 1000 + 500)).toBe(false);
    const late = 1000 + BUSY_RECONCILE_GRACE_MS + 1;
    expect(r.shouldClear({ lifecycleAction: 'deploy', addons: [], batchActive: false }, true, late)).toBe(false);
    expect(r.shouldClear({ addons: ['fleet'], batchActive: false }, true, late)).toBe(false);
    expect(r.shouldClear({ addons: [], batchActive: true }, true, late)).toBe(false);
    expect(r.shouldClear(idle, false, late)).toBe(false);
    expect(r.shouldClear(undefined, true, late)).toBe(false);
  });
});
