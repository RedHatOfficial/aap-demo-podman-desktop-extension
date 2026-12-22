export const EDA_PLAYGROUND_PYTHON_PORT_ISSUE =
  'https://github.com/RedHatOfficial/aap-demo/issues/443';
export const PRODUCT_DEMOS_PYTHON_PORT_ISSUE =
  'https://github.com/RedHatOfficial/aap-demo/issues/442';

// The rc5 wheel ships the native Product Demos installers. Keep older
// checkouts and unrecognized versions on the conservative Windows path.
function hasNativeProductDemos(version: string): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:rc(\d+))?(?:\+[^\s]+)?$/.exec(version.trim());
  if (!match) return false;
  const [, major, minor, patch, rc] = match;
  if (Number(major) !== 2) return Number(major) > 2;
  return Number(minor) > 0 || Number(patch) > 0 || !rc || Number(rc) >= 5;
}

export function getAddonUnsupportedMessage(
  addon: string,
  platform: NodeJS.Platform,
  version = 'unknown',
): string | undefined {
  if (platform !== 'win32') return undefined;

  const normalizedAddon = addon.toLowerCase();
  if (normalizedAddon === 'eda-playground') {
    return `The eda-playground add-on is unavailable in the Windows extension until its Python port is complete. Track it at ${EDA_PLAYGROUND_PYTHON_PORT_ISSUE}.`;
  }
  if (normalizedAddon === 'apme-eap' || normalizedAddon === 'amce') {
    return 'AMCE requires an Ansible control node. Enable it from macOS or Linux.';
  }
  if (normalizedAddon === 'product-demos'
    || normalizedAddon.startsWith('product-demos-')
    || normalizedAddon.startsWith('product-demo-')) {
    if (hasNativeProductDemos(version)) return undefined;
    return `The ${normalizedAddon} add-on requires aap-demo 2.0.0rc5 or later on Windows. Track it at ${PRODUCT_DEMOS_PYTHON_PORT_ISSUE}.`;
  }
  return undefined;
}

export function filterAddonsForPlatform<T extends { name: string }>(
  addons: T[],
  platform: NodeJS.Platform,
  version = 'unknown',
): T[] {
  return addons.filter(addon => getAddonUnsupportedMessage(addon.name, platform, version) === undefined);
}
