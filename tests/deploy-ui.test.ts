import { describe, expect, it } from 'vitest';
import {
  AAP_NOT_DEPLOYED_MESSAGE,
  AAP_REQUIRED_HINT,
  aapNotDeployedMessage,
  addonBlockedTitle,
} from '../src/webview/deploy-ui';

const running = { cluster: { state: 'running' as const } };

describe('deploy-ui', () => {
  it('flags a running cluster with no AAP deployment', () => {
    expect(aapNotDeployedMessage({ ...running, aapDeployed: false })).toBe(AAP_NOT_DEPLOYED_MESSAGE);
    expect(addonBlockedTitle({ ...running, aapDeployed: false })).toBe(AAP_REQUIRED_HINT);
  });

  it('stays silent when AAP is deployed or unknown', () => {
    expect(aapNotDeployedMessage({ ...running, aapDeployed: true })).toBeUndefined();
    expect(aapNotDeployedMessage(running)).toBeUndefined();
    expect(addonBlockedTitle({ ...running, aapDeployed: true })).toBeUndefined();
  });

  it('stays silent when the cluster is not running', () => {
    for (const state of ['stopped', 'not-running', 'unknown'] as const) {
      expect(aapNotDeployedMessage({ cluster: { state }, aapDeployed: false })).toBeUndefined();
      expect(addonBlockedTitle({ cluster: { state }, aapDeployed: false })).toBeUndefined();
    }
  });
});
