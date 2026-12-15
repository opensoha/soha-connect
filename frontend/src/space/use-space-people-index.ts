import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  spaceApi,
  type SpaceMapActivityState,
  type SpaceMapFloor,
  type SpaceMapFloorSummary,
} from "./space-api";

export interface SpaceSeatIndexEntry {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  activity: SpaceMapActivityState;
  floorId: string;
  floorName: string;
  seatId: string;
  seatLabel: string;
  x: number;
  y: number;
}

interface SpaceFloorIndexData {
  floorDataById: Record<string, SpaceMapFloor>;
}

const EMPTY_FLOORS: SpaceMapFloorSummary[] = [];
const EMPTY_FLOOR_DATA: Record<string, SpaceMapFloor> = {};
const FLOOR_STALE_TIME_MS = 3 * 60_000;
const INDEX_CONCURRENCY = 3;

// Runs the worker over the items with a hard upper bound on parallel work.
// Results keep their input order and each failure is settled individually so
// one broken floor never blocks the rest of the index.
export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  if (items.length === 0) return results;

  const requested = Number.isFinite(limit)
    ? Math.floor(limit)
    : limit === Number.POSITIVE_INFINITY
      ? items.length
      : 1;
  const parallelism = Math.max(1, Math.min(requested, items.length));
  let cursor = 0;

  const run = async (): Promise<void> => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      try {
        results[index] = {
          status: "fulfilled",
          value: await worker(items[index]),
        };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };

  await Promise.all(
    Array.from({ length: parallelism }, () => run()),
  );
  return results;
}

function matchesQuery(entry: SpaceSeatIndexEntry, query: string): boolean {
  return (
    entry.displayName.toLowerCase().includes(query) ||
    entry.seatLabel.toLowerCase().includes(query) ||
    entry.userId.toLowerCase().includes(query) ||
    entry.floorName.toLowerCase().includes(query)
  );
}

function startsWithQuery(entry: SpaceSeatIndexEntry, query: string): boolean {
  return (
    entry.displayName.toLowerCase().startsWith(query) ||
    entry.seatLabel.toLowerCase().startsWith(query) ||
    entry.userId.toLowerCase().startsWith(query) ||
    entry.floorName.toLowerCase().startsWith(query)
  );
}

export function useSpacePeopleIndex(enabled: boolean) {
  const queryClient = useQueryClient();

  const floorsQuery = useQuery({
    queryKey: ["space-map", "floors"],
    queryFn: spaceApi.listFloors,
    enabled,
    staleTime: FLOOR_STALE_TIME_MS,
    retry: false,
  });

  const floors = useMemo(
    () => floorsQuery.data?.floors ?? EMPTY_FLOORS,
    [floorsQuery.data],
  );
  const officeFloors = useMemo(
    () => floors.filter((floor) => floor.kind === "office"),
    [floors],
  );
  const officeFloorKey = useMemo(
    () => officeFloors.map((floor) => floor.id).join("|"),
    [officeFloors],
  );

  const indexQuery = useQuery<SpaceFloorIndexData>({
    queryKey: ["space-map", "office-floors-index", officeFloorKey],
    enabled: enabled && officeFloors.length > 0,
    staleTime: FLOOR_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async () => {
      const settled = await runWithConcurrency(
        officeFloors,
        INDEX_CONCURRENCY,
        async (floor) => {
          const envelope = await queryClient.fetchQuery({
            queryKey: ["space-map", "floor", floor.id],
            queryFn: () => spaceApi.getFloor(floor.id),
            staleTime: FLOOR_STALE_TIME_MS,
          });
          return envelope.item;
        },
      );
      const floorDataById: Record<string, SpaceMapFloor> = {};
      for (const result of settled) {
        if (result.status === "fulfilled") {
          floorDataById[result.value.id] = result.value;
        }
      }
      return { floorDataById };
    },
  });

  const floorDataById = indexQuery.data?.floorDataById ?? EMPTY_FLOOR_DATA;

  const entries = useMemo(() => {
    const index: SpaceSeatIndexEntry[] = [];
    for (const floor of officeFloors) {
      const floorData = floorDataById[floor.id];
      if (!floorData) continue;
      const peopleById = new Map(
        floorData.people.map((person) => [person.userId, person]),
      );
      for (const placement of floorData.placements) {
        if (placement.kind !== "seat" || !placement.userId) continue;
        const person = peopleById.get(placement.userId);
        if (!person) continue;
        index.push({
          userId: person.userId,
          displayName: person.displayName,
          avatarUrl: person.avatarUrl,
          activity: person.activity,
          floorId: floorData.id,
          floorName: floorData.name || floor.name,
          seatId: placement.id,
          seatLabel: placement.label,
          x: placement.x,
          y: placement.y,
        });
      }
    }
    return index;
  }, [officeFloors, floorDataById]);

  const byUserId = useMemo(() => {
    const grouped: Record<string, SpaceSeatIndexEntry> = {};
    for (const entry of entries) {
      if (!grouped[entry.userId]) grouped[entry.userId] = entry;
    }
    return grouped;
  }, [entries]);

  const search = useCallback(
    (rawQuery: string, limit = 20): SpaceSeatIndexEntry[] => {
      const query = rawQuery.trim().toLowerCase();
      if (!query) return [];
      const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 20;
      if (max === 0) return [];
      const prefixMatches: SpaceSeatIndexEntry[] = [];
      const otherMatches: SpaceSeatIndexEntry[] = [];
      for (const entry of entries) {
        if (!matchesQuery(entry, query)) continue;
        if (startsWithQuery(entry, query)) prefixMatches.push(entry);
        else otherMatches.push(entry);
      }
      return [...prefixMatches, ...otherMatches].slice(0, max);
    },
    [entries],
  );

  const isLoading =
    floorsQuery.isLoading ||
    (officeFloors.length > 0 && indexQuery.isLoading);
  const isRefreshing =
    !isLoading && (floorsQuery.isFetching || indexQuery.isFetching);
  const loadedFloorCount = Object.keys(floorDataById).length;
  const totalOfficeFloorCount = officeFloors.length;
  const error: Error | null = floorsQuery.error ?? indexQuery.error ?? null;

  const { refetch: refetchFloors } = floorsQuery;
  const { refetch: refetchIndex } = indexQuery;
  const refetchAll = useCallback(async (): Promise<void> => {
    const floorsResult = await refetchFloors();
    const ids =
      floorsResult.data?.floors
        .filter((floor) => floor.kind === "office")
        .map((floor) => floor.id) ?? [];
    await Promise.all(
      ids.map((id) =>
        queryClient.invalidateQueries({
          queryKey: ["space-map", "floor", id],
        }),
      ),
    );
    await refetchIndex();
  }, [queryClient, refetchFloors, refetchIndex]);

  return {
    floors,
    officeFloors,
    canManage: floorsQuery.data?.canManage ?? false,
    canViewMachineRoom: floorsQuery.data?.canViewMachineRoom ?? false,
    floorDataById,
    entries,
    byUserId,
    isLoading,
    isRefreshing,
    loadedFloorCount,
    totalOfficeFloorCount,
    error,
    search,
    refetchAll,
  };
}
