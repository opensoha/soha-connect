import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AimOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { Button, Tooltip } from 'antd'
import type { SpaceMapFloor, SpaceMapPerson, SpaceMapPlacement } from './space-api'
import { resolveSpaceBlueprint2D } from './space-blueprints'

export interface SpaceFloorplanLabels {
  zoomIn: string
  zoomOut: string
  resetView: string
  legendActive: string
  legendInactive: string
  legendEmpty: string
  floorAria: string
  seatUnassigned: string
}

interface ViewTransform {
  scale: number
  tx: number
  ty: number
}

const MIN_SCALE = 0.65
const MAX_SCALE = 4.5
const MARGIN = 1.6

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function truncateLabel(value: string, maxChars: number) {
  const trimmed = value.trim()
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars - 1)}…` : trimmed
}

export function SpaceFloorplan2D({
  floor,
  selectedSeatId,
  focusedSeatId,
  dark,
  labels,
  onSelectSeat,
}: {
  floor: SpaceMapFloor
  selectedSeatId?: string
  focusedSeatId?: string
  dark: boolean
  labels: SpaceFloorplanLabels
  onSelectSeat: (placement: SpaceMapPlacement) => void
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [transform, setTransform] = useState<ViewTransform>({ scale: 1, tx: 0, ty: 0 })
  const [isPanning, setIsPanning] = useState(false)
  const panOriginRef = useRef<{
    clientX: number
    clientY: number
    tx: number
    ty: number
    moved: boolean
  } | null>(null)

  const width = Math.max(4, Number.isFinite(floor.width) ? floor.width : 36)
  const depth = Math.max(4, Number.isFinite(floor.depth) ? floor.depth : 24)
  const viewWidth = width + MARGIN * 2
  const viewHeight = depth + MARGIN * 2

  const blueprint = useMemo(
    () =>
      resolveSpaceBlueprint2D({
        id: floor.id,
        name: floor.name,
        width,
        depth,
      }),
    [depth, floor.id, floor.name, width],
  )

  const peopleById = useMemo(() => {
    const map = new Map<string, SpaceMapPerson>()
    for (const person of floor.people) {
      map.set(person.userId, person)
    }
    return map
  }, [floor.people])

  const seats = useMemo(
    () => floor.placements.filter((item) => item.kind === 'seat'),
    [floor.placements],
  )
  const fixtures = useMemo(
    () => floor.placements.filter((item) => item.kind !== 'seat' && !item.rackId),
    [floor.placements],
  )

  const resetView = useCallback(() => {
    setTransform({ scale: 1, tx: 0, ty: 0 })
  }, [])

  // Reset pan/zoom when switching floors unless we are focusing a specific seat.
  useEffect(() => {
    if (!focusedSeatId) {
      setTransform({ scale: 1, tx: 0, ty: 0 })
    }
  }, [floor.id, focusedSeatId])

  // Auto-focus and gently zoom toward a located seat.
  useEffect(() => {
    if (!focusedSeatId) return
    const seat = floor.placements.find((item) => item.id === focusedSeatId)
    if (!seat) return
    const targetScale = width >= 50 ? 2.1 : 1.75
    const centerX = width / 2
    const centerY = depth / 2
    setTransform({
      scale: targetScale,
      tx: (centerX - seat.x) * targetScale,
      ty: (centerY - seat.y) * targetScale,
    })
  }, [depth, floor.placements, focusedSeatId, width])

  const zoomBy = useCallback((factor: number) => {
    setTransform((prev) => {
      const nextScale = clamp(prev.scale * factor, MIN_SCALE, MAX_SCALE)
      const ratio = nextScale / prev.scale
      return {
        scale: nextScale,
        tx: prev.tx * ratio,
        ty: prev.ty * ratio,
      }
    })
  }, [])

  const handleWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault()
    const factor = event.deltaY < 0 ? 1.14 : 0.88
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      zoomBy(factor)
      return
    }
    const nx = (event.clientX - rect.left) / rect.width - 0.5
    const ny = (event.clientY - rect.top) / rect.height - 0.5
    setTransform((prev) => {
      const nextScale = clamp(prev.scale * factor, MIN_SCALE, MAX_SCALE)
      const ratio = nextScale / prev.scale
      const cursorWorldX = nx * viewWidth
      const cursorWorldY = ny * viewHeight
      return {
        scale: nextScale,
        tx: cursorWorldX - (cursorWorldX - prev.tx) * ratio,
        ty: cursorWorldY - (cursorWorldY - prev.ty) * ratio,
      }
    })
  }, [viewHeight, viewWidth, zoomBy])

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      const target = event.target as HTMLElement | null
      if (target?.closest('[data-seat-interactive="true"]')) return
      panOriginRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
        tx: transform.tx,
        ty: transform.ty,
        moved: false,
      }
      setIsPanning(true)
    },
    [transform.tx, transform.ty],
  )

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const origin = panOriginRef.current
      const rect = viewportRef.current?.getBoundingClientRect()
      if (!origin || !rect || rect.width <= 0 || rect.height <= 0) return
      const dxPx = event.clientX - origin.clientX
      const dyPx = event.clientY - origin.clientY
      if (Math.abs(dxPx) > 3 || Math.abs(dyPx) > 3) {
        origin.moved = true
      }
      const worldPerPx = Math.max(viewWidth / rect.width, viewHeight / rect.height)
      setTransform((prev) => ({
        ...prev,
        tx: origin.tx + dxPx * worldPerPx,
        ty: origin.ty + dyPx * worldPerPx,
      }))
    },
    [viewHeight, viewWidth],
  )

  const stopPan = useCallback(() => {
    panOriginRef.current = null
    setIsPanning(false)
  }, [])

  const gridLines = useMemo(() => {
    const step = width > 42 ? 4 : 2
    const xs: number[] = []
    const ys: number[] = []
    for (let x = step; x < width; x += step) xs.push(x)
    for (let y = step; y < depth; y += step) ys.push(y)
    return { xs, ys }
  }, [depth, width])

  const cx = width / 2
  const cy = depth / 2
  const svgTransform = `translate(${cx + transform.tx}, ${cy + transform.ty}) scale(${transform.scale}) translate(${-cx}, ${-cy})`
  const seatWidth = width >= 50 ? 1.05 : 1.15
  const seatHeight = width >= 50 ? 0.72 : 0.78
  const fontScale = width >= 50 ? 0.38 : 0.34

  return (
    <div className="space-canvas-card" data-blueprint={blueprint ? blueprint.floorKey : 'generic'}>
      <div
        aria-label={labels.floorAria}
        className={`space-canvas-viewport${isPanning ? ' is-panning' : ''}`}
        onPointerCancel={stopPan}
        onPointerDown={handlePointerDown}
        onPointerLeave={stopPan}
        onPointerMove={handlePointerMove}
        onPointerUp={stopPan}
        onWheel={handleWheel}
        ref={viewportRef}
      >
        <svg
          className="space-svg"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          viewBox={`${-MARGIN} ${-MARGIN} ${viewWidth} ${viewHeight}`}
        >
          <g transform={svgTransform}>
            {/* Perimeter frame */}
            {blueprint?.perimeter && blueprint.perimeter.length >= 3 ? (
              <polygon
                className="space-floor-frame"
                points={blueprint.perimeter.map(([px, pz]) => `${px},${pz}`).join(' ')}
              />
            ) : (
              <rect
                className="space-floor-frame"
                height={depth}
                rx={0.5}
                width={width}
                x={0}
                y={0}
              />
            )}

            {/* Architectural coordinate grid (first-class fallback for custom floors, subtle guide for preset floors) */}
            <g aria-hidden="true" opacity={blueprint ? 0.35 : 0.85}>
              {gridLines.xs.map((x) => (
                <line className="space-grid-line" key={`gx-${x}`} x1={x} x2={x} y1={0} y2={depth} />
              ))}
              {gridLines.ys.map((y) => (
                <line className="space-grid-line" key={`gy-${y}`} x1={0} x2={width} y1={y} y2={y} />
              ))}
            </g>

            {/* Optional HQ 2D blueprint zones */}
            {blueprint ? (
              <g aria-hidden="true">
                {blueprint.zones.map((zone) => (
                  <g key={zone.id}>
                    <rect
                      className="space-zone-rect"
                      fill={dark ? zone.darkColor : zone.color}
                      fillOpacity={dark ? 0.52 : 0.45}
                      height={zone.d}
                      rx={0.35}
                      width={zone.w}
                      x={zone.x}
                      y={zone.z}
                    />
                    <text
                      className="space-zone-label"
                      dominantBaseline="hanging"
                      fontSize={fontScale * 1.15}
                      x={zone.x + 0.35}
                      y={zone.z + 0.35}
                    >
                      {truncateLabel(zone.label, 14)}
                    </text>
                  </g>
                ))}
              </g>
            ) : null}

            {/* Non-seat fixtures (racks, switches, etc.) */}
            {fixtures.map((item) => (
              <g key={item.id} transform={`translate(${item.x}, ${item.y})`}>
                <rect
                  className="space-rack-rect"
                  height={0.9}
                  rx={0.14}
                  width={1.1}
                  x={-0.55}
                  y={-0.45}
                />
                <text
                  className="space-seat-sub-text"
                  dominantBaseline="central"
                  fontSize={fontScale * 0.72}
                  textAnchor="middle"
                  x={0}
                  y={0}
                >
                  {truncateLabel(item.label, 8)}
                </text>
              </g>
            ))}

            {/* Interactive Seat Nodes */}
            {seats.map((seat) => {
              const person = seat.userId ? peopleById.get(seat.userId) : undefined
              const selected = selectedSeatId === seat.id
              const activityClass =
                person?.activity === 'active'
                  ? 'space-activity-dot-active'
                  : person?.activity === 'inactive'
                    ? 'space-activity-dot-inactive'
                    : 'space-activity-dot-unknown'
              const primaryLabel = person?.displayName || seat.label
              const ariaLabel = person
                ? `${person.displayName} (${seat.label})`
                : `${seat.label} (${labels.seatUnassigned})`

              return (
                <g
                  aria-label={ariaLabel}
                  aria-pressed={selected}
                  className={`space-seat-node${person ? ' has-person' : ''}${selected ? ' is-selected' : ''}`}
                  data-seat-id={seat.id}
                  data-seat-interactive="true"
                  data-user-id={seat.userId || ''}
                  key={seat.id}
                  onClick={() => onSelectSeat(seat)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onSelectSeat(seat)
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  transform={`translate(${seat.x}, ${seat.y})`}
                >
                  {selected ? (
                    <rect
                      className="space-seat-pulse"
                      height={seatHeight + 0.36}
                      rx={0.28}
                      width={seatWidth + 0.36}
                      x={-(seatWidth + 0.36) / 2}
                      y={-(seatHeight + 0.36) / 2}
                    />
                  ) : null}
                  <rect
                    className="space-seat-rect"
                    height={seatHeight}
                    rx={0.18}
                    width={seatWidth}
                    x={-seatWidth / 2}
                    y={-seatHeight / 2}
                  />
                  {person ? (
                    <circle
                      className={activityClass}
                      cx={seatWidth / 2 - 0.18}
                      cy={-seatHeight / 2 + 0.18}
                      r={0.12}
                    />
                  ) : null}
                  {/* Crisp solid-surface label pill */}
                  <rect
                    className="space-seat-label-pill"
                    height={fontScale * 1.45}
                    rx={0.12}
                    width={Math.max(seatWidth, Math.min(2.6, primaryLabel.length * fontScale * 0.62 + 0.36))}
                    x={-Math.max(seatWidth, Math.min(2.6, primaryLabel.length * fontScale * 0.62 + 0.36)) / 2}
                    y={seatHeight / 2 + 0.08}
                  />
                  <text
                    className="space-seat-label-text"
                    dominantBaseline="central"
                    fontSize={fontScale * 0.85}
                    textAnchor="middle"
                    x={0}
                    y={seatHeight / 2 + 0.08 + (fontScale * 1.45) / 2}
                  >
                    {truncateLabel(primaryLabel, 8)}
                  </text>
                  {person ? (
                    <text
                      className="space-seat-sub-text"
                      dominantBaseline="central"
                      fontSize={fontScale * 0.66}
                      textAnchor="middle"
                      x={0}
                      y={0}
                    >
                      {truncateLabel(seat.label, 7)}
                    </text>
                  ) : null}
                </g>
              )
            })}
          </g>
        </svg>
      </div>

      {/* Bottom-left solid-surface legend */}
      <div className="space-canvas-legend" aria-hidden="true">
        <span className="space-legend-item">
          <span className="space-legend-dot active" />
          {labels.legendActive}
        </span>
        <span className="space-legend-item">
          <span className="space-legend-dot inactive" />
          {labels.legendInactive}
        </span>
        <span className="space-legend-item">
          <span className="space-legend-dot empty" />
          {labels.legendEmpty}
        </span>
        <span className="tabular-nums">
          {Math.round(width)}m × {Math.round(depth)}m
        </span>
      </div>

      {/* Bottom-right Liquid Glass zoom toolbar */}
      <div className="space-canvas-controls soha-solid-surface">
        <Tooltip title={labels.zoomOut}>
          <Button
            aria-label={labels.zoomOut}
            icon={<MinusOutlined />}
            onClick={() => zoomBy(0.8)}
            size="small"
            type="text"
          />
        </Tooltip>
        <span className="tabular-nums" style={{ fontSize: 12, minWidth: 38, textAlign: 'center' }}>
          {Math.round(transform.scale * 100)}%
        </span>
        <Tooltip title={labels.zoomIn}>
          <Button
            aria-label={labels.zoomIn}
            icon={<PlusOutlined />}
            onClick={() => zoomBy(1.25)}
            size="small"
            type="text"
          />
        </Tooltip>
        <Tooltip title={labels.resetView}>
          <Button
            aria-label={labels.resetView}
            icon={<AimOutlined />}
            onClick={resetView}
            size="small"
            type="text"
          />
        </Tooltip>
      </div>
    </div>
  )
}
