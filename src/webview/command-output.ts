export interface CommandOutputDetails {
  open: boolean;
}

export class CommandOutputVisibility {
  private openedForCurrentCommand = false;

  constructor(private readonly details: CommandOutputDetails | null) {}

  beginCommand(): void {
    this.openedForCurrentCommand = false;
    this.reveal();
  }

  reveal(): void {
    if (this.openedForCurrentCommand) return;
    this.openedForCurrentCommand = true;
    if (this.details) this.details.open = true;
  }

  finishCommand(): void {
    this.openedForCurrentCommand = false;
  }
}
