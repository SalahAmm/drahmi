import { motion } from 'motion/react'
import { useEffect, useState } from 'react'

import { PinPad } from '@/components/controls'
import { Wordmark } from '@/components/brand'
import { Skeleton } from '@/components/ui/skeleton'
import { hasPinVerifier } from '@/data/pin-verifier'
import { useI18n } from '@/i18n'
import { selectAuthNotice, useAppStore } from '@/state/store'

const PIN_LENGTH = 6

export function LockScreen() {
  const { t } = useI18n()
  const unlock = useAppStore((state) => state.unlock)
  const lock = useAppStore((state) => state.lock)
  const adapterKind = useAppStore((state) => state.adapterKind)
  const authNotice = useAppStore(selectAuthNotice)

  const [pin, setPin] = useState('')
  const [error, setError] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const lockedFor = Math.max(0, Math.ceil((lock.until - now) / 1000))
  // A device that never proved its code online has no offline verifier: the
  // first unlock needs the cloud, and saying so beats a misleading "wrong code".
  const firstOnline = adapterKind === 'supabase' && !hasPinVerifier()

  useEffect(() => {
    if (lockedFor <= 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [lockedFor])

  useEffect(() => {
    if (pin.length !== PIN_LENGTH) return
    let cancelled = false
    setSubmitting(true)
    void unlock(pin).then((valid) => {
      if (cancelled) return
      setSubmitting(false)
      if (!valid) {
        // A network/rotation notice explains the refusal better than "wrong
        // code", and the store did not count it as a failed attempt.
        const notice = useAppStore.getState().authNotice
        setPin('')
        if (!notice) {
          setError(true)
          window.setTimeout(() => setError(false), 1500)
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [pin, unlock])

  const onDigit = (digit: string) => {
    if (submitting || lockedFor > 0) return
    setPin((current) => (current.length < PIN_LENGTH ? current + digit : current))
  }

  const onBackspace = () => {
    if (submitting) return
    setPin((current) => current.slice(0, -1))
  }

  return (
    <div className="relative flex min-h-svh flex-col overflow-hidden px-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 start-1/2 h-72 w-72 -translate-x-1/2 rounded-full bg-fayda-soft blur-3xl"
      />

      <div className="safe-top flex flex-1 flex-col items-center justify-center gap-10 py-12">
        <Wordmark />

        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-h2">{t('auth.title')}</h1>
          <p className="text-caption text-muted-foreground">{t('auth.subtitle')}</p>
        </div>

        <motion.div
          animate={error ? { x: [0, -10, 10, -7, 7, -3, 0] } : { x: 0 }}
          transition={{ duration: 0.45, ease: 'easeInOut' }}
          className="flex items-center gap-3"
          aria-live="polite"
        >
          {Array.from({ length: PIN_LENGTH }).map((_, index) => {
            const filled = index < pin.length
            return (
              <span
                key={index}
                className={
                  error
                    ? 'size-3 rounded-full bg-perte'
                    : filled
                      ? 'size-3 rounded-full bg-fayda shadow-[0_0_0_3px_var(--fayda-soft)]'
                      : 'size-3 rounded-full bg-secondary ring-1 ring-border'
                }
              />
            )
          })}
        </motion.div>

        <div
          className="flex min-h-5 flex-col items-center justify-center gap-1 text-center"
          aria-live="polite"
        >
          {submitting ? (
            <>
              {/* No wheel while checking: a thin shimmer line, then the code
                  opens the shop. The status stays hidden but is announced. */}
              <Skeleton className="h-1 w-28 rounded-full" />
              <span className="sr-only">{t('auth.checking')}</span>
            </>
          ) : lockedFor > 0 ? (
            <p className="text-caption font-semibold text-capital">
              {t('auth.locked', { s: lockedFor })}
            </p>
          ) : error ? (
            <p role="alert" className="text-caption font-semibold text-perte">
              {t('auth.wrong')}
            </p>
          ) : authNotice === 'changed' ? (
            <p role="status" className="text-caption font-semibold text-capital">
              {t('auth.changed')}
            </p>
          ) : authNotice === 'network' ? (
            <p
              role="status"
              className="text-caption font-medium leading-snug text-muted-foreground"
            >
              {t('auth.needNetwork')}
            </p>
          ) : null}
        </div>

        <PinPad
          onDigit={onDigit}
          onBackspace={onBackspace}
          disabled={submitting || lockedFor > 0}
        />
      </div>

      <div className="safe-bottom flex flex-col items-center gap-1.5 pb-4 text-center">
        <p className="text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-faint-foreground">
          {t('auth.brand')}
        </p>
        {firstOnline && (
          <p className="max-w-64 text-[0.6875rem] font-medium leading-snug text-muted-foreground">
            {t('auth.firstOnline')}
          </p>
        )}
        {adapterKind === 'local' && (
          <p className="rounded-full bg-secondary px-3 py-1 text-[0.6875rem] font-medium text-muted-foreground tabular-nums">
            {t('auth.localHint')}
          </p>
        )}
      </div>
    </div>
  )
}
