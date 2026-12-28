import { useSyncExternalStore } from "react";

import type { UnitSystem } from "./extract-recipe";

/**
 * Which measures an import should be saved in, remembered on this device.
 *
 * Read during render with `useSyncExternalStore`, as `CookingView` reads its
 * place in a recipe: the server has no storage, so it answers US, and nothing
 * is mirrored into storage by an effect. The only write is the handler that
 * changes it.
 */
const KEY = "import-units";
const EVENT = "import-units-changed";

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * The saved choice, read now. Handlers use this rather than the hook's value:
 * effects that run on the first commit after hydration (a link or file handed
 * over by the share sheet) close over the server's "US", and a stale "US"
 * would convert a card for somebody who chose to keep it as written - for good.
 */
export function readImportUnits(): UnitSystem {
  try {
    return window.localStorage.getItem(KEY) === "AS_WRITTEN"
      ? "AS_WRITTEN"
      : "US";
  } catch {
    // Private browsing, or storage disabled: the default.
    return "US";
  }
}

export function useImportUnits(): [UnitSystem, (next: UnitSystem) => void] {
  const units = useSyncExternalStore(
    subscribe,
    readImportUnits,
    () => "US" as const,
  );

  function setUnits(next: UnitSystem) {
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      // The choice still applies to this import, through the caller's state.
    }
    window.dispatchEvent(new Event(EVENT));
  }

  return [units, setUnits];
}
