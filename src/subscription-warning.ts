const missingSubscriptionMarkers = [
  /No valid subscription found - attempting automatic attachment/i,
  /Skipping Red Hat subscription configuration/i,
  /REDHAT_SUBSCRIPTION_USERNAME.*REDHAT_SUBSCRIPTION_PASSWORD/i,
];

const ANSI_ESCAPE = /\u001B\[[0-?]*[ -/]*[@-~]/g;

export const missingSubscriptionWarningMessage =
  'No Red Hat subscription found. Enter your Red Hat credentials in the next prompts to attach one, or add it later in AAP under Settings → Subscription.';

export function containsMissingSubscriptionWarning(output: string): boolean {
  const normalized = output.replace(ANSI_ESCAPE, '').replace(/\s+/g, ' ');
  return missingSubscriptionMarkers.every(marker => marker.test(normalized));
}
