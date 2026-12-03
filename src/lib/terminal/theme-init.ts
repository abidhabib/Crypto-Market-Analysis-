/**
 * theme-init — dependency-free theme core shared between the server layout
 * (which injects the pre-paint init script), the client theme store
 * (theme.ts) and the canvas renderers. Kept free of React and 'use client'
 * so app/layout.tsx can import it directly and the node test runner can load
 * the renderers without node_modules installed.
 */

export const THEME_STORAGE_KEY = 'fl-theme'

/** Inline script for app/layout.tsx — runs before first paint (no flash). */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t!=='light'&&t!=='dark')t='dark';document.documentElement.dataset.theme=t;document.documentElement.classList.toggle('dark',t==='dark');}catch(e){document.documentElement.dataset.theme='dark';document.documentElement.classList.add('dark');}})();`

export type ThemeMode = 'dark' | 'light'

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

export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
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
