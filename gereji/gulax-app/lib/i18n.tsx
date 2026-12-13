"use client"

import { createContext, useContext, useEffect, useState, useCallback } from "react"
import { useRouter } from "next/navigation"
import { TRANSLATIONS, isLang, type Lang } from "./i18n-dict"

type I18nCtx = {
  lang: Lang
  setLang: (code: Lang) => void
  t: (key: string) => string
}

const Ctx = createContext<I18nCtx>({
  lang: "en",
  setLang: () => {},
  t: (k) => TRANSLATIONS.en[k] ?? k,
})

export function LanguageProvider({
  initialLang = "en",
  children,
}: {
  initialLang?: Lang
  children: React.ReactNode
}) {
  const router = useRouter()
  const [lang, setLangState] = useState<Lang>(initialLang)

  useEffect(() => {
    const saved = localStorage.getItem("gereji-lang")
    if (saved && isLang(saved) && saved !== lang) {
      setLangState(saved)
      document.documentElement.lang = saved
      document.cookie = `gereji-lang=${saved}; path=/; max-age=31536000; SameSite=Lax`
    } else {
      document.documentElement.lang = lang
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setLang = useCallback((code: Lang) => {
    setLangState(code)
    localStorage.setItem("gereji-lang", code)
    document.cookie = `gereji-lang=${code}; path=/; max-age=31536000; SameSite=Lax`
    document.documentElement.lang = code
    window.dispatchEvent(new CustomEvent("gereji-lang-change", { detail: code }))
    router.refresh()
  }, [router])

  const t = useCallback(
    (key: string) => TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.en[key] ?? key,
    [lang],
  )

  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>
}

export function useI18n() {
  return useContext(Ctx)
}
