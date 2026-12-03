/**
 * theme-init — constants shared between the server layout (which injects
 * the pre-paint init script) and the client theme store (theme.ts).
 * Kept free of 'use client' so app/layout.tsx can import it directly.
 */

export const THEME_STORAGE_KEY = 'fl-theme'

/** Inline script for app/layout.tsx — runs before first paint (no flash). */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t!=='light'&&t!=='dark')t='dark';document.documentElement.dataset.theme=t;document.documentElement.classList.toggle('dark',t==='dark');}catch(e){document.documentElement.dataset.theme='dark';document.documentElement.classList.add('dark');}})();`
