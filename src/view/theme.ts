export type Theme = 'light' | 'dark'

/** Also read by the inline script in index.html, which sets the theme before the first paint. */
export const THEME_STORAGE_KEY = 'live-market-view-theme'

const LIGHT_QUERY = '(prefers-color-scheme: light)'

function stored(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

export function initialTheme(): { theme: Theme; chosen: boolean } {
  const chosen = stored()
  if (chosen) return { theme: chosen, chosen: true }
  return { theme: matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark', chosen: false }
}

export function showTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
}

export function keepTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Private windows can refuse storage; the theme still applies for this visit.
  }
}

export function onSystemTheme(listener: (theme: Theme) => void): () => void {
  const query = matchMedia(LIGHT_QUERY)
  const change = () => listener(query.matches ? 'light' : 'dark')
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}
