import { createContext } from 'react'
import { theme, type ThemeConfig } from 'antd'

export const LIGHT_PALETTE = {
  wash: '#f4f4f4',
  surfaceCanvas: '#ffffff',
  surfaceElevated: '#fafafa',
  surfaceSubtle: '#f4f4f4',
  borderSubtle: '#eaeaea',
  borderStrong: '#e5e5e5',
  textPrimary: '#000000',
  textSecondary: '#444444',
  textMuted: '#666666',
  actionPrimaryBg: '#1677ff',
  actionPrimaryHover: '#4096ff',
  actionPrimaryActive: '#0958d9',
  actionPrimaryMuted: '#e6f4ff',
  actionPrimaryText: '#ffffff',
  navActiveInk: '#1677ff',
  statusSuccess: '#16805a',
  statusWarning: '#ad6400',
  statusError: '#cf304a',
  statusInfo: '#1677ff',
  linkHover: '#69b1ff',
  tip: '#171717',
}

export type PaletteTokens = typeof LIGHT_PALETTE

export const DARK_PALETTE: PaletteTokens = {
  wash: '#000000',
  surfaceCanvas: '#0a0a0a',
  surfaceElevated: '#161616',
  surfaceSubtle: '#1f1f1f',
  borderSubtle: '#222222',
  borderStrong: '#2e2e2e',
  textPrimary: '#ededed',
  textSecondary: '#c2cad5',
  textMuted: '#a0a9b6',
  actionPrimaryBg: '#1668dc',
  actionPrimaryHover: '#3c89e8',
  actionPrimaryActive: '#1554ad',
  actionPrimaryMuted: '#112545',
  actionPrimaryText: '#ffffff',
  navActiveInk: '#65a9f3',
  statusSuccess: '#61d6a5',
  statusWarning: '#f6b955',
  statusError: '#ff7875',
  statusInfo: '#3c89e8',
  linkHover: '#65a9f3',
  tip: '#1f1f1f',
}

export const FONT_STACK =
  'Geist, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif'
export const MONO_FONT_STACK =
  '"Geist Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, monospace'

export function applyPalette(root: HTMLElement, dark: boolean) {
  const palette = dark ? DARK_PALETTE : LIGHT_PALETTE
  for (const [name, color] of Object.entries(palette)) {
    root.style.setProperty(
      '--' + name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()),
      color,
    )
  }
  root.style.setProperty('--font-sans', FONT_STACK)
  root.style.setProperty('--font-mono', MONO_FONT_STACK)
}

export function buildAntdTheme(dark: boolean): ThemeConfig {
  const palette = dark ? DARK_PALETTE : LIGHT_PALETTE
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: palette.actionPrimaryBg,
      colorPrimaryHover: palette.actionPrimaryHover,
      colorPrimaryActive: palette.actionPrimaryActive,
      colorPrimaryBg: palette.actionPrimaryMuted,
      colorTextLightSolid: palette.actionPrimaryText,
      colorLink: palette.statusInfo,
      colorLinkHover: palette.linkHover,
      colorInfo: palette.statusInfo,
      colorSuccess: palette.statusSuccess,
      colorWarning: palette.statusWarning,
      colorError: palette.statusError,
      colorTextBase: palette.textPrimary,
      colorTextHeading: palette.textPrimary,
      colorText: palette.textSecondary,
      colorTextSecondary: palette.textMuted,
      colorTextTertiary: palette.textMuted,
      colorBgBase: palette.surfaceCanvas,
      colorBgLayout: palette.wash,
      colorBgContainer: palette.surfaceCanvas,
      colorBgElevated: palette.surfaceCanvas,
      colorFillAlter: palette.surfaceElevated,
      colorBorder: palette.borderStrong,
      colorBorderSecondary: palette.borderSubtle,
      colorSplit: palette.borderSubtle,
      borderRadius: 6,
      borderRadiusSM: 6,
      borderRadiusLG: 10,
      fontFamily: FONT_STACK,
      fontFamilyCode: MONO_FONT_STACK,
      fontSize: 14,
      controlHeight: 32,
      controlHeightLG: 44,
    },
    components: {
      Button: {
        contentFontSize: 13,
        primaryColor: palette.actionPrimaryText,
        defaultShadow: 'none',
        primaryShadow: dark ? '0 2px 0 rgba(0,40,100,0.28)' : '0 2px 0 rgba(5,145,255,0.12)',
      },
      Descriptions: { labelColor: palette.textMuted },
      Input: { inputFontSize: 13, inputFontSizeLG: 14 },
      Select: { fontSize: 13 },
      Tooltip: { colorBgSpotlight: palette.tip },
      Segmented: {
        trackBg: palette.surfaceSubtle,
        itemColor: palette.textSecondary,
        itemHoverColor: palette.textPrimary,
        itemSelectedBg: palette.surfaceCanvas,
        itemSelectedColor: palette.textPrimary,
      },
    },
  }
}

export const DarkModeContext = createContext(false)
