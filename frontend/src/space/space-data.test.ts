import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spaceEn, spaceZh } from "@/i18n/space-i18n";
import { resolveSpaceBlueprint2D } from "./space-blueprints";
import { spaceApi } from "./space-api";
import { runWithConcurrency } from "./use-space-people-index";
import {
  SPACE_ACTIVITY_THROTTLE_MS,
  useSpaceActivityBeacon,
} from "./use-space-activity-beacon";
import {
  clearSpaceReturnContext,
  consumeSpaceReturnContext,
  isSafeReturnPath,
  peekSpaceReturnContext,
  saveSpaceReturnContext,
} from "./space-return-context";

const apiMocks = vi.hoisted(() => ({
  assistantRequest: vi.fn(),
  requestResponse: vi.fn(),
  invalidateServerRequests: vi.fn(),
  setAccessToken: vi.fn(),
}));

vi.mock("@/api", () => apiMocks);

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.assistantRequest.mockResolvedValue({});
  apiMocks.requestResponse.mockResolvedValue(undefined);
  clearSpaceReturnContext();
});

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => {
      mountedRoot!.unmount();
    });
    mountedRoot = null;
  }
  mountedContainer?.remove();
  mountedContainer = null;
  vi.restoreAllMocks();
});

describe("spaceApi", () => {
  it("uses the approved floor and activity routes with encoded identifiers", async () => {
    await spaceApi.listFloors();
    await spaceApi.getFloor("12f / west");
    await spaceApi.getSeatShowcase("12f / west", "seat 1");
    await spaceApi.recordActivity();

    expect(apiMocks.assistantRequest.mock.calls).toEqual([
      ["/space-map/floors"],
      ["/space-map/floors/12f%20%2F%20west"],
      ["/space-map/floors/12f%20%2F%20west/seats/seat%201/showcase"],
    ]);
    expect(apiMocks.requestResponse).toHaveBeenCalledWith(
      "/space-map/activity",
      { method: "POST" },
    );
  });

  it("never requests people or resource directories", async () => {
    await spaceApi.listFloors();
    await spaceApi.getFloor("1f");
    await spaceApi.getSeatShowcase("1f", "seat-1");
    await spaceApi.recordActivity();

    const requestedPaths = [
      ...apiMocks.assistantRequest.mock.calls.map(([path]) => path as string),
      ...apiMocks.requestResponse.mock.calls.map(([path]) => path as string),
    ];
    expect(requestedPaths).toEqual([
      "/space-map/floors",
      "/space-map/floors/1f",
      "/space-map/floors/1f/seats/seat-1/showcase",
      "/space-map/activity",
    ]);
    for (const path of requestedPaths) {
      expect(path).not.toMatch(/\/space-map\/(?:people|resources)(?:\/|$)/);
    }
  });
});

describe("runWithConcurrency", () => {
  it("keeps at most three workers in flight and preserves input order", async () => {
    let active = 0;
    let peak = 0;
    const settled = await runWithConcurrency(
      [1, 2, 3, 4, 5, 6, 7, 8],
      3,
      async (item) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, item % 3));
        active -= 1;
        if (item === 4) throw new Error("floor failed");
        return item * 10;
      },
    );

    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(settled).toHaveLength(8);
    expect(settled[0]).toEqual({ status: "fulfilled", value: 10 });
    expect(settled[3]).toMatchObject({ status: "rejected" });
    expect(settled[7]).toEqual({ status: "fulfilled", value: 80 });
  });

  it("treats non-positive limits as a single worker and returns [] for no items", async () => {
    let active = 0;
    let peak = 0;
    const settled = await runWithConcurrency([1, 2, 3], 0, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 0));
      active -= 1;
      return item;
    });

    expect(peak).toBe(1);
    expect(settled.map((result) => result.status)).toEqual([
      "fulfilled",
      "fulfilled",
      "fulfilled",
    ]);
    await expect(
      runWithConcurrency([], 3, async () => 1),
    ).resolves.toEqual([]);
  });
});

describe("resolveSpaceBlueprint2D", () => {
  it("resolves each HQ preset when the id and dimensions match", () => {
    const floor1 = resolveSpaceBlueprint2D({
      id: "1f",
      width: 36,
      depth: 24,
    });
    expect(floor1?.floorKey).toBe("1f");
    expect(floor1?.zones.some((zone) => zone.id === "1f-elevator")).toBe(true);

    const floor2 = resolveSpaceBlueprint2D({
      id: "floor-2",
      width: 36,
      depth: 24,
    });
    expect(floor2?.floorKey).toBe("2f");

    const floor3 = resolveSpaceBlueprint2D({
      id: "3f",
      width: 36,
      depth: 24,
    });
    expect(floor3?.floorKey).toBe("3f");

    const floor12 = resolveSpaceBlueprint2D({
      id: "floor-12",
      width: 56,
      depth: 42,
    });
    expect(floor12?.floorKey).toBe("12f");
    expect(floor12?.perimeter).toHaveLength(22);
    expect(floor12?.zones.some((zone) => zone.id === "12f-south-hall")).toBe(
      true,
    );
  });

  it("rejects custom floors instead of falling back to the 1F blueprint", () => {
    expect(
      resolveSpaceBlueprint2D({
        id: "custom-enterprise",
        width: 36,
        depth: 24,
      }),
    ).toBeNull();
    expect(
      resolveSpaceBlueprint2D({
        id: "hq-floor-7",
        width: 56,
        depth: 42,
      }),
    ).toBeNull();
    expect(
      resolveSpaceBlueprint2D({ id: "12f", width: 49, depth: 42 }),
    ).toBeNull();
    expect(
      resolveSpaceBlueprint2D({ id: "floor-12", width: 56, depth: 35 }),
    ).toBeNull();
    expect(
      resolveSpaceBlueprint2D({ id: "1f", width: 50, depth: 24 }),
    ).toBeNull();
    expect(
      resolveSpaceBlueprint2D({ id: "floor-1", width: 29, depth: 19 }),
    ).toBeNull();
  });
});

function BeaconHarness({ enabled }: { enabled: boolean }) {
  useSpaceActivityBeacon(enabled);
  return null;
}

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

async function mountBeacon(enabled: boolean): Promise<void> {
  mountedContainer = document.createElement("div");
  document.body.append(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  await act(async () => {
    mountedRoot!.render(createElement(BeaconHarness, { enabled }));
  });
}

async function dispatchWindowEvent(
  type: "keydown" | "pointerdown",
): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event(type));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("useSpaceActivityBeacon", () => {
  it("reports at most once per throttle window and skips hidden or unfocused windows", async () => {
    const base = 1_700_000_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(base);
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const record = vi
      .spyOn(spaceApi, "recordActivity")
      .mockResolvedValue(undefined);

    await mountBeacon(true);
    await dispatchWindowEvent("keydown");
    expect(record).toHaveBeenCalledTimes(1);

    now.mockReturnValue(base + SPACE_ACTIVITY_THROTTLE_MS - 1);
    await dispatchWindowEvent("pointerdown");
    expect(record).toHaveBeenCalledTimes(1);

    now.mockReturnValue(base + SPACE_ACTIVITY_THROTTLE_MS);
    await dispatchWindowEvent("pointerdown");
    expect(record).toHaveBeenCalledTimes(2);

    visibility.mockReturnValue("hidden");
    now.mockReturnValue(base + SPACE_ACTIVITY_THROTTLE_MS * 2);
    await dispatchWindowEvent("keydown");
    expect(record).toHaveBeenCalledTimes(2);

    visibility.mockReturnValue("visible");
    focus.mockReturnValue(false);
    now.mockReturnValue(base + SPACE_ACTIVITY_THROTTLE_MS * 3);
    await dispatchWindowEvent("keydown");
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("does not subscribe when disabled", async () => {
    const record = vi
      .spyOn(spaceApi, "recordActivity")
      .mockResolvedValue(undefined);

    await mountBeacon(false);
    await dispatchWindowEvent("keydown");
    await dispatchWindowEvent("pointerdown");
    expect(record).not.toHaveBeenCalled();
  });
});

describe("space-return-context", () => {
  it("round-trips a context and consumes it exactly once", () => {
    const context = {
      fromPath: "/portal/apps",
      label: "返回应用",
      scrollTop: 120,
      meta: { source: "portal" },
    };
    saveSpaceReturnContext(context);

    expect(peekSpaceReturnContext()).toEqual(context);
    expect(peekSpaceReturnContext()).toEqual(context);
    expect(consumeSpaceReturnContext()).toEqual(context);
    expect(peekSpaceReturnContext()).toBeNull();
  });

  it("validates return paths", () => {
    expect(isSafeReturnPath("/")).toBe(true);
    expect(isSafeReturnPath("/home?tab=colleague_works")).toBe(true);
    expect(isSafeReturnPath("/portal")).toBe(true);
    expect(isSafeReturnPath("/portal/apps/42?tab=activity")).toBe(true);
    expect(isSafeReturnPath("/inbox")).toBe(true);
    expect(isSafeReturnPath("/assistant/threads/1")).toBe(true);

    expect(isSafeReturnPath("portal/apps")).toBe(false);
    expect(isSafeReturnPath("https://evil.example/portal")).toBe(false);
    expect(isSafeReturnPath("//evil.example/portal")).toBe(false);
    expect(isSafeReturnPath("/portal//apps")).toBe(false);
    expect(isSafeReturnPath("/portalx")).toBe(false);
    expect(isSafeReturnPath("/other")).toBe(false);
    expect(isSafeReturnPath("/portal/\napps")).toBe(false);
    expect(isSafeReturnPath("")).toBe(false);
  });

  it("rejects unsafe contexts and keeps a memory fallback when storage throws", () => {
    saveSpaceReturnContext({ fromPath: "https://evil.example", label: "Evil" });
    expect(peekSpaceReturnContext()).toBeNull();

    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("quota exceeded");
      });
    saveSpaceReturnContext({ fromPath: "/inbox", label: "Inbox" });
    expect(peekSpaceReturnContext()).toEqual({
      fromPath: "/inbox",
      label: "Inbox",
    });
    setItem.mockRestore();

    clearSpaceReturnContext();
    expect(peekSpaceReturnContext()).toBeNull();
  });
});

describe("space i18n", () => {
  it("keeps bilingual keys aligned and activity wording exact", () => {
    expect(Object.keys(spaceEn).sort()).toEqual(Object.keys(spaceZh).sort());
    expect(spaceZh.activityActive).toBe("最近 5 分钟在 Soha 活跃");
    expect(spaceEn.activityActive).toBe("Active in Soha within 5 min");

    const forbiddenTerms = ["在岗", "到岗", "在线"];
    for (const value of Object.values(spaceZh)) {
      for (const term of forbiddenTerms) {
        expect(value.includes(term)).toBe(false);
      }
    }
  });
});
