export const EDA_PLAYGROUND_PYTHON_PORT_ISSUE =
  'https://github.com/RedHatOfficial/aap-demo/issues/443';
export const PRODUCT_DEMOS_PYTHON_PORT_ISSUE =
  'https://github.com/RedHatOfficial/aap-demo/issues/442';

export function getAddonUnsupportedMessage(
  addon: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== 'win32') return undefined;

  const normalizedAddon = addon.toLowerCase();
  if (normalizedAddon === 'eda-playground') {
    return `The eda-playground add-on is unavailable in the Windows extension until its Python port is complete. Track it at ${EDA_PLAYGROUND_PYTHON_PORT_ISSUE}.`;
  }
  if (normalizedAddon === 'product-demos'
    || normalizedAddon.startsWith('product-demos-')
    || normalizedAddon.startsWith('product-demo-')) {
    return `The ${normalizedAddon} add-on is unavailable in the Windows extension until its Python port is released. Track it at ${PRODUCT_DEMOS_PYTHON_PORT_ISSUE}.`;
  }
  return undefined;
}

export function filterAddonsForPlatform<T extends { name: string }>(
  addons: T[],
  platform: NodeJS.Platform,
): T[] {
  return addons.filter(addon => getAddonUnsupportedMessage(addon.name, platform) === undefined);
}
