import { ApiError, rawApiRequest, requestResponse } from "@/api";

export type SpaceMapFloorKind = "office" | "machine_room";
export type SpaceMapPlacementKind =
  | "seat"
  | "rack"
  | "server"
  | "switch"
  | "network_device";
export type SpaceMapActivityState = "active" | "inactive" | "unknown";

export interface SpaceMapFloorSummary {
  id: string;
  name: string;
  kind: SpaceMapFloorKind;
  version: number;
}

export interface SpaceMapFloorListEnvelope {
  floors: SpaceMapFloorSummary[];
  canManage: boolean;
  canViewMachineRoom: boolean;
}

export interface SpaceMapPerson {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  activity: SpaceMapActivityState;
}

export interface SpaceMapPlacement {
  id: string;
  label: string;
  kind: SpaceMapPlacementKind;
  x: number;
  y: number;
  userId?: string;
  rackId?: string;
  rackUnits?: number;
  startUnit?: number;
  unitHeight?: number;
  resourceKind?: "docker_host" | "nas_binding";
  resourceId?: string;
  resourceStatus?: string;
  resourceHref?: string;
}

export interface SpaceMapFloor {
  id: string;
  name: string;
  kind: SpaceMapFloorKind;
  version: number;
  width: number;
  depth: number;
  placements: SpaceMapPlacement[];
  people: SpaceMapPerson[];
}

export interface SpaceMapFloorEnvelope {
  item: SpaceMapFloor;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function contractError(): ApiError {
  return new ApiError(
    0,
    "response_contract_mismatch",
    "Invalid Soha server response",
  );
}

function unwrapEnvelope(payload: unknown): Record<string, unknown> {
  if (!isRecord(payload)) throw contractError();
  if (isRecord(payload.data)) return payload.data;
  return payload;
}

function parseFloor(raw: unknown): SpaceMapFloor {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.name !== "string" ||
    typeof raw.kind !== "string"
  ) {
    throw contractError();
  }
  return {
    ...(raw as unknown as SpaceMapFloor),
    placements: Array.isArray(raw.placements) ? (raw.placements as SpaceMapPlacement[]) : [],
    people: Array.isArray(raw.people) ? (raw.people as SpaceMapPerson[]) : [],
  };
}

export const spaceApi = {
  listFloors: async (): Promise<SpaceMapFloorListEnvelope> => {
    const obj = unwrapEnvelope(await rawApiRequest<unknown>("/space-map/floors"));
    if (!Array.isArray(obj.floors)) throw contractError();
    return {
      floors: obj.floors as SpaceMapFloorSummary[],
      canManage: Boolean(obj.canManage),
      canViewMachineRoom: Boolean(obj.canViewMachineRoom),
    };
  },
  getFloor: async (floorId: string): Promise<SpaceMapFloorEnvelope> => {
    const obj = unwrapEnvelope(
      await rawApiRequest<unknown>(
        `/space-map/floors/${encodeURIComponent(floorId)}`,
      ),
    );
    return { item: parseFloor(obj.item) };
  },
  recordActivity: async (): Promise<void> => {
    await requestResponse("/space-map/activity", { method: "POST" });
  },
};
