import { apiRequest, requestResponse } from "@/api";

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

export const spaceApi = {
  listFloors: (): Promise<SpaceMapFloorListEnvelope> =>
    apiRequest<SpaceMapFloorListEnvelope>("/space-map/floors"),
  getFloor: (floorId: string): Promise<SpaceMapFloorEnvelope> =>
    apiRequest<SpaceMapFloorEnvelope>(
      `/space-map/floors/${encodeURIComponent(floorId)}`,
    ),
  recordActivity: async (): Promise<void> => {
    await requestResponse("/space-map/activity", { method: "POST" });
  },
};
