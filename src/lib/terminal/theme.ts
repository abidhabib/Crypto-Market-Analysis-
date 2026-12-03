'use client'

/**
 * theme — FlowLens day/night mode.
 *
 * One source of truth for the terminal's colour mode:
 *  - persisted in localStorage ('fl-theme'), default 'dark'
 *  - applied to <html> as the `dark` class + `data-theme` attribute by
 *    applyThemeMode(), and pre-applied before first paint by the inline
 *    script in app/layout.tsx (no flash)
 *  - React components subscribe with useThemeMode(); canvas renderers
 *    read getThemeMode()/chartPalette() at draw time so they follow the
 *    toggle without a remount.
 */

import { useSyncExternalStore } from 'react'
import { THEME_STORAGE_KEY } from './theme-init.ts'

export type ThemeMode = 'dark' | 'light'

export { THEME_STORAGE_KEY }

let mode: ThemeMode = 'dark'
let initialized = false
const listeners = new Set<() => void>()

function readInitialMode(): ThemeMode {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.dataset.theme
    if (attr === 'light' || attr === 'dark') return attr
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY)
      if (stored === 'light' || stored === 'dark') return stored
    } catch { /* storage unavailable */ }
  }
  return 'dark'
}

export function getThemeMode(): ThemeMode {
  if (!initialized && typeof window !== 'undefined') {
    mode = readInitialMode()
    initialized = true
  }
  return mode
}

export function applyThemeMode(next: ThemeMode) {
  mode = next
  initialized = true
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = next
    document.documentElement.classList.toggle('dark', next === 'dark')
  }
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(THEME_STORAGE_KEY, next) } catch { /* ignore */ }
  }
  for (const fn of listeners) fn()
}

export function toggleThemeMode() {
  applyThemeMode(getThemeMode() === 'dark' ? 'light' : 'dark')
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** Reactive theme mode for components; re-renders on toggle. */
export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribe, getThemeMode, () => 'dark' as ThemeMode)
}

export interface ChartPalette {
  bg: string
  grid: string
  text: string
  crosshair: string
  crosshairLabel: string
}

/** Canvas / lightweight-charts colours per mode (DOM chrome uses CSS vars). */
export function chartPalette(m: ThemeMode = getThemeMode()): ChartPalette {
  return m === 'dark'
    ? { bg: '#060a13', grid: '#141d31', text: '#8fa1bd', crosshair: '#3a4a6b', crosshairLabel: '#1c2a44' }
    : { bg: '#ffffff', grid: '#e3e9f2', text: '#5d6b82', crosshair: '#b6c2d6', crosshairLabel: '#dbe3ef' }
}
