import { motion, MotionConfig } from 'motion/react'
import { useEffect, useRef, useState } from 'react'

import { BrandMark } from '@/components/brand'
import { Skeleton } from '@/components/ui/skeleton'
import { ToastProvider } from '@/components/ui/toast'
import { seedDemoData } from '@/data/demo'
import { syncVendeurCatalogue } from '@/data/vendeur-catalogue'
import { LockScreen } from '@/features/auth/LockScreen'
import { InstallGate } from '@/features/install/InstallGate'
import { Onboarding } from '@/features/onboarding/Onboarding'
import { I18nProvider, useI18n } from '@/i18n'
import { isIosDevice, isStandalone, readPreviewFlag } from '@/lib/device'
import { isVendeur } from '@/lib/role'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { AppShell } from './AppShell'

function useThemeEffect() {
  const theme = useAppStore((state) => state.settings.theme)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.classList.toggle('dark', dark)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

function useLanguageEffect() {
  const language = useAppStore((state) => state.settings.language)

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'
  }, [language])
}

export function App() {
  const init = useAppStore((state) => state.init)
  const ready = useAppStore((state) => state.ready)
  const loadError = useAppStore((state) => state.loadError)
  const settings = useAppStore((state) => state.settings)
  const unlocked = useAppStore((state) => state.unlocked)
  const loadLink = useLinkedShopStore((state) => state.loadLink)
  const vendeur = isVendeur()

  const [preview, setPreview] = useState(readPreviewFlag)
  const demoSeeded = useRef(false)

  useEffect(() => {
    void init()
  }, [init])

  useEffect(() => {
    // The linked shop is an owner-only surface: the vendeur build never asks
    // for it, and a discovery failure simply hides the tab.
    if (!ready || !unlocked || vendeur) return
    void loadLink()
  }, [ready, unlocked, vendeur, loadLink])

  useEffect(() => {
    if (!ready || demoSeeded.current) return
    if (vendeur) return
    if (new URLSearchParams(window.location.search).get('demo') !== '1') return
    demoSeeded.current = true
    void seedDemoData(useAppStore.getState().settings).then(() => {
      void useAppStore.getState().refresh()
    })
  }, [ready, vendeur])

  useEffect(() => {
    const flush = () => {
      // `flushNow` ignores the 15 s cooldown: a sale that failed while offline
      // must leave on the first correct opportunity, without a relaunch.
      void useAppStore
        .getState()
        .flushNow()
        .catch(() => undefined)
      // The linked shop's catalogue is a mirror: refresh it when the phone gets
      // its network back, so the employee sells the owner's current prices.
      if (isVendeur()) {
        void syncVendeurCatalogue().then((result) => {
          if (result === 'updated') void useAppStore.getState().refresh()
        })
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') flush()
    }
    window.addEventListener('online', flush)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', flush)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  useThemeEffect()
  useLanguageEffect()

  // The install gate is for a real iPhone Safari first visit only: never in
  // dev mode (a test tab is not a phone to install from), and the gate itself
  // always offers a way through (showPreview below).
  const needsInstall = isIosDevice() && !isStandalone() && !preview && !import.meta.env.DEV

  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider position="bottom-center">
        <I18nProvider language={settings.language}>
          {!ready ? (
            <Splash />
          ) : loadError ? (
            <LoadError message={loadError} />
          ) : needsInstall ? (
            <InstallGate showPreview onPreview={() => setPreview(true)} />
          ) : !unlocked ? (
            <LockScreen />
          ) : !settings.onboarded && !vendeur ? (
            // The vendeur build has no onboarding: its screen copy is the sale
            // surface only, and the shop owner configures it from his phone.
            <Onboarding />
          ) : (
            <AppShell />
          )}
        </I18nProvider>
      </ToastProvider>
    </MotionConfig>
  )
}

function Splash() {
  return (
    <div className="grid min-h-svh place-items-center bg-background">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col items-center gap-4"
      >
        <BrandMark className="size-14 rounded-3xl" />
        {/* The brand stays still while a thin shimmer line says "opening". */}
        <Skeleton className="h-1 w-24 rounded-full" />
      </motion.div>
    </div>
  )
}

function LoadError({ message }: { message: string }) {
  const { t } = useI18n()

  return (
    <div className="grid min-h-svh place-items-center px-8 text-center">
      <div className="flex flex-col items-center gap-3">
        <BrandMark className="size-12 rounded-2xl" />
        <p className="text-h3">{t('toast.error')}</p>
        <p className="max-w-72 text-caption text-muted-foreground">{message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-2 rounded-xl bg-primary px-5 py-3 text-caption font-semibold text-primary-foreground"
        >
          {t('common.retry')}
        </button>
      </div>
    </div>
  )
}
