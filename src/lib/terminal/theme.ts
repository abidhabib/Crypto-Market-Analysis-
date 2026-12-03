'use client'

/**
 * theme — FlowLens day/night mode (React binding).
 *
 * The dependency-free core (mode store, palette) lives in theme-init.ts so
 * the canvas renderers can use it without React. This module adds the React
 * hook and re-exports the core so components keep one import site:
 *  - persisted in localStorage ('fl-theme'), default 'dark'
 *  - applied to <html> as the `dark` class + `data-theme` attribute, and
 *    pre-applied before first paint by the inline script in app/layout.tsx
 *  - components subscribe with useThemeMode(); canvas renderers read
 *    getThemeMode()/chartPalette() at draw time (no remount on toggle).
 */

import { useSyncExternalStore } from 'react'
import { getThemeMode, subscribeTheme, type ThemeMode } from './theme-init.ts'

export { THEME_STORAGE_KEY, getThemeMode, applyThemeMode, toggleThemeMode, chartPalette } from './theme-init.ts'
export type { ThemeMode, ChartPalette } from './theme-init.ts'

/** Reactive theme mode for components; re-renders on toggle. */
export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribeTheme, getThemeMode, () => 'dark' as ThemeMode)
}
