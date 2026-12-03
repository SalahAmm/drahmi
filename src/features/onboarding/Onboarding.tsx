import { AnimatePresence, motion } from 'motion/react'
import { ArrowRightIcon, CheckIcon, GlobeIcon } from 'lucide-react'
import { useState } from 'react'

import { BrandMark, ProductEmblem } from '@/components/brand'
import type { Emblem } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/state/store'

const STEPS: {
  emblem: Emblem
  titleKey: 'onboarding.step1Title' | 'onboarding.step2Title' | 'onboarding.step3Title'
  bodyKey: 'onboarding.step1Body' | 'onboarding.step2Body' | 'onboarding.step3Body'
}[] = [
  { emblem: 'custom', titleKey: 'onboarding.step1Title', bodyKey: 'onboarding.step1Body' },
  { emblem: 'ortho', titleKey: 'onboarding.step2Title', bodyKey: 'onboarding.step2Body' },
  { emblem: 'sommier', titleKey: 'onboarding.step3Title', bodyKey: 'onboarding.step3Body' },
]

export function Onboarding() {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const [phase, setPhase] = useState<'language' | number>('language')

  const finish = () => {
    void updateSettings({ onboarded: true })
  }

  if (phase === 'language') {
    return (
      <div className="safe-top flex min-h-svh flex-col px-6 pb-8">
        <div className="flex flex-1 flex-col justify-center gap-8">
          <div className="flex flex-col items-center text-center">
            <BrandMark className="size-16 rounded-[1.375rem]" />
            <h1 className="mt-6 text-balance text-h1">{t('onboarding.welcome')}</h1>
            <p className="mt-2 text-body font-medium text-muted-foreground">
              {t('onboarding.chooseLanguage')}
            </p>
          </div>

          <div className="mx-auto flex w-full max-w-sm flex-col gap-3">
            <LanguageCard
              active={lang === 'fr'}
              label={t('settings.french')}
              sample="Vendez en 3 taps"
              onClick={() => void updateSettings({ language: 'fr' })}
            />
            <LanguageCard
              active={lang === 'ar'}
              label={t('settings.arabic')}
              sample="بِع في 3 لمسات"
              onClick={() => void updateSettings({ language: 'ar' })}
              rtl
            />
            <p className="text-center text-caption text-faint-foreground">
              {t('onboarding.languageHint')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPhase(0)}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-body-lg font-semibold text-primary-foreground shadow-card transition-transform active:scale-[0.99]"
        >
          {t('onboarding.start')}
          <ArrowRightIcon className="size-5 rtl:rotate-180" aria-hidden="true" />
        </button>
      </div>
    )
  }

  const step = STEPS[phase] ?? STEPS[0]
  if (!step) return null
  const isLast = phase === STEPS.length - 1

  return (
    <div className="safe-top flex min-h-svh flex-col px-6 pb-8">
      <div className="flex items-center justify-between pt-4">
        <span className="flex items-center gap-2 text-caption font-semibold text-muted-foreground">
          <GlobeIcon className="size-4" aria-hidden="true" />
          {settings.shopName}
        </span>
        <button
          type="button"
          onClick={finish}
          className="min-h-11 px-2 text-caption font-semibold text-muted-foreground"
        >
          {t('onboarding.skip')}
        </button>
      </div>

      <div className="flex flex-1 flex-col justify-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={phase}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-center text-center"
          >
            <div className="relative grid size-36 place-items-center rounded-[2.25rem] bg-card shadow-card">
              <div className="absolute inset-3 rounded-[1.75rem] bg-fayda-soft/70" />
              <ProductEmblem emblem={step.emblem} className="relative size-20" />
            </div>
            <h1 className="mt-9 max-w-80 text-balance text-h1">{t(step.titleKey)}</h1>
            <p className="mt-3 max-w-80 text-pretty text-body text-muted-foreground">
              {t(step.bodyKey)}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-center gap-2">
          {STEPS.map((_, index) => (
            <span
              key={index}
              className={cn(
                'h-1.5 rounded-full transition-all duration-300',
                index === phase ? 'w-6 bg-fayda' : 'w-1.5 bg-border',
              )}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => (isLast ? finish() : setPhase(phase + 1))}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-body-lg font-semibold text-primary-foreground shadow-card transition-transform active:scale-[0.99]"
        >
          {isLast ? (
            <>
              {t('onboarding.startSelling')}
              <CheckIcon className="size-5" aria-hidden="true" />
            </>
          ) : (
            <>
              {t('onboarding.next')}
              <ArrowRightIcon className="size-5 rtl:rotate-180" aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </div>
  )
}

function LanguageCard({
  active,
  label,
  sample,
  onClick,
  rtl,
}: {
  active: boolean
  label: string
  sample: string
  onClick: () => void
  rtl?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex min-h-20 items-center justify-between rounded-2xl bg-card px-5 text-start shadow-card transition-[box-shadow,transform] duration-200 active:scale-[0.99]',
        active && 'shadow-[inset_0_0_0_2px_var(--fayda)]',
      )}
    >
      <span className="flex flex-col gap-1">
        <span className="text-h3">{label}</span>
        <span className={cn('text-caption text-muted-foreground', rtl && 'font-arabic')}>
          {sample}
        </span>
      </span>
      <span
        className={cn(
          'grid size-6 place-items-center rounded-full',
          active ? 'bg-fayda text-primary-foreground' : 'bg-secondary',
        )}
      >
        {active && <CheckIcon className="size-4" strokeWidth={3} aria-hidden="true" />}
      </span>
    </button>
  )
}
