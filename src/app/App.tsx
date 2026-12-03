import { motion, MotionConfig } from 'motion/react'
import { useEffect, useRef, useState } from 'react'

import { BrandMark } from '@/components/brand'
import { ToastProvider } from '@/components/ui/toast'
import { seedDemoData } from '@/data/demo'
import { LockScreen } from '@/features/auth/LockScreen'
import { InstallGate } from '@/features/install/InstallGate'
import { Onboarding } from '@/features/onboarding/Onboarding'
import { I18nProvider, useI18n } from '@/i18n'
import { isIosDevice, isStandalone, readPreviewFlag } from '@/lib/device'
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

  const [preview, setPreview] = useState(readPreviewFlag)
  const demoSeeded = useRef(false)

  useEffect(() => {
    void init()
  }, [init])

  useEffect(() => {
    if (!ready || demoSeeded.current) return
    if (new URLSearchParams(window.location.search).get('demo') !== '1') return
    demoSeeded.current = true
    void seedDemoData(useAppStore.getState().settings).then(() => {
      void useAppStore.getState().refresh()
    })
  }, [ready])

  useEffect(() => {
    const flush = () => {
      const state = useAppStore.getState()
      if (state.adapterKind === 'supabase' && state.outboxPending > 0) {
        void state.syncNow().catch(() => undefined)
      }
    }
    window.addEventListener('online', flush)
    return () => window.removeEventListener('online', flush)
  }, [])

  useThemeEffect()
  useLanguageEffect()

  const needsInstall = isIosDevice() && !isStandalone() && !preview

  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider position="bottom-center">
        <I18nProvider language={settings.language}>
          {!ready ? (
            <Splash />
          ) : loadError ? (
            <LoadError message={loadError} />
          ) : needsInstall ? (
            <InstallGate showPreview={false} onPreview={() => setPreview(true)} />
          ) : !unlocked ? (
            <LockScreen />
          ) : !settings.onboarded ? (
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
        <div className="h-1 w-24 overflow-hidden rounded-full bg-secondary">
          <motion.div
            className="h-full w-1/2 rounded-full bg-fayda"
            animate={{ x: ['-100%', '200%'] }}
            transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
          />
        </div>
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
