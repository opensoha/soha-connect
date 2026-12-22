import type { SpaceMapFloor } from './space-api'
import type { HQFloorDataset } from './scene3d/office-building'

export function resolveOfficeFloorMeta(
  floor: Pick<SpaceMapFloor, 'id' | 'name' | 'width'>,
  fallbackIndex: number,
): { floorKey: HQFloorDataset['floorKey']; floorNumber: HQFloorDataset['floorNumber'] } {
  const lower = `${floor.id} ${floor.name}`.toLowerCase()
  if (lower.includes('12f') || lower.includes('floor-12') || floor.width >= 50) {
    return { floorKey: '12f', floorNumber: 12 }
  }
  if (lower.includes('3f') || lower.includes('floor-3')) return { floorKey: '3f', floorNumber: 3 }
  if (lower.includes('2f') || lower.includes('floor-2')) return { floorKey: '2f', floorNumber: 2 }
  if (lower.includes('1f') || lower.includes('floor-1')) return { floorKey: '1f', floorNumber: 1 }
  if (fallbackIndex === 1) return { floorKey: '2f', floorNumber: 2 }
  if (fallbackIndex === 2) return { floorKey: '3f', floorNumber: 3 }
  return { floorKey: '1f', floorNumber: 1 }
}

export function toBuildingFloorDataset(item: SpaceMapFloor, fallbackIndex: number): HQFloorDataset {
  const { floorKey, floorNumber } = resolveOfficeFloorMeta(item, fallbackIndex)
  const peopleMap = new Map(item.people.map((person) => [person.userId, person]))
  return {
    id: item.id,
    name: item.name,
    floorKey,
    floorNumber,
    kind: 'office',
    version: item.version,
    width: item.width,
    depth: item.depth,
    placements: item.placements.map((placement) => {
      const person = placement.userId ? peopleMap.get(placement.userId) : undefined
      return {
        id: placement.id,
        label: placement.label,
        kind: placement.kind,
        x: placement.x,
        y: placement.y,
        ...(placement.userId ? { userId: placement.userId } : {}),
        ...(person?.displayName ? { personName: person.displayName } : {}),
        ...(placement.rackId ? { rackId: placement.rackId } : {}),
        ...(placement.rackUnits !== undefined ? { rackUnits: placement.rackUnits } : {}),
        ...(placement.startUnit !== undefined ? { startUnit: placement.startUnit } : {}),
        ...(placement.unitHeight !== undefined ? { unitHeight: placement.unitHeight } : {}),
        ...(placement.userId ? { activity: person?.activity ?? 'unknown' } : {}),
      }
    }),
    people: item.people.map((person) => ({
      userId: person.userId,
      displayName: person.displayName,
      activity: person.activity,
    })),
  }
}

export function detectWebGLSupport(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof WebGLRenderingContext === 'undefined'
  ) {
    return false
  }
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}
