type Resetable = { reset: () => void };

const registry = new Set<Resetable>();
const beforeReset = new Set<() => void>();

export function registerStore<T extends Resetable>(s: T): T {
  registry.add(s);
  return s;
}

/**
 * Run `fn` at the start of every `resetAllStores()`, before any store is
 * cleared. For work that walks the stores (the background warm-up): it has to
 * stop first, or it would react to the stores emptying by loading them again.
 */
export function onBeforeResetAllStores(fn: () => void): void {
  beforeReset.add(fn);
}

/**
 * Reset every registered store. Called by org-switch and logout flows.
 * `authStore` and `orgStore` intentionally do NOT register themselves here —
 * those reset their own state explicitly in logout / org-switch handlers.
 */
export function resetAllStores() {
  for (const fn of beforeReset) fn();
  for (const s of registry) s.reset();
}
