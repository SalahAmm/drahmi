import { AnimatePresence, motion } from 'motion/react'
import { ChartColumnBigIcon, ReceiptTextIcon, Settings2Icon, ShoppingBagIcon } from 'lucide-react'
import { useState, type ComponentType } from 'react'

import { StatusPill } from '@/components/controls'
import { Wordmark } from '@/components/brand'
import { InsightsScreen } from '@/features/insights/InsightsScreen'
import { JournalScreen } from '@/features/journal/JournalScreen'
import { SellScreen } from '@/features/sell/SellScreen'
import { SettingsScreen } from '@/features/settings/SettingsScreen'
import { useI18n, type I18nKey } from '@/i18n'
import { cn } from '@/lib/utils'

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

export function AppShell() {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('sell')
  const [settingsOpen, setSettingsOpen] = useState(false)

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
          <SellScreen />
        </div>
        <div hidden={tab !== 'journal'}>
          <JournalScreen />
        </div>
        <div hidden={tab !== 'insights'}>
          <InsightsScreen />
        </div>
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
                onClick={() => {
                  setTab(item.id)
                  window.scrollTo({ top: 0 })
                }}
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
            <SettingsScreen onClose={() => setSettingsOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
