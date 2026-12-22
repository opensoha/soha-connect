import Icon from '@ant-design/icons'

const shapes = {
  home: (
    <>
      <path d="m3 10 9-7 9 7v11h-7v-7h-4v7H3Z" />
    </>
  ),
  map: (
    <>
      <path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0Z" />
      <path d="M15 5.764v15M9 3.236v15" />
    </>
  ),
  wifi: (
    <path d="M2 8a16 16 0 0 1 20 0M5.3 11.5a11 11 0 0 1 13.4 0M8.5 15a6 6 0 0 1 7 0M12 19h.01" />
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20Z" />
    </>
  ),
  network: (
    <>
      <path d="m9 7-4 9m10-9 4 9M8 19h8" />
      <circle cx="12" cy="5" r="3" />
      <circle cx="5" cy="19" r="3" />
      <circle cx="19" cy="19" r="3" />
    </>
  ),
  shield: (
    <>
      <path d="m12 2 9 4v6c0 5-6 9-9 10-3-1-9-5-9-10V6Z" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  'cloud-download': (
    <>
      <path d="M12 13v8" />
      <path d="m8 17 4 4 4-4" />
      <path d="M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284" />
    </>
  ),
  settings: (
    <>
      <path d="m9.5 3-.6 2-1.5.9-2-.5-2.5 4.3 1.5 1.5v1.8l-1.5 1.5 2.5 4.3 2-.5 1.5.9.6 2h5l.6-2 1.5-.9 2 .5 2.5-4.3-1.5-1.5v-1.8l1.5-1.5-2.5-4.3-2 .5-1.5-.9-.6-2h-5Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  search: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="m15 15 5.5 5.5" />
    </>
  ),
  'arrow-left-right': (
    <>
      <path d="M8 3 4 7l4 4M4 7h16" />
      <path d="m16 21 4-4-4-4m4 4H4" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 21v-1a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v1" />
    </>
  ),
  x: <path d="M18 6 6 18M6 6l12 12" />,
  'refresh-cw': (
    <>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </>
  ),
  'layout-grid': (
    <>
      {[
        [3, 3],
        [14, 3],
        [14, 14],
        [3, 14],
      ].map(([x, y], index) => (
        <rect key={`${x}-${y}`} data-step={index} x={x} y={y} width="7" height="7" rx="1" />
      ))}
    </>
  ),
  activity: (
    <>
      <path d="M7 12h10M12 12V5h5" />
      <rect x="1" y="9" width="6" height="6" rx="1.5" />
      <rect x="17" y="2" width="6" height="6" rx="1.5" />
      <rect x="17" y="9" width="6" height="6" rx="1.5" />
    </>
  ),
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  desktop: (
    <>
      <rect x="3" y="3" width="18" height="13" rx="1.5" />
      <path d="M12 16v5m-5 0h10" />
    </>
  ),
  languages: <path d="m5 8 6 6m-7 0 6-6 2-3M2 5h12M7 2h1m14 20-5-10-5 10m2-4h6" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </>
  ),
}

export function ConnectIcon({
  name,
  className,
}: {
  name: keyof typeof shapes
  className?: string
}) {
  return (
    <Icon className={className} data-icon={name} viewBox="0 0 24 24" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {shapes[name]}
      </g>
    </Icon>
  )
}
