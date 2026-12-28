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

function read(): UnitSystem {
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
  const units = useSyncExternalStore(subscribe, read, () => "US" as const);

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
