import { describe, expect, it } from 'vitest';
import {
  filterAddonsForPlatform,
  getAddonUnsupportedMessage,
} from '../src/addon-platform';

describe('filterAddonsForPlatform', () => {
  const addons = [
    { name: 'eda-playground', state: 'disabled' },
    { name: 'product-demos', state: 'disabled' },
    { name: 'product-demos-base', state: 'disabled' },
    { name: 'product-demo-linux', state: 'disabled' },
    { name: 'fleet', state: 'enabled' },
  ];

  it('omits Bash-only EDA and product-demo add-ons from Windows', () => {
    expect(filterAddonsForPlatform(addons, 'win32')).toEqual([
      { name: 'fleet', state: 'enabled' },
    ]);
    expect(addons).toHaveLength(5);
  });

  it.each(['linux', 'darwin'] as const)('keeps the add-ons available on %s', platform => {
    expect(filterAddonsForPlatform(addons, platform)).toEqual(addons);
  });
});

describe('getAddonUnsupportedMessage', () => {
  it('points Windows EDA Playground users to the upstream Python port issue', () => {
    expect(getAddonUnsupportedMessage('eda-playground', 'win32')).toContain(
      'https://github.com/RedHatOfficial/aap-demo/issues/443',
    );
  });

  it.each(['product-demos', 'product-demos-base', 'product-demo-linux', 'product-demo-satellite'])(
    'points Windows %s users to the upstream Python port issue',
    addon => {
      expect(getAddonUnsupportedMessage(addon, 'win32')).toContain(
        'https://github.com/RedHatOfficial/aap-demo/issues/442',
      );
    },
  );

  it('does not report other add-ons or platforms as unsupported', () => {
    expect(getAddonUnsupportedMessage('eda-playground', 'linux')).toBeUndefined();
    expect(getAddonUnsupportedMessage('fleet', 'win32')).toBeUndefined();
    expect(getAddonUnsupportedMessage('product-demos', 'darwin')).toBeUndefined();
  });
});
