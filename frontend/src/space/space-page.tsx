import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeftOutlined,
  ExportOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { Alert, App, Button, Empty, Select, Skeleton, Tag, Tooltip } from 'antd'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { buildWebSpaceURL } from '@/api'
import { openGlobalSearch } from '@/components/command-palette'
import { useText } from '@/i18n'
import { useSpaceText } from '@/i18n/space-i18n'
import { openBrowserURL } from '@/native/host'
import { Page } from '@/pages'
import { useAppStore } from '@/store'
import { spaceApi, type SpaceMapPlacement } from './space-api'
import { SpaceFloorplan2D } from './space-floorplan-2d'
import { SpacePersonDrawer, type SpacePersonSelection } from './space-person-drawer'
import {
  consumeSpaceReturnContext,
  peekSpaceReturnContext,
  type SpaceReturnContext,
} from './space-return-context'
import { useSpacePeopleIndex } from './use-space-people-index'
import './space.css'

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
  const navigate = useNavigate()
  const { message } = App.useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const wide = useWideSpaceViewport()

  const serverURL = useAppStore((state) => state.host?.serverUrl)
  const themeMode = useAppStore((state) => state.themeMode)
  const permissionKeys = useAppStore(
    (state) => state.bootstrap?.permissionSnapshot.permissionKeys,
  )
  const canAccessSpace = Boolean(permissionKeys?.includes('identity.portal.view'))

  const dark =
    themeMode === 'dark' ||
    (themeMode === 'system' &&
      typeof document !== 'undefined' &&
      document.documentElement.dataset.theme === 'dark')

  const requestedFloorId = searchParams.get('floorId') || ''
  const requestedSeatId = searchParams.get('seatId') || ''
  const locateUserId = searchParams.get('locateUserId') || ''
  const locateName = searchParams.get('name') || ''

  const peopleIndex = useSpacePeopleIndex(canAccessSpace)
  const [activeFloorId, setActiveFloorId] = useState<string>(requestedFloorId)
  const [selectedSeatId, setSelectedSeatId] = useState<string>(requestedSeatId)
  const [focusedSeatId, setFocusedSeatId] = useState<string>(requestedSeatId)
  const [unseatedNotice, setUnseatedNotice] = useState<{
    userId: string
    displayName: string
  } | null>(null)
  const [returnContext, setReturnContext] = useState<SpaceReturnContext | null>(() =>
    peekSpaceReturnContext(),
  )

  useEffect(() => {
    setReturnContext(peekSpaceReturnContext())
  }, [locateUserId, requestedFloorId, requestedSeatId])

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

  // Resolve ?locateUserId=... across all indexed office floors.
  useEffect(() => {
    if (!locateUserId) {
      setUnseatedNotice(null)
      return
    }
    const found = peopleIndex.byUserId[locateUserId]
    if (found) {
      setActiveFloorId(found.floorId)
      setSelectedSeatId(found.seatId)
      setFocusedSeatId(found.seatId)
      setUnseatedNotice(null)
      return
    }
    if (
      !peopleIndex.isLoading &&
      peopleIndex.loadedFloorCount >= peopleIndex.totalOfficeFloorCount
    ) {
      setSelectedSeatId('')
      setFocusedSeatId('')
      setUnseatedNotice({
        userId: locateUserId,
        displayName: locateName || locateUserId,
      })
    }
  }, [
    locateName,
    locateUserId,
    peopleIndex.byUserId,
    peopleIndex.isLoading,
    peopleIndex.loadedFloorCount,
    peopleIndex.totalOfficeFloorCount,
  ])

  // Sync direct ?floorId & ?seatId query params.
  useEffect(() => {
    if (requestedFloorId) setActiveFloorId(requestedFloorId)
    if (requestedSeatId) {
      setSelectedSeatId(requestedSeatId)
      setFocusedSeatId(requestedSeatId)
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
        floorId: activeFloor.id,
        floorName: activeFloor.name,
        seat: selectedPlacement,
        person: selectedPerson,
      }
    }
    if (unseatedNotice) {
      return {
        unseatedUser: unseatedNotice,
      }
    }
    return null
  }, [activeFloor, selectedPerson, selectedPlacement, unseatedNotice])

  const handleSelectSeat = (seat: SpaceMapPlacement) => {
    setSelectedSeatId(seat.id)
    setFocusedSeatId(seat.id)
    setUnseatedNotice(null)
    if (activeFloor) {
      setSearchParams({ floorId: activeFloor.id, seatId: seat.id }, { replace: true })
    }
  }

  const handleClosePanel = () => {
    setSelectedSeatId('')
    setFocusedSeatId('')
    setUnseatedNotice(null)
    if (activeFloor) {
      setSearchParams({ floorId: activeFloor.id }, { replace: true })
    }
  }

  const handleReturn = () => {
    const ctx = consumeSpaceReturnContext()
    setReturnContext(null)
    if (ctx?.fromPath) {
      navigate(ctx.fromPath)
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

  if (!canAccessSpace) {
    return (
      <Page title={spaceText.title}>
        <Alert showIcon title={spaceText.mapError} type="warning" />
      </Page>
    )
  }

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
          <div className="space-float-pill space-float-left soha-glass-chrome">
            {returnContext ? (
              <Button
                className="space-return-pill"
                icon={<ArrowLeftOutlined />}
                onClick={handleReturn}
                shape="round"
                size="small"
              >
                {`${spaceText.backToSource} ${returnContext.label}`}
              </Button>
            ) : null}

            <Select
              aria-label={spaceText.floorPickerLabel}
              loading={peopleIndex.isLoading && peopleIndex.floors.length === 0}
              onChange={(value) => {
                setActiveFloorId(value)
                setSelectedSeatId('')
                setFocusedSeatId('')
                setUnseatedNotice(null)
                setSearchParams({ floorId: value }, { replace: true })
              }}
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

            {peopleIndex.entries.length > 0 ? (
              <Tag className="space-float-count tabular-nums">
                {peopleIndex.entries.length}
              </Tag>
            ) : null}
          </div>

          <div className="space-float-pill space-float-right soha-glass-chrome">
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
          ) : (
            <div className="space-canvas-card" style={{ justifyContent: 'center', padding: 32 }}>
              <Empty description={spaceText.emptyFloor} image={Empty.PRESENTED_IMAGE_SIMPLE} />
            </div>
          )}

          <SpacePersonDrawer onClose={handleClosePanel} selection={selection} wide={wide} />
        </div>
      </div>
    </Page>
  )
}
