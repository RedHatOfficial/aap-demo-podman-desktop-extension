import type { AapDemoStatus } from '../status-parser';

export function shouldShowFixSsl(status: AapDemoStatus, supportsTrustCa: boolean): boolean {
  return supportsTrustCa && status.cluster.state === 'running'
    && status.ingressCaTrust !== undefined
    && status.ingressCaTrust !== 'trusted';
}
