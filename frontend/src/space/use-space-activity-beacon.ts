import { useEffect, useRef } from "react";
import { spaceApi } from "./space-api";

export const SPACE_ACTIVITY_THROTTLE_MS = 60_000;

// Reports user presence at most once per throttle window while the Soha window
// is focused and visible. Activity is advisory: transport failures stay silent
// and never surface in the UI.
export function useSpaceActivityBeacon(enabled: boolean): void {
  const lastReportedAtRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;

    const reportActivity = (): void => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) {
        return;
      }
      if (inFlightRef.current) return;
      const now = Date.now();
      const lastReportedAt = lastReportedAtRef.current;
      if (
        lastReportedAt !== null &&
        now - lastReportedAt < SPACE_ACTIVITY_THROTTLE_MS
      ) {
        return;
      }
      lastReportedAtRef.current = now;
      inFlightRef.current = true;
      void spaceApi
        .recordActivity()
        .catch(() => undefined)
        .finally(() => {
          inFlightRef.current = false;
        });
    };

    window.addEventListener("pointerdown", reportActivity, {
      capture: true,
      passive: true,
    });
    window.addEventListener("keydown", reportActivity, { capture: true });

    return () => {
      window.removeEventListener("pointerdown", reportActivity, {
        capture: true,
      });
      window.removeEventListener("keydown", reportActivity, {
        capture: true,
      });
    };
  }, [enabled]);
}
