import { describe, expect, it } from 'vitest';
import {
  ADD_SUBSCRIPTION_LABEL,
  beginAddSubscription,
  endsAddSubscription,
  finishAddSubscription,
} from '../src/webview/subscription-ui';

describe('add subscription button', () => {
  it('disables while pending and restores label and state when finished', () => {
    const button = { textContent: ADD_SUBSCRIPTION_LABEL, disabled: false };
    beginAddSubscription(button);
    expect(button).toEqual({ textContent: 'Adding subscription...', disabled: true });
    finishAddSubscription(button);
    expect(button).toEqual({ textContent: ADD_SUBSCRIPTION_LABEL, disabled: false });
  });

  it('ends on the finished message and on attach errors only', () => {
    expect(endsAddSubscription({ type: 'attach-subscription-finished' })).toBe(true);
    expect(endsAddSubscription({ type: 'command-error', action: 'attach-subscription' })).toBe(true);
    expect(endsAddSubscription({ type: 'command-error', action: 'deploy' })).toBe(false);
    expect(endsAddSubscription({ type: 'status' })).toBe(false);
  });
});
