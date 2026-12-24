import {
  ApiOutlined,
  BranchesOutlined,
  ChromeFilled,
  CodeFilled,
  CodeOutlined,
  CodeSandboxOutlined,
  DatabaseFilled,
  DingdingOutlined,
  DockerOutlined,
  FireFilled,
  GithubFilled,
  GlobalOutlined,
  HighlightOutlined,
  PlayCircleFilled,
  SendOutlined,
  SlackOutlined,
  ThunderboltFilled,
  VideoCameraFilled,
  WechatFilled,
} from '@ant-design/icons'
import type { ReactNode } from 'react'
import type { SoftwarePackage } from '@/types'

const symbols: Record<string, [string, ReactNode]> = {
  chrome: ['#2563eb', <ChromeFilled />],
  firefox: ['#ed5227', <FireFilled />],
  edge: ['#068594', <GlobalOutlined />],
  vscode: ['#0078d4', <CodeOutlined />],
  cursor: ['#212529', <CodeSandboxOutlined />],
  'jetbrains-toolbox': ['#ab287c', 'JB'],
  xcode: ['#2882cb', 'X'],
  'github-desktop': ['#6738a7', <GithubFilled />],
  sourcetree: ['#165bc6', <BranchesOutlined />],
  'docker-desktop': ['#147de1', <DockerOutlined />],
  postman: ['#e86128', <ApiOutlined />],
  dbeaver: ['#6d503a', <DatabaseFilled />],
  iterm2: ['#163c32', <CodeFilled />],
  notion: ['#232323', 'N'],
  obsidian: ['#7043cb', 'O'],
  slack: ['#531f58', <SlackOutlined />],
  zoom: ['#2680ed', <VideoCameraFilled />],
  feishu: ['#028a9b', <SendOutlined />],
  dingtalk: ['#1677ff', <DingdingOutlined />],
  wecom: ['#3681d9', <WechatFilled />],
  wechat: ['#07c160', <WechatFilled />],
  safari: ['#0284c7', <GlobalOutlined />],
  'wps-office': ['#d93443', 'W'],
  raycast: ['#d9384e', <ThunderboltFilled />],
  vlc: ['#d97706', <PlayCircleFilled />],
  figma: ['#7842d3', <HighlightOutlined />],
}

const bundleAliases: Record<string, string> = {
  'com.google.chrome': 'chrome',
  'org.mozilla.firefox': 'firefox',
  'com.microsoft.edgemac': 'edge',
  'com.apple.safari': 'safari',
  'com.microsoft.vscode': 'vscode',
  'com.jetbrains.toolbox': 'jetbrains-toolbox',
  'com.apple.dt.xcode': 'xcode',
  'com.github.githubclient': 'github-desktop',
  'com.torusknot.sourcetreenotmas': 'sourcetree',
  'com.docker.docker': 'docker-desktop',
  'com.postmanlabs.mac': 'postman',
  'org.jkiss.dbeaver.core.product': 'dbeaver',
  'com.googlecode.iterm2': 'iterm2',
  'notion.id': 'notion',
  'md.obsidian': 'obsidian',
  'com.tinyspeck.slackmacgap': 'slack',
  'us.zoom.xos': 'zoom',
  'com.electron.lark': 'feishu',
  'com.alibaba.dingtalkmac': 'dingtalk',
  'com.tencent.weworkmac': 'wecom',
  'com.tencent.xinwechat': 'wechat',
  'com.kingsoft.wpsoffice.mac': 'wps-office',
  'com.raycast.macos': 'raycast',
  'org.videolan.vlc': 'vlc',
  'com.figma.desktop': 'figma',
}

const colors = ['#3059b7', '#86552a', '#176c64', '#6844ae', '#236985', '#ab3863']

export function SoftwareAppIcon({
  software,
  size = 46,
}: {
  software: SoftwarePackage
  size?: number
}) {
  const rawKey = (software.softwareId || software.id).toLowerCase()
  const key = Object.prototype.hasOwnProperty.call(bundleAliases, rawKey)
    ? bundleAliases[rawKey]
    : rawKey
  const known = Object.prototype.hasOwnProperty.call(symbols, key) ? symbols[key] : undefined
  const initial = Array.from(software.name.trim())[0] || '?'
  const color = known?.[0] ?? colors[initial.codePointAt(0)! % colors.length]
  return (
    <span
      aria-hidden="true"
      className="store-app-icon"
      style={{ width: size, height: size, backgroundColor: color, fontSize: size * 0.52 }}
    >
      {known?.[1] ?? initial.toUpperCase()}
    </span>
  )
}
