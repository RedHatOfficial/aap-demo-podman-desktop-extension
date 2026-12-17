import type { AapDemoStatus } from '../status-parser';

export const AAP_NOT_DEPLOYED_MESSAGE = 'AAP not deployed \u2014 click Deploy AAP';
export const AAP_REQUIRED_HINT = 'Deploy AAP first: add-ons require a running AAP deployment.';

/** True only when the cluster is running and the CLI positively reported no AAP deployment. */
export function isAapNotDeployed(status: Pick<AapDemoStatus, 'cluster' | 'aapDeployed'>): boolean {
  return status.cluster.state === 'running' && status.aapDeployed === false;
}

/** Message for the secondary status line, or undefined when nothing should be shown. */
export function aapNotDeployedMessage(status: Pick<AapDemoStatus, 'cluster' | 'aapDeployed'>): string | undefined {
  return isAapNotDeployed(status) ? AAP_NOT_DEPLOYED_MESSAGE : undefined;
}

/** Tooltip for add-on controls that are disabled because AAP is not deployed. */
export function addonBlockedTitle(status: Pick<AapDemoStatus, 'cluster' | 'aapDeployed'>): string | undefined {
  return isAapNotDeployed(status) ? AAP_REQUIRED_HINT : undefined;
}
