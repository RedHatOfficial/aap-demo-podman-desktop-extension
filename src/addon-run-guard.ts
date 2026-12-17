/**
 * Lifecycle actions that mutate the cluster and must never overlap with each
 * other or with add-on runs. `status` and `diagnose` are read-only and never
 * take the lock (status also runs nested inside deploy/start flows).
 */
export const LIFECYCLE_ACTIONS: ReadonlySet<string> = new Set([
  'create',
  'start',
  'deploy',
  'stop',
  'destroy',
  'repair',
  'idle',
  'trust-ca',
]);

export function isLifecycleAction(action: string): boolean {
  return LIFECYCLE_ACTIONS.has(action);
}

export interface HostBusyState {
  lifecycleAction?: string;
  addons: string[];
  batchActive: boolean;
}

/** Host-side guard so lifecycle actions, add-on runs and batches never overlap. */
export class AddonRunGuard {
  private readonly active = new Set<string>();
  private batchActive = false;
  private lifecycle: string | undefined;

  tryStartAddon(addon: string): boolean {
    if (this.lifecycle || this.batchActive || this.active.has(addon)) return false;
    this.active.add(addon);
    return true;
  }

  finishAddon(addon: string): void {
    this.active.delete(addon);
  }

  tryStartBatch(): boolean {
    if (this.lifecycle || this.batchActive || this.active.size > 0) return false;
    this.batchActive = true;
    return true;
  }

  finishBatch(): void {
    this.batchActive = false;
  }

  /** Returns false when any lifecycle action, add-on or batch is already running. */
  tryStartLifecycle(action: string): boolean {
    if (this.lifecycle || this.batchActive || this.active.size > 0) return false;
    this.lifecycle = action;
    return true;
  }

  finishLifecycle(): void {
    this.lifecycle = undefined;
  }

  /** Authoritative busy state, sent with every status message so the webview can self-heal. */
  busySnapshot(): HostBusyState {
    return {
      lifecycleAction: this.lifecycle,
      addons: [...this.active],
      batchActive: this.batchActive,
    };
  }

  get isBatchActive(): boolean {
    return this.batchActive;
  }

  get activeLifecycleAction(): string | undefined {
    return this.lifecycle;
  }

  get isAddonActive(): boolean {
    return this.batchActive || this.active.size > 0;
  }

  /**
   * Runs `task` under the lifecycle lock. Non-lifecycle actions (status) run
   * unlocked. Returns `{ ran: false }` without invoking `task` when busy. The
   * lock is always released in `finally`, even if `task` throws.
   */
  async runLifecycle<T>(
    action: string,
    task: () => Promise<T>,
  ): Promise<{ ran: true; value: T } | { ran: false }> {
    if (!isLifecycleAction(action)) return { ran: true, value: await task() };
    if (!this.tryStartLifecycle(action)) return { ran: false };
    try {
      return { ran: true, value: await task() };
    } finally {
      this.finishLifecycle();
    }
  }
}
