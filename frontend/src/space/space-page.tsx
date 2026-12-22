import { DarkModeContext } from '@/theme'
import { lazy, Suspense, useContext, useEffect, useMemo, useState } from 'react'
import {
  ExportOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { Alert, App, Button, Empty, Segmented, Select, Skeleton, Spin, Tag, Tooltip } from 'antd'
import { useSearchParams } from 'react-router-dom'
import { buildWebSpaceURL } from '@/api'
import { openGlobalSearch } from '@/components/command-palette'
import { useText } from '@/i18n'
import { useSpaceText } from '@/i18n/space-i18n'
import { openBrowserURL } from '@/native/host'
import { Page } from '@/pages'
import { useAppStore } from '@/store'
import { spaceApi, type SpaceMapPlacement } from './space-api'
import {
  detectWebGLSupport,
  toBuildingFloorDataset,
} from './space-building-meta'
import type { HQFloorDataset } from './scene3d/office-building'
import type { ScenePlacement } from './scene3d/scene'
import { SpaceFloorplan2D } from './space-floorplan-2d'
import { SpacePersonDrawer, type SpacePersonSelection } from './space-person-drawer'
import { useSpacePeopleIndex } from './use-space-people-index'
import './space.css'

const SpaceMapScene3D = lazy(() => import('./scene3d/scene'))

function useWideSpaceViewport() {
  const [wide, setWide] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1120 : true,
  )
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onResize = () => setWide(window.innerWidth >= 1120)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return wide
}

export function SpacePage() {
  const text = useText()
  const spaceText = useSpaceText()
  const { message } = App.useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const wide = useWideSpaceViewport()

  const serverURL = useAppStore((state) => state.host?.serverUrl)
  const currentUserId = useAppStore((state) => state.session?.user.userId)
  const locale = useAppStore((state) => state.locale)
  const dark = useContext(DarkModeContext)
  const permissionKeys = useAppStore(
    (state) => state.bootstrap?.permissionSnapshot.permissionKeys,
  )
  const canAccessSpace = Boolean(permissionKeys?.includes('identity.portal.view'))

  const requestedFloorId = searchParams.get('floorId') || ''
  const requestedSeatId = searchParams.get('seatId') || ''
  const peopleIndex = useSpacePeopleIndex(canAccessSpace)
  const [activeFloorId, setActiveFloorId] = useState<string>(requestedFloorId)
  const [selectedSeatId, setSelectedSeatId] = useState<string>(requestedSeatId)
  const [focusedSeatId, setFocusedSeatId] = useState<string>(requestedSeatId)
  const [focusRequest, setFocusRequest] = useState(0)
  const [webglAvailable] = useState(() => detectWebGLSupport())
  const [viewMode, setViewMode] = useState<'3d' | '2d'>(() =>
    webglAvailable ? '3d' : '2d',
  )
  const [officeViewScope, setOfficeViewScope] = useState<'building' | 'floor'>(() =>
    requestedFloorId || requestedSeatId ? 'floor' : 'building',
  )

  // Choose initial floor once floor list arrives.
  const effectiveFloorId = useMemo(() => {
    if (activeFloorId && peopleIndex.floors.some((item) => item.id === activeFloorId)) {
      return activeFloorId
    }
    if (requestedFloorId && peopleIndex.floors.some((item) => item.id === requestedFloorId)) {
      return requestedFloorId
    }
    return peopleIndex.officeFloors[0]?.id || peopleIndex.floors[0]?.id || ''
  }, [activeFloorId, peopleIndex.floors, peopleIndex.officeFloors, requestedFloorId])

  // Sync direct ?floorId & ?seatId query params.
  useEffect(() => {
    if (requestedFloorId) {
      setActiveFloorId(requestedFloorId)
      setOfficeViewScope('floor')
    }
    if (requestedSeatId) {
      setSelectedSeatId(requestedSeatId)
      setFocusedSeatId(requestedSeatId)
      setOfficeViewScope('floor')
      setFocusRequest((current) => current + 1)
    }
  }, [requestedFloorId, requestedSeatId])

  const activeFloorQuery = useQuery({
    queryKey: ['space-map', 'floor', effectiveFloorId],
    queryFn: () => spaceApi.getFloor(effectiveFloorId),
    enabled: canAccessSpace && Boolean(effectiveFloorId),
    staleTime: 3 * 60_000,
    retry: false,
  })

  const activeFloor =
    activeFloorQuery.data?.item ||
    (effectiveFloorId ? peopleIndex.floorDataById[effectiveFloorId] : undefined)

  const buildingFloors = useMemo<HQFloorDataset[] | undefined>(() => {
    if (!activeFloor || activeFloor.kind !== 'office' || peopleIndex.officeFloors.length < 2) {
      return undefined
    }
    const datasets: HQFloorDataset[] = []
    peopleIndex.officeFloors.forEach((summary, index) => {
      const resolved =
        summary.id === activeFloor.id
          ? activeFloor
          : peopleIndex.floorDataById[summary.id]
      if (!resolved) return
      datasets.push(toBuildingFloorDataset(resolved, index))
    })
    if (datasets.length < 2) return undefined
    datasets.sort((a, b) => a.floorNumber - b.floorNumber || a.id.localeCompare(b.id))
    return datasets
  }, [activeFloor, peopleIndex.floorDataById, peopleIndex.officeFloors])

  const effectiveViewScope: 'building' | 'floor' =
    viewMode === '3d' && buildingFloors && buildingFloors.length >= 2
      ? officeViewScope
      : 'floor'

  const scenePlacements = useMemo<ScenePlacement[]>(() => {
    if (!activeFloor) return []
    const peopleMap = new Map(activeFloor.people.map((person) => [person.userId, person]))
    return activeFloor.placements.map((placement) => {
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
    })
  }, [activeFloor])

  const selectedPlacement = useMemo(
    () => activeFloor?.placements.find((item) => item.id === selectedSeatId),
    [activeFloor, selectedSeatId],
  )

  const selectedPerson = useMemo(() => {
    if (!selectedPlacement?.userId || !activeFloor) return undefined
    return activeFloor.people.find((person) => person.userId === selectedPlacement.userId)
  }, [activeFloor, selectedPlacement])

  const selection: SpacePersonSelection | null = useMemo(() => {
    if (selectedPlacement && activeFloor) {
      return {
        floorName: activeFloor.name,
        seat: selectedPlacement,
        person: selectedPerson,
      }
    }
    return null
  }, [activeFloor, selectedPerson, selectedPlacement])

  const handleSelectSeat = (seat: SpaceMapPlacement) => {
    setSelectedSeatId(seat.id)
    setFocusedSeatId(seat.id)
    setFocusRequest((current) => current + 1)
    if (activeFloor) {
      setSearchParams({ floorId: activeFloor.id, seatId: seat.id }, { replace: true })
    }
  }

  const handleSelectPlacementId = (placementId: string) => {
    const seat = activeFloor?.placements.find((item) => item.id === placementId)
    if (seat) {
      handleSelectSeat(seat)
    } else {
      setSelectedSeatId(placementId)
      setFocusedSeatId(placementId)
      setFocusRequest((current) => current + 1)
    }
  }

  const handleSelectFloorId = (floorId: string) => {
    setActiveFloorId(floorId)
    setOfficeViewScope('floor')
    setSelectedSeatId('')
    setFocusedSeatId('')
    setSearchParams({ floorId }, { replace: true })
  }

  const handleClosePanel = () => {
    setSelectedSeatId('')
    setFocusedSeatId('')
    if (activeFloor) {
      setSearchParams({ floorId: activeFloor.id }, { replace: true })
    }
  }

  const handleOpen3DInBrowser = () => {
    if (!serverURL) {
      message.error(spaceText.loadFailed)
      return
    }
    try {
      const target = buildWebSpaceURL(serverURL)
      void openBrowserURL(target).catch(() => message.error(spaceText.loadFailed))
    } catch {
      message.error(spaceText.loadFailed)
    }
  }

  const totalBuildingPeople = useMemo(
    () =>
      (buildingFloors ?? []).reduce((sum, item) => sum + item.people.length, 0),
    [buildingFloors],
  )

  if (!canAccessSpace) {
    return (
      <Page title={spaceText.title}>
        <Alert showIcon title={spaceText.mapError} type="warning" />
      </Page>
    )
  }

  const english = locale === 'en_US'

  return (
    <Page layout="canvas" title={spaceText.title}>
      <div className="space-page space-canvas-fullscreen">
        {peopleIndex.error ? (
          <Alert
            action={
              <Button onClick={() => void peopleIndex.refetchAll()} size="small">
                {spaceText.retry}
              </Button>
            }
            showIcon
            title={spaceText.floorLoadError}
            type="error"
          />
        ) : null}

        <div className="space-stage">
          <div className="space-map-pane">
            <div className="space-float-pill space-float-left soha-solid-surface">
              {viewMode === '3d' && buildingFloors && buildingFloors.length >= 2 ? (
                <Segmented<string>
                  aria-label={spaceText.floorPickerLabel}
                  size="small"
                  value={effectiveViewScope === 'building' ? '__building__' : effectiveFloorId}
                  options={[
                    {
                      value: '__building__',
                      label: english
                        ? `All (${buildingFloors.length}F · ${totalBuildingPeople})`
                        : `整栋总览 (${buildingFloors.length}F · ${totalBuildingPeople}人)`,
                    },
                    ...buildingFloors.map((item) => ({
                      value: item.id,
                      label: `${item.floorNumber}F (${item.people.length})`,
                    })),
                  ]}
                  onChange={(value) => {
                    if (value === '__building__') {
                      setOfficeViewScope('building')
                      setSelectedSeatId('')
                      setFocusedSeatId('')
                    } else {
                      handleSelectFloorId(value)
                    }
                  }}
                />
              ) : (
                <Select
                  aria-label={spaceText.floorPickerLabel}
                  loading={peopleIndex.isLoading && peopleIndex.floors.length === 0}
                  onChange={handleSelectFloorId}
                  options={peopleIndex.floors.map((floor) => ({
                    value: floor.id,
                    label: floor.name,
                  }))}
                  placeholder={spaceText.floorPickerLabel}
                  size="small"
                  style={{ minWidth: 168 }}
                  value={effectiveFloorId || undefined}
                  variant="borderless"
                />
              )}

              {peopleIndex.entries.length > 0 && !(viewMode === '3d' && buildingFloors && buildingFloors.length >= 2) ? (
                <Tag className="space-float-count tabular-nums">
                  {peopleIndex.entries.length}
                </Tag>
              ) : null}
            </div>

            <div className="space-float-pill space-float-right soha-solid-surface">
              {webglAvailable ? (
                <Segmented<'3d' | '2d'>
                  aria-label={english ? 'Space view mode' : '空间视图模式'}
                  size="small"
                  value={viewMode}
                  options={[
                    { value: '3d', label: '3D' },
                    { value: '2d', label: '2D' },
                  ]}
                  onChange={(next) => setViewMode(next)}
                />
              ) : null}
              <Button
                aria-label={spaceText.searchPlaceholder}
                icon={<SearchOutlined />}
                onClick={() => openGlobalSearch({ scope: 'people' })}
                shape="round"
                size="small"
                type="text"
              >
                {text.spaceFindPeopleBtn}
              </Button>
              <Tooltip title={spaceText.refresh}>
                <Button
                  aria-label={spaceText.refresh}
                  icon={<ReloadOutlined />}
                  loading={peopleIndex.isRefreshing || activeFloorQuery.isFetching}
                  onClick={() => void peopleIndex.refetchAll()}
                  shape="circle"
                  size="small"
                  type="text"
                />
              </Tooltip>
              <Button
                aria-label={spaceText.open3DInBrowser}
                icon={<ExportOutlined />}
                onClick={handleOpen3DInBrowser}
                shape="round"
                size="small"
                type="text"
              >
                {spaceText.open3DInBrowser}
              </Button>
            </div>

            {peopleIndex.isLoading && !activeFloor ? (
              <div className="space-canvas-card" style={{ padding: 24 }}>
                <Skeleton active paragraph={{ rows: 8 }} />
              </div>
            ) : activeFloorQuery.isError && !activeFloor ? (
              <div className="space-canvas-card" style={{ padding: 24 }}>
                <Alert
                  action={
                    <Button onClick={() => void activeFloorQuery.refetch()} size="small">
                      {spaceText.retry}
                    </Button>
                  }
                  showIcon
                  title={spaceText.mapError}
                  type="error"
                />
              </div>
            ) : activeFloor ? (
              viewMode === '3d' && webglAvailable ? (
                <div className="space-canvas-card space-canvas-3d-host">
                  <Suspense
                    fallback={
                      <div className="space-scene-loading">
                        <Spin />
                      </div>
                    }
                  >
                    <SpaceMapScene3D
                      buildingFloors={buildingFloors}
                      currentUserId={currentUserId}
                      depth={activeFloor.depth}
                      floorId={activeFloor.id}
                      floorKind={activeFloor.kind}
                      focusRequest={focusRequest}
                      placements={scenePlacements}
                      selectedId={selectedSeatId || undefined}
                      viewScope={effectiveViewScope}
                      width={activeFloor.width}
                      onClearSelection={handleClosePanel}
                      onSelect={handleSelectPlacementId}
                      onSelectFloor={handleSelectFloorId}
                      onViewScopeChange={setOfficeViewScope}
                    />
                  </Suspense>
                </div>
              ) : (
                <SpaceFloorplan2D
                  dark={dark}
                  floor={activeFloor}
                  focusedSeatId={focusedSeatId || undefined}
                  labels={{
                    zoomIn: spaceText.zoomIn,
                    zoomOut: spaceText.zoomOut,
                    resetView: spaceText.resetView,
                    legendActive: spaceText.activityActive,
                    legendInactive: spaceText.activityInactive,
                    legendEmpty: spaceText.seatCount,
                    floorAria: `${activeFloor.name} ${spaceText.floorPlanLabel}`,
                    seatUnassigned: spaceText.unseatedFallback,
                  }}
                  onSelectSeat={handleSelectSeat}
                  selectedSeatId={selectedSeatId || undefined}
                />
              )
            ) : (
              <div className="space-canvas-card" style={{ justifyContent: 'center', padding: 32 }}>
                <Empty description={spaceText.emptyFloor} image={Empty.PRESENTED_IMAGE_SIMPLE} />
              </div>
            )}
          </div>
          <SpacePersonDrawer onClose={handleClosePanel} selection={selection} wide={wide} />
        </div>
      </div>
    </Page>
  )
}
