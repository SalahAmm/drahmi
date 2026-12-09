import { AnimatePresence, motion } from 'motion/react'
import { ChartColumnBigIcon, ReceiptTextIcon, Settings2Icon, ShoppingBagIcon } from 'lucide-react'
import { lazy, memo, Suspense, useEffect, useState, type ComponentType } from 'react'

import { StatusPill } from '@/components/controls'
import { Wordmark } from '@/components/brand'
import { Skeleton } from '@/components/ui/skeleton'
import { SellScreen } from '@/features/sell/SellScreen'
import { useI18n, type I18nKey } from '@/i18n'
import { cn } from '@/lib/utils'

import { ErrorBoundary } from './ErrorBoundary'

const LazyJournal = lazy(() =>
  import('@/features/journal/JournalScreen').then((module) => ({ default: module.JournalScreen })),
)
const LazyInsights = lazy(() =>
  import('@/features/insights/InsightsScreen').then((module) => ({
    default: module.InsightsScreen,
  })),
)
const LazySettings = lazy(() =>
  import('@/features/settings/SettingsScreen').then((module) => ({
    default: module.SettingsScreen,
  })),
)

/** Fetch the settings chunk before the gear press opens the panel. */
function preloadSettings(): void {
  void import('@/features/settings/SettingsScreen')
}

// Memoized tab roots: switching tabs only toggles visibility, it does not
// re-render an entire screen and its metrics/charts.
const SellTab = memo(SellScreen)
const JournalTab = memo(LazyJournal)
const InsightsTab = memo(LazyInsights)

type Tab = 'sell' | 'journal' | 'insights'

const TABS: {
  id: Tab
  icon: ComponentType<{ className?: string; strokeWidth?: number }>
  key: I18nKey
}[] = [
  { id: 'sell', icon: ShoppingBagIcon, key: 'nav.sell' },
  { id: 'journal', icon: ReceiptTextIcon, key: 'nav.journal' },
  { id: 'insights', icon: ChartColumnBigIcon, key: 'nav.insights' },
]

function TabSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 pt-4" aria-hidden="true">
      <Skeleton className="h-10 rounded-2xl" />
      <Skeleton className="h-44 rounded-[1.5rem]" />
      <Skeleton className="h-28 rounded-[1.5rem]" />
    </div>
  )
}

/** Placeholder for the settings panel: its header plus the first card rows. */
function SettingsSkeleton() {
  return (
    <div className="safe-top flex flex-col gap-3 px-4 pt-4" aria-hidden="true">
      <div className="flex items-center justify-between gap-3 pb-1">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="size-11 rounded-full" />
      </div>
      <Skeleton className="h-24 rounded-[1.5rem]" />
      <Skeleton className="h-24 rounded-[1.5rem]" />
      <Skeleton className="h-24 rounded-[1.5rem]" />
    </div>
  )
}

export function AppShell() {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('sell')
  const [mounted, setMounted] = useState<Record<Tab, boolean>>({
    sell: true,
    journal: false,
    insights: false,
  })
  const [settingsOpen, setSettingsOpen] = useState(false)

  const selectTab = (next: Tab) => {
    setTab(next)
    setMounted((current) => (current[next] ? current : { ...current, [next]: true }))
    window.scrollTo({ top: 0 })
  }

  useEffect(() => {
    // Warm the other tabs after the shop is interactive, without blocking it.
    const tabs = window.setTimeout(() => {
      void import('@/features/journal/JournalScreen')
      void import('@/features/insights/InsightsScreen')
    }, 1500)
    // Settings is one tap away behind the gear and heavier than the tabs:
    // fetch its chunk early so the panel opens without a placeholder flash.
    const settings = window.setTimeout(preloadSettings, 300)
    return () => {
      window.clearTimeout(tabs)
      window.clearTimeout(settings)
    }
  }, [])

  return (
    <div className="min-h-svh bg-background">
      <header className="safe-top sticky top-0 z-30 border-b border-hairline/70 bg-dock backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3 px-4 pb-2.5 pt-1">
          <Wordmark compact />
          <div className="flex items-center gap-2">
            <StatusPill />
            <button
              type="button"
              aria-label={t('nav.settings')}
              onPointerDown={preloadSettings}
              onClick={() => setSettingsOpen(true)}
              className="grid size-11 place-items-center rounded-full bg-secondary text-foreground transition-transform active:scale-95"
            >
              <Settings2Icon className="size-4.5" strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="pb-dock">
        <div hidden={tab !== 'sell'}>
          <SellTab />
        </div>
        {mounted.journal && (
          <div hidden={tab !== 'journal'}>
            <Suspense fallback={<TabSkeleton />}>
              <JournalTab />
            </Suspense>
          </div>
        )}
        {mounted.insights && (
          <div hidden={tab !== 'insights'}>
            <Suspense fallback={<TabSkeleton />}>
              <InsightsTab />
            </Suspense>
          </div>
        )}
      </main>

      <nav
        aria-label={t('nav.label')}
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(env(safe-area-inset-bottom),0.5rem)]"
      >
        <div className="pointer-events-auto mx-auto flex max-w-md items-center justify-around rounded-[1.375rem] border border-hairline/60 bg-dock p-1.5 shadow-float backdrop-blur-xl">
          {TABS.map((item) => {
            const active = item.id === tab
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className="relative flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl"
              >
                {active && (
                  <motion.span
                    layoutId="dock-active"
                    className="absolute inset-0 rounded-2xl bg-secondary"
                    transition={{ type: 'spring', stiffness: 480, damping: 36, mass: 0.7 }}
                  />
                )}
                <span className="relative z-1 flex flex-col items-center gap-0.5">
                  <Icon
                    className={cn(
                      'size-5 transition-colors',
                      active ? 'text-fayda' : 'text-muted-foreground',
                    )}
                    strokeWidth={active ? 2.2 : 1.8}
                    aria-hidden="true"
                  />
                  <span
                    className={cn(
                      'text-[0.625rem] font-semibold tracking-[0.01em]',
                      active ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {t(item.key)}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </nav>

      <AnimatePresence>
        {settingsOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 bg-background"
          >
            <Suspense fallback={<SettingsSkeleton />}>
              <ErrorBoundary>
                <LazySettings onClose={() => setSettingsOpen(false)} />
              </ErrorBoundary>
            </Suspense>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
