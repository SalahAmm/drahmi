import { motion } from 'motion/react'
import { ShareIcon, SquarePlusIcon } from 'lucide-react'

import { BrandMark } from '@/components/brand'
import { useI18n } from '@/i18n'

export function InstallGate({
  showPreview,
  onPreview,
}: {
  showPreview: boolean
  onPreview: () => void
}) {
  const { t } = useI18n()

  return (
    <div className="safe-top flex min-h-svh flex-col px-6 pb-8">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-1 flex-col justify-center gap-8 py-10"
      >
        <div className="flex flex-col items-center text-center">
          <div className="relative">
            <div className="absolute inset-0 -z-1 scale-150 rounded-full bg-fayda-soft blur-2xl" />
            <BrandMark className="size-16 rounded-[1.375rem]" />
          </div>
          <h1 className="mt-6 max-w-72 text-balance text-h1">{t('install.title')}</h1>
          <p className="mt-3 max-w-80 text-pretty text-body text-muted-foreground">
            {t('install.subtitle')}
          </p>
        </div>

        <div className="mx-auto flex w-full max-w-sm flex-col gap-3">
          <Step
            index={1}
            icon={<ShareIcon className="size-5" strokeWidth={1.8} />}
            text={t('install.step1')}
          />
          <Step
            index={2}
            icon={<SquarePlusIcon className="size-5" strokeWidth={1.8} />}
            text={t('install.step2')}
          />
        </div>

        <div className="mx-auto w-full max-w-sm rounded-2xl bg-card p-4 shadow-card">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-fayda-soft text-fayda">
              <svg viewBox="0 0 24 24" fill="none" className="size-4" aria-hidden="true">
                <path
                  d="M5 12.5 10 17l9-10"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <p className="text-caption leading-relaxed text-muted-foreground">{t('install.why')}</p>
          </div>
        </div>
      </motion.div>

      {showPreview && (
        <div className="flex flex-col items-center gap-2 border-t border-hairline pt-5">
          <button
            type="button"
            onClick={onPreview}
            className="text-caption font-semibold text-muted-foreground underline-offset-4 hover:underline"
          >
            {t('install.preview')}
          </button>
          <p className="text-center text-[0.6875rem] text-faint-foreground">
            {t('install.previewNote')}
          </p>
        </div>
      )}
    </div>
  )
}

function Step({ index, icon, text }: { index: number; icon: React.ReactNode; text: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.08 * index, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="flex items-center gap-3.5 rounded-2xl bg-card p-4 shadow-card"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-foreground">
        {icon}
      </span>
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="mt-0.5 text-caption font-bold tabular-nums text-fayda">{index}</span>
        <p className="text-pretty text-body font-medium leading-snug">{text}</p>
      </div>
    </motion.div>
  )
}
