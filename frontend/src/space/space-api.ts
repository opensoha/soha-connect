import { assistantRequest, requestResponse } from "@/api";

export type SpaceMapFloorKind = "office" | "machine_room";
export type SpaceMapPlacementKind =
  | "seat"
  | "rack"
  | "server"
  | "switch"
  | "network_device";
export type SpaceMapActivityState = "active" | "inactive" | "unknown";
export type SpaceMapShowcaseSource = "assistant_mesh" | "app_hosting";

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

export interface SpaceMapKnowledgeItem {
  id: string;
  title: string;
  summary?: string;
}

export interface SpaceMapDemo {
  id: string;
  title: string;
  accessUrl: string;
}

export interface SpaceMapSeatShowcaseEnvelope {
  skills: SpaceMapKnowledgeItem[];
  experienceCards: SpaceMapKnowledgeItem[];
  demos: SpaceMapDemo[];
  unavailableSources: SpaceMapShowcaseSource[];
}

// The desktop surface intentionally only reads the floor and seat-showcase
// routes. People and resource directories stay on the console Web surface.
export const spaceApi = {
  listFloors: (): Promise<SpaceMapFloorListEnvelope> =>
    assistantRequest<SpaceMapFloorListEnvelope>("/space-map/floors"),
  getFloor: (floorId: string): Promise<SpaceMapFloorEnvelope> =>
    assistantRequest<SpaceMapFloorEnvelope>(
      `/space-map/floors/${encodeURIComponent(floorId)}`,
    ),
  getSeatShowcase: (
    floorId: string,
    seatId: string,
  ): Promise<SpaceMapSeatShowcaseEnvelope> =>
    assistantRequest<SpaceMapSeatShowcaseEnvelope>(
      `/space-map/floors/${encodeURIComponent(floorId)}/seats/${encodeURIComponent(seatId)}/showcase`,
    ),
  recordActivity: async (): Promise<void> => {
    await requestResponse("/space-map/activity", { method: "POST" });
  },
};
