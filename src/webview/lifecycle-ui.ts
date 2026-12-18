import { isLifecycleAction } from '../addon-run-guard';

/** Minimal button surface so the helpers can be tested without a DOM. */
export interface LifecycleButton {
  textContent: string | null;
  disabled: boolean;
  classList: { add(name: string): void; remove(name: string): void };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export interface LifecycleButtonEntry {
  action: string;
  button: LifecycleButton;
}

/** Tracks the single in-flight lifecycle action the webview has requested. */
export class LifecyclePendingState {
  private pending: string | undefined;

  get action(): string | undefined {
    return this.pending;
  }

  /** Returns false (and does not change state) if the action is not lifecycle or one is already pending. */
  tryBegin(action: string): boolean {
    if (!isLifecycleAction(action) || this.pending) return false;
    this.pending = action;
    return true;
  }

  /** Clears pending when `action` matches (or is omitted). Returns true if state changed. */
  finish(action?: string): boolean {
    if (!this.pending || (action !== undefined && action !== this.pending)) return false;
    this.pending = undefined;
    return true;
  }
}

/** Pending state younger than this is never cleared by reconciliation (click vs. host start race). */
export const BUSY_RECONCILE_GRACE_MS = 5000;

/**
 * Decides whether the webview's pending state is stale: the host reports
 * nothing running, the webview still thinks something is, and that pending
 * state began long enough ago that the host must have started by now.
 */
export class BusyReconciler {
  private begunAt: number | undefined;

  /** Call whenever the webview begins a lifecycle/add-on/batch request. */
  markBegun(now: number = Date.now()): void {
    this.begunAt = now;
  }

  shouldClear(
    host: { lifecycleAction?: string; addons?: string[]; batchActive?: boolean } | undefined,
    localBusy: boolean,
    now: number = Date.now(),
  ): boolean {
    if (!host || !localBusy) return false;
    if (host.lifecycleAction || host.batchActive || (host.addons?.length ?? 0) > 0) return false;
    return this.begunAt === undefined || now - this.begunAt > BUSY_RECONCILE_GRACE_MS;
  }
}

const originalLabels = new WeakMap<object, string>();

/** Record the label to restore (used when a label changes while pending, e.g. the idle toggle). */
export function rememberButtonLabel(button: LifecycleButton, label: string): void {
  originalLabels.set(button, label);
}

/**
 * Applies pending/busy presentation. The pending button gets a clock prefix,
 * the amber pending style and aria-busy; every other lifecycle button is
 * disabled. `otherBusy` (add-on running) disables all lifecycle buttons.
 */
export function applyLifecyclePending(
  entries: Iterable<LifecycleButtonEntry>,
  pendingAction: string | undefined,
  otherBusy = false,
): void {
  for (const { action, button } of entries) {
    const isPending = pendingAction !== undefined && action === pendingAction;
    if (isPending) {
      if (!originalLabels.has(button)) originalLabels.set(button, button.textContent ?? '');
      const label = originalLabels.get(button) ?? '';
      button.textContent = `⏳ ${label}`;
      button.classList.add('pending');
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
      continue;
    }
    const original = originalLabels.get(button);
    if (original !== undefined) {
      button.textContent = original;
      originalLabels.delete(button);
    }
    button.classList.remove('pending');
    button.removeAttribute('aria-busy');
    button.disabled = pendingAction !== undefined || otherBusy;
  }
}
