export const EDA_PLAYGROUND_PYTHON_PORT_ISSUE =
  'https://github.com/RedHatOfficial/aap-demo/issues/443';

export function getAddonUnsupportedMessage(
  addon: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== 'win32' || addon.toLowerCase() !== 'eda-playground') return undefined;
  return `The eda-playground add-on is unavailable in the Windows extension until its Python port is complete. Track it at ${EDA_PLAYGROUND_PYTHON_PORT_ISSUE}.`;
}

export function filterAddonsForPlatform<T extends { name: string }>(
  addons: T[],
  platform: NodeJS.Platform,
): T[] {
  return addons.filter(addon => getAddonUnsupportedMessage(addon.name, platform) === undefined);
}
