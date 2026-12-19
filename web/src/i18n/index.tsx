import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { DICT, type Language, type TranslationKey } from './dictionary'

type I18nValue = {
  language: Language
  setLanguage: (lang: Language) => void
  t: (key: TranslationKey) => string
  pick: (vi: string, zh: string) => string
}

const I18nContext = createContext<I18nValue | null>(null)
const STORAGE_KEY = 'oac.language'

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    return stored === 'zh' ? 'zh' : 'vi'
  })

  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem(STORAGE_KEY, language)
  }, [language])

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang)
  }, [])

  const value = useMemo<I18nValue>(
    () => ({
      language,
      setLanguage,
      t: (key: TranslationKey) => DICT[key][language],
      pick: (vi: string, zh: string) => (language === 'zh' ? zh : vi)
    }),
    [language, setLanguage]
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider')
  return ctx
}

export type { Language, TranslationKey }
