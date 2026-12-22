export interface SubscriptionButton {
  textContent: string | null;
  disabled: boolean;
}

export const ADD_SUBSCRIPTION_LABEL = 'Add Red Hat subscription';
export const ADD_SUBSCRIPTION_PENDING_LABEL = 'Adding subscription...';

export function beginAddSubscription(button: SubscriptionButton): void {
  button.disabled = true;
  button.textContent = ADD_SUBSCRIPTION_PENDING_LABEL;
}

/** Restores the button after the attach finishes (success, skip, cancel or failure). */
export function finishAddSubscription(button: SubscriptionButton): void {
  button.disabled = false;
  button.textContent = ADD_SUBSCRIPTION_LABEL;
}

/** Message types (and actions) that mean the attach request is over. */
export function endsAddSubscription(message: { type: string; action?: string }): boolean {
  return message.type === 'attach-subscription-finished'
    || (message.type === 'command-error' && message.action === 'attach-subscription');
}
