export const SKIPPED_NOT_SAVED = 'Red Hat subscription attachment skipped because credentials were not saved.';
export const SKIPPED_CLI_LOGIN = 'Red Hat subscription attachment skipped: aap-demo has a saved Red Hat login that this extension cannot reuse. Select Add Red Hat subscription to enter credentials, or finish attaching one in AAP Settings → Subscription.';

export interface OfferCredentialsOptions {
  /** True when saved credentials exist but failed; skips the "keep existing" short-circuit. */
  replaceExisting: boolean;
  /** Why the saved credentials failed, shown to the user. */
  failure?: string;
}

export interface SubscriptionFlowDependencies<C> {
  /** True when the user explicitly asked (dashboard button) rather than a post-deploy recovery. */
  explicit: boolean;
  loadSaved(): Promise<C | undefined>;
  attachWith(credentials: C): Promise<string>;
  offerCredentials(options: OfferCredentialsOptions): Promise<boolean>;
  hasCliSavedLogin(): Promise<boolean>;
  formatError(error: unknown): string;
}

/**
 * Attaches with saved credentials, offering replacement when they fail, or
 * asks for credentials when none are saved. Skipped results always contain
 * "attachment skipped" so callers do not treat them as success.
 */
export async function runSubscriptionAttachFlow<C>(deps: SubscriptionFlowDependencies<C>): Promise<string> {
  const saved = await deps.loadSaved();
  if (!saved) {
    if (!deps.explicit && await deps.hasCliSavedLogin()) return SKIPPED_CLI_LOGIN;
    if (!await deps.offerCredentials({ replaceExisting: false })) return SKIPPED_NOT_SAVED;
    const entered = await deps.loadSaved();
    return entered ? deps.attachWith(entered) : SKIPPED_NOT_SAVED;
  }

  try {
    return await deps.attachWith(saved);
  } catch (error) {
    const offered = await deps.offerCredentials({
      replaceExisting: true,
      failure: deps.formatError(error),
    });
    if (!offered) throw error;
    const replacement = await deps.loadSaved();
    if (!replacement) throw error;
    return deps.attachWith(replacement);
  }
}
