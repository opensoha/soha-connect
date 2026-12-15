import { theme, type ThemeConfig } from 'antd'

export interface PaletteTokens {
  surfaceCanvas: string
  surfaceElevated: string
  surfaceSubtle: string
  surfaceGlass: string
  surfaceGlassHover: string
  borderSubtle: string
  borderStrong: string
  textPrimary: string
  textSecondary: string
  textMuted: string
  actionPrimaryBg: string
  actionPrimaryHover: string
  actionPrimaryActive: string
  actionPrimaryText: string
  actionPrimaryMuted: string
  statusSuccess: string
  statusSuccessBg: string
  statusSuccessBorder: string
  statusSuccessText: string
  statusWarning: string
  statusError: string
  statusInfo: string
}

export const LIGHT_PALETTE: PaletteTokens = {
  surfaceCanvas: '#ffffff',
  surfaceElevated: '#f7f7f8',
  surfaceSubtle: '#efeff1',
  surfaceGlass: 'rgba(246, 246, 248, 0.78)',
  surfaceGlassHover: 'rgba(235, 235, 240, 0.86)',
  borderSubtle: 'rgba(15, 23, 42, 0.09)',
  borderStrong: 'rgba(15, 23, 42, 0.16)',
  textPrimary: '#111214',
  textSecondary: '#5a5d66',
  textMuted: '#8a8e99',
  actionPrimaryBg: '#18181b',
  actionPrimaryHover: '#27272a',
  actionPrimaryActive: '#09090b',
  actionPrimaryText: '#ffffff',
  actionPrimaryMuted: 'rgba(24, 24, 27, 0.08)',
  statusSuccess: '#16a34a',
  statusSuccessBg: '#f0fdf4',
  statusSuccessBorder: '#bbf7d0',
  statusSuccessText: '#15803d',
  statusWarning: '#d97706',
  statusError: '#dc2626',
  statusInfo: '#2563eb',
}

export const DARK_PALETTE: PaletteTokens = {
  surfaceCanvas: '#0f0f11',
  surfaceElevated: '#17171a',
  surfaceSubtle: '#222226',
  surfaceGlass: 'rgba(22, 22, 26, 0.74)',
  surfaceGlassHover: 'rgba(38, 38, 44, 0.82)',
  borderSubtle: 'rgba(255, 255, 255, 0.1)',
  borderStrong: 'rgba(255, 255, 255, 0.18)',
  textPrimary: '#f4f4f6',
  textSecondary: '#a1a4ae',
  textMuted: '#6e727d',
  actionPrimaryBg: '#f4f4f6',
  actionPrimaryHover: '#e4e4e7',
  actionPrimaryActive: '#d4d4d8',
  actionPrimaryText: '#111214',
  actionPrimaryMuted: 'rgba(244, 244, 246, 0.12)',
  statusSuccess: '#22c55e',
  statusSuccessBg: 'rgba(34, 197, 94, 0.14)',
  statusSuccessBorder: 'rgba(34, 197, 94, 0.3)',
  statusSuccessText: '#86efac',
  statusWarning: '#f59e0b',
  statusError: '#ef4444',
  statusInfo: '#60a5fa',
}

export const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Noto Sans CJK SC", sans-serif'

export const MONO_FONT_STACK =
  '"SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'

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
      colorLinkHover: dark ? '#93c5fd' : '#1d4ed8',
      colorInfo: palette.statusInfo,
      colorSuccess: palette.statusSuccess,
      colorSuccessBg: palette.statusSuccessBg,
      colorSuccessBorder: palette.statusSuccessBorder,
      colorSuccessText: palette.statusSuccessText,
      colorWarning: palette.statusWarning,
      colorError: palette.statusError,
      colorTextBase: palette.textPrimary,
      colorText: palette.textPrimary,
      colorTextSecondary: palette.textSecondary,
      colorTextTertiary: palette.textMuted,
      colorBgBase: palette.surfaceCanvas,
      colorBgLayout: palette.surfaceCanvas,
      colorBgContainer: palette.surfaceCanvas,
      colorBgElevated: palette.surfaceElevated,
      colorFillAlter: palette.surfaceSubtle,
      colorBorder: palette.borderSubtle,
      colorBorderSecondary: palette.borderSubtle,
      borderRadius: 8,
      borderRadiusXS: 4,
      borderRadiusSM: 8,
      borderRadiusLG: 12,
      fontFamily: FONT_STACK,
      fontFamilyCode: MONO_FONT_STACK,
    },
    components: {
      Button: {
        borderRadius: 8,
        controlHeight: 36,
        primaryColor: palette.actionPrimaryText,
        defaultShadow: 'none',
        primaryShadow: 'none',
      },
      Descriptions: {
        labelColor: palette.textSecondary,
      },
      Input: {
        borderRadius: 8,
        controlHeight: 38,
      },
      Select: {
        borderRadius: 8,
      },
      Modal: {
        borderRadiusLG: 16,
        contentBg: palette.surfaceElevated,
        headerBg: palette.surfaceElevated,
      },
      Popover: {
        colorBgElevated: palette.surfaceElevated,
      },
      Segmented: {
        trackBg: palette.surfaceSubtle,
        itemColor: palette.textSecondary,
        itemHoverColor: palette.textPrimary,
        itemSelectedBg: dark ? '#2c2c33' : '#ffffff',
        itemSelectedColor: palette.textPrimary,
        borderRadius: 8,
        borderRadiusSM: 6,
      },
    },
  }
}
