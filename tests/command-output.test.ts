import { describe, expect, it } from 'vitest';
import { CommandOutputVisibility } from '../src/webview/command-output';

describe('CommandOutputVisibility', () => {
  it('opens once for a command and respects a manual collapse until the next command', () => {
    const details = { open: false };
    const visibility = new CommandOutputVisibility(details);

    visibility.beginCommand();
    expect(details.open).toBe(true);

    details.open = false;
    visibility.reveal();
    expect(details.open).toBe(false);

    visibility.finishCommand();
    visibility.reveal();
    expect(details.open).toBe(true);
  });
});
