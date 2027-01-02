import type { TextKey } from './i18n'

export type PaletteId = 'linen' | 'forest' | 'sea' | 'rose' | 'sunset' | 'night'
export type ThemeId = 'plain' | 'girih' | 'mihrab' | 'arabesque'

export type Palette = {
  id: PaletteId
  /** i18n keys for the name and the one-line note shown in settings. */
  nameKey: TextKey
  noteKey: TextKey
  swatch: [string, string, string]
  dark?: boolean
}
export type Theme = { id: ThemeId; nameKey: TextKey; noteKey: TextKey }

// Warm, lived-in colours people tend to love: paper, forest, sea, rose, sunset and a soft night.
export const PALETTES: Palette[] = [
  { id: 'linen', nameKey: 'palette.linen', noteKey: 'palette.linen.note', swatch: ['#f4efe6', '#2e5a4c', '#c2643f'] },
  { id: 'forest', nameKey: 'palette.forest', noteKey: 'palette.forest.note', swatch: ['#eef1e8', '#2f5d3a', '#d39a3a'] },
  { id: 'sea', nameKey: 'palette.sea', noteKey: 'palette.sea.note', swatch: ['#edf1f3', '#2b5d7d', '#e08a5b'] },
  { id: 'rose', nameKey: 'palette.rose', noteKey: 'palette.rose.note', swatch: ['#f6eef0', '#8a3d5a', '#3d7a72'] },
  { id: 'sunset', nameKey: 'palette.sunset', noteKey: 'palette.sunset.note', swatch: ['#f8f1e4', '#b0562b', '#3f6f6a'] },
  { id: 'night', nameKey: 'palette.night', noteKey: 'palette.night.note', swatch: ['#14171c', '#e0b07a', '#8fb7a2'], dark: true },
]

export const THEMES: Theme[] = [
  { id: 'girih', nameKey: 'theme.girih', noteKey: 'theme.girih.note' },
  { id: 'mihrab', nameKey: 'theme.mihrab', noteKey: 'theme.mihrab.note' },
  { id: 'arabesque', nameKey: 'theme.arabesque', noteKey: 'theme.arabesque.note' },
  { id: 'plain', nameKey: 'theme.plain', noteKey: 'theme.plain.note' },
]

export type Settings = { palette: PaletteId; theme: ThemeId; region: string }

export const DEFAULT_SETTINGS: Settings = { palette: 'linen', theme: 'girih', region: 'tashkent-city' }

export function applyLook(settings: Pick<Settings, 'palette' | 'theme'>) {
  const root = document.documentElement
  root.dataset.palette = settings.palette
  root.dataset.theme = settings.theme
  const palette = PALETTES.find(p => p.id === settings.palette) || PALETTES[0]
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', palette.swatch[0])
}
