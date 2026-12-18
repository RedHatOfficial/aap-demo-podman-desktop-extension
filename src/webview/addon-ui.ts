export type AddonToggleState = 'enabled' | 'disabled' | 'unknown';
export type AddonToggleAction = 'enable' | 'disable';

export interface AddonTogglePresentation {
  className: string;
  action: AddonToggleAction;
  label: string;
  ariaLabel: string;
}

export function sortAddons<T extends { name: string }>(addons: T[]): T[] {
  return [...addons].sort((left, right) => left.name.localeCompare(right.name));
}

const HIDDEN_ADDONS = new Set(['local-cache', 'product-demo-satellite']);

export function renderableAddons<T extends { name: string }>(addons: T[]): T[] {
  return sortAddons(addons).filter(addon => !HIDDEN_ADDONS.has(addon.name));
}

const ADDON_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/i;

/** Same rule the host applies to add-on names in batch requests. */
export function isValidAddonName(name: string): boolean {
  return ADDON_NAME_PATTERN.test(name);
}

export function getAddonsToDeploy(addons: Array<{ name: string; state: AddonToggleState }>): string[] {
  return renderableAddons(addons)
    .filter(addon => addon.state === 'disabled' && isValidAddonName(addon.name))
    .map(addon => addon.name);
}

function addonDisplayName(name: string): string {
  if (name === 'portal') return 'portal (Helm)';
  if (name === 'portal-operator') return 'portal operator (amd64 only)';
  return name;
}

export function getAddonTogglePresentation(
  name: string,
  state: AddonToggleState,
): AddonTogglePresentation | undefined {
  const displayName = addonDisplayName(name);
  if (state === 'enabled') {
    return {
      className: 'addon-toggle enabled',
      action: 'disable',
      label: displayName,
      ariaLabel: `Disable ${displayName}`,
    };
  }
  if (state === 'disabled') {
    return {
      className: 'addon-toggle disabled',
      action: 'enable',
      label: displayName,
      ariaLabel: `Enable ${displayName}`,
    };
  }
  return undefined;
}

export function getAddonTogglePresentationAfterAction(
  name: string,
  action: AddonToggleAction,
): AddonTogglePresentation {
  return getAddonTogglePresentation(name, action === 'disable' ? 'disabled' : 'enabled')!;
}

export function getAddonToggleStateForRender(
  name: string,
  reportedState: AddonToggleState,
  pendingStates: ReadonlyMap<string, AddonToggleState>,
): AddonToggleState {
  return pendingStates.get(name) ?? reportedState;
}

export function isAddonPending(
  name: string,
  pendingAddons: ReadonlySet<string>,
  batchAddons: ReadonlySet<string>,
): boolean {
  return pendingAddons.has(name) || batchAddons.has(name);
}

export function getPendingAddonPresentation(name: string): AddonTogglePresentation {
  const displayName = addonDisplayName(name);
  return {
    className: 'addon-toggle pending',
    action: 'enable',
    label: `\u23F3 ${displayName}`,
    ariaLabel: `${displayName} is busy`,
  };
}
