import { motion } from 'motion/react'
import { DeleteIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { useI18n } from '@/i18n'
import { formatDual, formatPct } from '@/domain/money'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/state/store'

export function useCurrencyLabels() {
  const { t } = useI18n()
  return { da: t('money.da'), m: t('money.m') }
}

export function MoneyDual({
  amountDa,
  className,
  secondaryClassName,
  emphasis,
  align = 'start',
}: {
  amountDa: number
  className?: string
  secondaryClassName?: string
  emphasis?: 'da' | 'm'
  align?: 'start' | 'end'
}) {
  const settings = useAppStore((state) => state.settings)
  const labels = useCurrencyLabels()
  const dual = formatDual(amountDa, emphasis ?? settings.currency, labels)

  return (
    <span className={cn('flex flex-col', align === 'end' && 'items-end', className)}>
      <span className="tabular-nums font-semibold tracking-[-0.01em]">{dual.primary}</span>
      <span
        className={cn(
          'tabular-nums text-caption font-medium text-muted-foreground',
          secondaryClassName,
        )}
      >
        {dual.secondary}
      </span>
    </span>
  )
}

export function StatusPill() {
  const outboxPending = useAppStore((state) => state.outboxPending)
  const adapterKind = useAppStore((state) => state.adapterKind)
  const syncError = useAppStore((state) => state.syncError)
  const syncing = useAppStore((state) => state.syncing)
  const { t } = useI18n()

  const state =
    adapterKind === 'local'
      ? 'local'
      : syncError
        ? 'error'
        : outboxPending > 0 || syncing
          ? 'queue'
          : 'synced'
  const label = t(
    state === 'error'
      ? 'status.error'
      : state === 'queue'
        ? 'status.queue'
        : state === 'synced'
          ? 'status.synced'
          : 'status.local',
  )

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-[0.6875rem] font-semibold text-muted-foreground">
      <span
        className={cn(
          'size-1.5 rounded-full',
          state === 'error'
            ? 'bg-perte'
            : state === 'queue'
              ? 'bg-capital-bright'
              : 'bg-fayda-bright',
        )}
      />
      {label}
    </span>
  )
}

export function SectionLabel({
  children,
  className,
  trailing,
}: {
  children: ReactNode
  className?: string
  trailing?: ReactNode
}) {
  return (
    <div className={cn('flex items-center justify-between gap-3', className)}>
      <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {children}
      </p>
      {trailing}
    </div>
  )
}

export interface FilterOption<T extends string> {
  value: T
  label: string
  count?: number
}

export function FilterTabs<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  className,
}: {
  options: FilterOption<T>[]
  value: T
  onChange: (value: T) => void
  layoutId: string
  className?: string
}) {
  return (
    <div
      className={cn(
        'no-scrollbar flex w-full gap-0.5 overflow-x-auto rounded-xl bg-secondary/70 p-1',
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors duration-150',
              active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-lg bg-card shadow-card"
                transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.7 }}
              />
            )}
            <span className="relative z-1">{option.label}</span>
            {option.count !== undefined && option.count > 0 && (
              <span
                className={cn(
                  'relative z-1 rounded-full px-1.5 py-0.5 text-[0.5625rem] tabular-nums',
                  active ? 'bg-secondary text-foreground' : 'bg-card/70 text-muted-foreground',
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function Numpad({
  onDigit,
  onBackspace,
  disabled,
  className,
}: {
  onDigit: (digit: string) => void
  onBackspace: () => void
  disabled?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0', '⌫'] as const

  return (
    // A phone keypad reads left-to-right even inside the Arabic RTL interface:
    // without this isolation the CSS grid mirrors 1-2-3 and moves 000/0/⌫.
    // Only the grid is isolated; labels keep the ambient direction.
    <div dir="ltr" className={cn('grid grid-cols-3 gap-2', className)}>
      {keys.map((key) => {
        const isBackspace = key === '⌫'
        return (
          <motion.button
            key={key}
            type="button"
            disabled={disabled}
            whileTap={{ scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 700, damping: 30, mass: 0.5 }}
            onClick={() => (isBackspace ? onBackspace() : onDigit(key))}
            className={cn(
              'flex h-13 select-none items-center justify-center rounded-xl text-[1.375rem] font-semibold tabular-nums text-foreground transition-colors duration-100',
              'bg-card shadow-[inset_0_0_0_1px_var(--border)] active:bg-secondary disabled:opacity-50',
              isBackspace && 'text-muted-foreground',
            )}
            aria-label={isBackspace ? t('common.backspace') : key}
          >
            {isBackspace ? <DeleteIcon className="size-5" aria-hidden="true" /> : key}
          </motion.button>
        )
      })}
    </div>
  )
}

export function PinPad({
  onDigit,
  onBackspace,
  disabled,
}: {
  onDigit: (digit: string) => void
  onBackspace: () => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'] as const

  return (
    // Same RTL isolation as `Numpad`: the 1-2-3 row stays top-left and the
    // empty cell keeps its place in the last row, whatever the page direction.
    <div dir="ltr" className="grid grid-cols-3 gap-x-6 gap-y-3">
      {keys.map((key, index) => {
        if (key === '') return <span key={`empty-${index}`} aria-hidden="true" />
        const isBackspace = key === '⌫'
        return (
          <motion.button
            key={key}
            type="button"
            disabled={disabled}
            whileTap={{ scale: 0.9, backgroundColor: 'var(--secondary)' }}
            transition={{ type: 'spring', stiffness: 700, damping: 28, mass: 0.5 }}
            onClick={() => (isBackspace ? onBackspace() : onDigit(key))}
            className="mx-auto flex size-[4.5rem] select-none items-center justify-center rounded-full text-2xl font-semibold tabular-nums text-foreground disabled:opacity-40"
            aria-label={isBackspace ? t('common.backspace') : key}
          >
            {isBackspace ? <DeleteIcon className="size-6" aria-hidden="true" /> : key}
          </motion.button>
        )
      })}
    </div>
  )
}

export function DeltaPill({ value }: { value: number | null }) {
  const { t } = useI18n()
  if (value == null) return null
  const positive = value >= 0
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold tabular-nums',
        positive ? 'bg-fayda-soft text-fayda' : 'bg-perte-soft text-perte',
      )}
    >
      {positive ? '▲' : '▼'} {formatPct(Math.abs(value))}
      <span className="sr-only"> {t('insights.compare')}</span>
    </span>
  )
}
