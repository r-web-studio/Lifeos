import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  isLang, loadLang, localeFor, makeT, saveLang, speechLangFor,
  type Lang, type T,
} from './i18n'

type I18n = {
  lang: Lang
  setLang: (lang: Lang) => void
  /** Translation function for the current language. */
  t: T
  /** BCP-47 locale for dates and numbers, e.g. ru-RU. */
  locale: string
  /** Best default for the dictafone speech picker. */
  speechLang: string
}

const I18nContext = createContext<I18n | null>(null)

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => loadLang())

  const setLang = useCallback((next: Lang) => {
    if (!isLang(next)) return
    setLangState(next)
    saveLang(next)
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const value = useMemo<I18n>(() => ({
    lang,
    setLang,
    t: makeT(lang),
    locale: localeFor(lang),
    speechLang: speechLangFor(lang),
  }), [lang, setLang])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used inside <LanguageProvider>')
  return ctx
}
