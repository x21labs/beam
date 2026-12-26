// Beam AI sends its argument on mount. Consume it at worker readiness, so
// an interrupted load can retry but a remount cannot repeat a model request.
export function oneShotArgument(value: string | null) {
  return () => {
    const argument = value;
    value = null;
    return argument;
  };
}

export type LaunchArgument = string | null | ReturnType<typeof oneShotArgument>;

const hiddenTimeoutMs = 10_000;

export function createLauncherReset(reset: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline = 0;

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }

  function expire() {
    cancel();
    reset();
  }

  return {
    hide() {
      if (timer !== undefined) return;
      deadline = Date.now() + hiddenTimeoutMs;
      timer = setTimeout(expire, hiddenTimeoutMs);
    },
    show() {
      // Sleep and background webview throttling can delay the timer past summon.
      if (timer !== undefined && Date.now() >= deadline) expire();
      else cancel();
    },
    cancel,
  };
}

// Keep only the search identity and explicit choice, never a stale row,
// list position, or command version. Consume the request at most once.
export class PendingOpen<Search> {
  private intent?: { search: Search; selection: string | null };
  private clicked?: { search: Search; id: string };

  private generation = 0;

  // Keep cancellation effective after Enter has handed the command to native code.
  beginCommand() {
    this.cancel();
    const generation = this.generation;
    return () => this.generation === generation;
  }

  queue(search: Search, selection: string | null) {
    this.clicked = undefined;
    this.intent = { search, selection };
  }

  // The initial highlight and keyboard navigation don't count as a first click.
  click(search: Search, id: string) {
    const open = this.clicked?.search === search && this.clicked?.id === id;
    this.cancel();
    if (!open) this.clicked = { search, id };
    return open;
  }

  cancel() {
    this.generation++;
    this.intent = undefined;
    this.clicked = undefined;
  }

  take(search: Search, highlightedId?: string) {
    if (this.clicked && (this.clicked.search !== search || this.clicked.id !== highlightedId)) {
      this.clicked = undefined;
    }
    const intent = this.intent;
    this.intent = undefined;
    return !!intent && intent.search === search && highlightedId !== undefined &&
      (intent.selection === null || intent.selection === highlightedId);
  }
}
