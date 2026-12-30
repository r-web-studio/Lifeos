export type PaletteId = 'indigo' | 'emerald' | 'saffron' | 'orchid' | 'midnight'
export type ThemeId = 'plain' | 'girih' | 'mihrab' | 'arabesque'

export type Palette = { id: PaletteId; name: string; note: string; swatch: [string, string, string]; dark?: boolean }
export type Theme = { id: ThemeId; name: string; note: string }

export const PALETTES: Palette[] = [
  { id: 'indigo', name: 'Indigo', note: 'Cool and crisp', swatch: ['#eef0f4', '#2f4bff', '#ff7a5c'] },
  { id: 'emerald', name: 'Emerald', note: 'Calm and green', swatch: ['#edf2ec', '#0d7d5c', '#dd8a1e'] },
  { id: 'saffron', name: 'Saffron', note: 'Warm sand and amber', swatch: ['#f6efe3', '#b4620a', '#1e6f6b'] },
  { id: 'orchid', name: 'Orchid', note: 'Violet and rose', swatch: ['#f3eff8', '#6338c4', '#dc587b'] },
  { id: 'midnight', name: 'Midnight', note: 'Dark, easy on the eyes', swatch: ['#0e1326', '#8b9cff', '#ff8a6e'], dark: true },
]

export const THEMES: Theme[] = [
  { id: 'girih', name: 'Girih stars', note: 'Eight-point star lattice' },
  { id: 'mihrab', name: 'Mihrab arches', note: 'Rows of pointed arches' },
  { id: 'arabesque', name: 'Arabesque', note: 'Interlocking circles' },
  { id: 'plain', name: 'Plain', note: 'No pattern' },
]

export type Settings = { palette: PaletteId; theme: ThemeId; region: string }

export const DEFAULT_SETTINGS: Settings = { palette: 'indigo', theme: 'girih', region: 'tashkent-city' }

export function applyLook(settings: Pick<Settings, 'palette' | 'theme'>) {
  const root = document.documentElement
  root.dataset.palette = settings.palette
  root.dataset.theme = settings.theme
  const palette = PALETTES.find(p => p.id === settings.palette) || PALETTES[0]
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', palette.dark ? '#0e1326' : palette.swatch[0])
}
