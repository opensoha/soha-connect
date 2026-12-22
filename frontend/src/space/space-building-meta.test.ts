import { describe, expect, it } from 'vitest'
import {
  detectWebGLSupport,
  resolveOfficeFloorMeta,
  toBuildingFloorDataset,
} from './space-building-meta'
import type { SpaceMapFloor } from './space-api'

describe('space-building-meta', () => {
  it('resolves floor numbers from ids, names, width, and fallback index', () => {
    expect(resolveOfficeFloorMeta({ id: 'hq-1f', name: '一楼', width: 36 }, 0)).toEqual({
      floorKey: '1f',
      floorNumber: 1,
    })
    expect(resolveOfficeFloorMeta({ id: 'custom-a', name: '2F 研发', width: 36 }, 0)).toEqual({
      floorKey: '2f',
      floorNumber: 2,
    })
    expect(resolveOfficeFloorMeta({ id: 'big', name: '大平层', width: 56 }, 0)).toEqual({
      floorKey: '12f',
      floorNumber: 12,
    })
    expect(resolveOfficeFloorMeta({ id: 'other', name: '办公区', width: 36 }, 2)).toEqual({
      floorKey: '3f',
      floorNumber: 3,
    })
  })

  it('transforms API floor into HQFloorDataset with mapped person names and activity', () => {
    const floor: SpaceMapFloor = {
      id: 'hq-2f',
      name: '2F 研发中心',
      kind: 'office',
      version: 3,
      width: 36,
      depth: 24,
      placements: [
        { id: 's1', label: 'A01', kind: 'seat', x: 5, y: 6, userId: 'u1' },
        { id: 's2', label: 'A02', kind: 'seat', x: 7, y: 6 },
      ],
      people: [{ userId: 'u1', displayName: 'Alice', activity: 'active' }],
    }

    const dataset = toBuildingFloorDataset(floor, 1)
    expect(dataset.floorKey).toBe('2f')
    expect(dataset.floorNumber).toBe(2)
    expect(dataset.placements[0]).toMatchObject({
      personName: 'Alice',
      activity: 'active',
    })
    expect(dataset.placements[1]?.personName).toBeUndefined()
  })

  it('safely returns false in jsdom where WebGL is unavailable', () => {
    expect(detectWebGLSupport()).toBe(false)
  })
})
