export const maxCredentialUsernameLength = 256;
export const maxCredentialPasswordLength = 1024;

export interface SubscriptionCredentials {
  username: string;
  password: string;
}

/** Returns an error message for invalid credentials, or undefined when valid. */
export function validateSubscriptionCredentials(username: string, password: string): string | undefined {
  if (!username.trim()) return 'A Red Hat username is required.';
  if (!password) return 'A Red Hat password is required.';
  if (username.length > maxCredentialUsernameLength) return 'The username is too long.';
  if (password.length > maxCredentialPasswordLength) return 'The password is too long.';
  return undefined;
}

export function passwordInputType(showPassword: boolean): 'text' | 'password' {
  return showPassword ? 'text' : 'password';
}

export function showPasswordLabel(showPassword: boolean): string {
  return showPassword ? 'Hide password' : 'Show password';
}

/** Cycles focus within a dialog; returns the element to focus, or undefined to let the browser decide. */
export function nextFocusIndex(count: number, current: number, backwards: boolean): number {
  if (count <= 0) return -1;
  if (current < 0) return backwards ? count - 1 : 0;
  return (current + (backwards ? count - 1 : 1)) % count;
}
