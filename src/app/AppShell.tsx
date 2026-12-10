import { AnimatePresence, motion } from 'motion/react'
import {
  ChartColumnBigIcon,
  PackageIcon,
  ReceiptTextIcon,
  Settings2Icon,
  ShoppingBagIcon,
  StoreIcon,
} from 'lucide-react'
import { lazy, memo, Suspense, useEffect, useState, type ComponentType } from 'react'

import { StatusPill } from '@/components/controls'
import { Wordmark } from '@/components/brand'
import { Skeleton } from '@/components/ui/skeleton'
import { SellScreen } from '@/features/sell/SellScreen'
import { useI18n, type I18nKey } from '@/i18n'
import { isVendeur } from '@/lib/role'
import { cn } from '@/lib/utils'
import { useLinkedShopStore } from '@/state/linked-shop'

import { ErrorBoundary } from './ErrorBoundary'

const LazyJournal = lazy(() =>
  import('@/features/journal/JournalScreen').then((module) => ({ default: module.JournalScreen })),
)
/** The linked shop's salesman: his own tickets, never a total. */
const LazyVendeurSales = lazy(() =>
  import('@/features/journal/VendeurSalesScreen').then((module) => ({
    default: module.VendeurSalesScreen,
  })),
)
const LazyInsights = lazy(() =>
  import('@/features/insights/InsightsScreen').then((module) => ({
    default: module.InsightsScreen,
  })),
)
/** The shared stock of the two reserves: owner only, never the vendeur. */
const LazyStock = lazy(() =>
  import('@/features/stock/StockScreen').then((module) => ({ default: module.StockScreen })),
)
const LazyLinked = lazy(() =>
  import('@/features/linked/LinkedShopScreen').then((module) => ({
    default: module.LinkedShopScreen,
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
const VendeurSalesTab = memo(LazyVendeurSales)
const InsightsTab = memo(LazyInsights)
const StockTab = memo(LazyStock)
const LinkedTab = memo(LazyLinked)

type Tab = 'sell' | 'journal' | 'insights' | 'stock' | 'linked'

type TabItem = {
  id: Tab
  icon: ComponentType<{ className?: string; strokeWidth?: number }>
  /** Labels that depend on data (the linked shop's name) pass `label`. */
  key?: I18nKey
  label?: string
}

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

/**
 * Builds the dock for the current application.
 *
 * The owner keeps the selling tabs, the shared stock of the two reserves, and
 * gains « Boutique 2 » only when a link actually exists. The vendeur build has
 * exactly the catalogue and his own tickets: no Bilans, no stock, no gear.
 */
function useTabs(): TabItem[] {
  const linked = useLinkedShopStore((state) => state.link)
  if (isVendeur()) {
    // The salesman gets the counter and his own tickets. No Bilans, no gear.
    return [
      { id: 'sell', icon: ShoppingBagIcon, key: 'nav.sell' },
      { id: 'journal', icon: ReceiptTextIcon, key: 'nav.sales' },
    ]
  }

  return [
    { id: 'sell', icon: ShoppingBagIcon, key: 'nav.sell' },
    { id: 'journal', icon: ReceiptTextIcon, key: 'nav.journal' },
    { id: 'insights', icon: ChartColumnBigIcon, key: 'nav.insights' },
    { id: 'stock', icon: PackageIcon, key: 'nav.stock' },
    ...(linked
      ? [
          {
            id: 'linked' as const,
            icon: StoreIcon,
            label: linked.label || undefined,
            key: linked.label ? undefined : ('nav.linked' as const),
          },
        ]
      : []),
  ]
}

export function AppShell() {
  const { t } = useI18n()
  const tabs = useTabs()
  const [tab, setTab] = useState<Tab>('sell')
  const [mounted, setMounted] = useState<Partial<Record<Tab, boolean>>>({ sell: true })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const vendeur = isVendeur()

  const selectTab = (next: Tab) => {
    setTab(next)
    setMounted((current) => (current[next] ? current : { ...current, [next]: true }))
    window.scrollTo({ top: 0 })
  }

  useEffect(() => {
    // Warm the other tabs after the shop is interactive, without blocking it.
    // The vendeur build never loads the owner-only chunks.
    if (vendeur) return
    const tabsTimer = window.setTimeout(() => {
      void import('@/features/journal/JournalScreen')
      void import('@/features/insights/InsightsScreen')
      void import('@/features/stock/StockScreen')
    }, 1500)
    // Settings is one tap away behind the gear and heavier than the tabs:
    // fetch its chunk early so the panel opens without a placeholder flash.
    const settings = window.setTimeout(preloadSettings, 300)
    return () => {
      window.clearTimeout(tabsTimer)
      window.clearTimeout(settings)
    }
  }, [vendeur])

  return (
    <div className="min-h-svh bg-background">
      <header className="safe-top sticky top-0 z-30 border-b border-hairline/70 bg-dock backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3 px-4 pb-2.5 pt-1">
          <Wordmark compact />
          <div className="flex items-center gap-2">
            <StatusPill />
            {!vendeur && (
              <button
                type="button"
                aria-label={t('nav.settings')}
                onPointerDown={preloadSettings}
                onClick={() => setSettingsOpen(true)}
                className="grid size-11 place-items-center rounded-full bg-secondary text-foreground transition-transform active:scale-95"
              >
                <Settings2Icon className="size-4.5" strokeWidth={1.9} aria-hidden="true" />
              </button>
            )}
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
              {vendeur ? <VendeurSalesTab /> : <JournalTab />}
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
        {mounted.stock && (
          <div hidden={tab !== 'stock'}>
            <Suspense fallback={<TabSkeleton />}>
              {/* A broken ledger projection must never white out the shell. */}
              <ErrorBoundary>
                <StockTab />
              </ErrorBoundary>
            </Suspense>
          </div>
        )}
        {mounted.linked && (
          <div hidden={tab !== 'linked'}>
            <Suspense fallback={<TabSkeleton />}>
              {/* The linked tab reads remote data: a bad payload must never
                  white out the owner's whole shell. */}
              <ErrorBoundary>
                <LinkedTab />
              </ErrorBoundary>
            </Suspense>
          </div>
        )}
      </main>

      <nav
        aria-label={t('nav.label')}
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(env(safe-area-inset-bottom),0.5rem)]"
      >
        <div className="pointer-events-auto mx-auto flex max-w-md items-center justify-around rounded-[1.375rem] border border-hairline/60 bg-dock p-1.5 shadow-float backdrop-blur-xl">
          {tabs.map((item) => {
            const active = item.id === tab
            const Icon = item.icon
            const label = item.label ?? (item.key ? t(item.key) : '')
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
                      'max-w-[4.5rem] truncate text-[0.625rem] font-semibold tracking-[0.01em]',
                      active ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {label}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </nav>

      {!vendeur && (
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
      )}
    </div>
  )
}
