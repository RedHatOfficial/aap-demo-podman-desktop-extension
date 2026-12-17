import { describe, expect, it } from 'vitest';
import {
  SKIPPED_CLI_LOGIN,
  SKIPPED_NOT_SAVED,
  runSubscriptionAttachFlow,
  type SubscriptionFlowDependencies,
} from '../src/subscription-flow';

function makeDeps(overrides: Partial<SubscriptionFlowDependencies<string>> & { saved?: string[] } = {}) {
  const offers: Array<{ replaceExisting: boolean; failure?: string }> = [];
  const attached: string[] = [];
  const saved = [...(overrides.saved ?? [])];
  const deps: SubscriptionFlowDependencies<string> = {
    explicit: false,
    loadSaved: async () => saved[0],
    attachWith: async credentials => { attached.push(credentials); return `attached with ${credentials}`; },
    offerCredentials: async options => { offers.push(options); return false; },
    hasCliSavedLogin: async () => false,
    formatError: error => (error as Error).message,
    ...overrides,
  };
  return { deps, offers, attached, saved };
}

describe('runSubscriptionAttachFlow', () => {
  it('attaches with saved credentials without prompting', async () => {
    const { deps, offers, attached } = makeDeps({ saved: ['good'] });
    await expect(runSubscriptionAttachFlow(deps)).resolves.toBe('attached with good');
    expect(attached).toEqual(['good']);
    expect(offers).toEqual([]);
  });

  it('offers replacement when saved credentials fail and retries with the new ones', async () => {
    const { deps, offers, attached, saved } = makeDeps({
      saved: ['bad'],
      attachWith: async credentials => {
        if (credentials === 'bad') throw new Error('401 invalid password');
        return `attached with ${credentials}`;
      },
    });
    deps.offerCredentials = async options => {
      offers.push(options);
      saved[0] = 'fresh';
      return true;
    };
    await expect(runSubscriptionAttachFlow(deps)).resolves.toBe('attached with fresh');
    expect(offers).toEqual([{ replaceExisting: true, failure: '401 invalid password' }]);
    expect(attached).toEqual([]);
  });

  it('rethrows the original failure when the user declines to replace credentials', async () => {
    const { deps, offers } = makeDeps({
      saved: ['bad'],
      attachWith: async () => { throw new Error('401 invalid password'); },
    });
    await expect(runSubscriptionAttachFlow(deps)).rejects.toThrow('401 invalid password');
    expect(offers).toHaveLength(1);
    expect(offers[0]?.replaceExisting).toBe(true);
  });

  it('asks for credentials when none are saved and attaches with what was entered', async () => {
    const { deps, saved } = makeDeps({ explicit: true });
    deps.offerCredentials = async options => {
      expect(options.replaceExisting).toBe(false);
      saved[0] = 'entered';
      return true;
    };
    await expect(runSubscriptionAttachFlow(deps)).resolves.toBe('attached with entered');
  });

  it('reports a skipped result when the prompt is cancelled', async () => {
    const { deps } = makeDeps({ explicit: true });
    const message = await runSubscriptionAttachFlow(deps);
    expect(message).toBe(SKIPPED_NOT_SAVED);
    expect(message).toContain('attachment skipped');
  });

  it('does not treat a CLI-only saved login as success after a deploy', async () => {
    const { deps, offers } = makeDeps({ hasCliSavedLogin: async () => true });
    const message = await runSubscriptionAttachFlow(deps);
    expect(message).toBe(SKIPPED_CLI_LOGIN);
    expect(message).toContain('attachment skipped');
    expect(offers).toEqual([]);
  });

  it('still prompts on an explicit request even when the CLI has a saved login', async () => {
    const { deps, offers } = makeDeps({ explicit: true, hasCliSavedLogin: async () => true });
    await runSubscriptionAttachFlow(deps);
    expect(offers).toEqual([{ replaceExisting: false }]);
  });
});
