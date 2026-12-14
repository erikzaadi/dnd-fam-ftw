// Prefixes every console line with an ISO time. Installed once at startup, so call
// sites and the CLI (whose --json output must stay clean) are untouched.
export function installLogTimestamps(target: Pick<Console, 'log' | 'info' | 'warn' | 'error' | 'debug'> = console): void {
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const original = target[method].bind(target);
    target[method] = (...args: unknown[]) => {
      const time = new Date().toISOString();
      // Joined to a leading string, so %s-style format strings keep working.
      if (typeof args[0] === 'string') {
        original(`${time} ${args[0]}`, ...args.slice(1));
      } else {
        original(time, ...args);
      }
    };
  }
}
