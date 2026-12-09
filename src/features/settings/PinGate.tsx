import { motion } from 'motion/react'
import { LockIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { PinPad } from '@/components/controls'
import { Skeleton } from '@/components/ui/skeleton'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/state/store'

const PIN_LENGTH = 6

/**
 * The second PIN gate that protects the admin settings. It shares the app
 * lockout with the lock screen: the attempt counter and the countdown live in
 * the store (persisted across gate close/open), so this gate never keeps a
 * parallel one that could reset on remount. Verification is local-first (see
 * the store), so opening settings never waits for the cloud.
 */
export function PinGate({ onSuccess, onClose }: { onSuccess: () => void; onClose: () => void }) {
  const { t } = useI18n()
  const unlockAdmin = useAppStore((state) => state.unlockAdmin)
  // The shared lockout, owned and counted by the store: this gate only renders
  // it. Closing and reopening the gate must not make the keypad usable again.
  const lockUntil = useAppStore((state) => state.lock.until)
  const [pin, setPin] = useState('')
  const [error, setError] = useState(false)
  const [shake, setShake] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [verifying, setVerifying] = useState(false)
  /** Guards against a second submit before `verifying` reaches the keypad. */
  const submitting = useRef(false)

  const lockedFor = Math.max(0, Math.ceil((lockUntil - now) / 1000))

  // Same 500 ms tick as the lock screen: the countdown clears by itself and the
  // keypad becomes usable again without remounting the gate.
  useEffect(() => {
    if (lockedFor <= 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [lockedFor])

  useEffect(() => {
    if (pin.length !== PIN_LENGTH || submitting.current) return
    // Never send a code while the shared lockout is active: the store would
    // refuse it without even checking, and claiming "wrong code" would be a
    // lie. The pad is already disabled; this guards a code completed exactly
    // as the lock lands.
    if (lockedFor > 0) {
      setPin('')
      return
    }
    let cancelled = false
    submitting.current = true
    setVerifying(true)
    void unlockAdmin(pin).then((valid) => {
      if (cancelled) return
      submitting.current = false
      setVerifying(false)
      if (valid) {
        onSuccess()
        return
      }
      // Failures are counted by the store, which owns the lockout: do not
      // duplicate the counting here. When that shared lock is now active, the
      // code was refused unverified — show the countdown, not "wrong code".
      const until = useAppStore.getState().lock.until
      setPin('')
      if (until > Date.now()) {
        setNow(Date.now())
        return
      }
      setError(true)
      setShake((value) => value + 1)
      window.setTimeout(() => setError(false), 1500)
    })
    return () => {
      cancelled = true
    }
  }, [pin, unlockAdmin, onSuccess, lockedFor])

  return (
    <div className="safe-top flex min-h-svh flex-col px-6 pb-8">
      <div className="flex items-center justify-between pt-3">
        <span className="text-caption font-semibold text-muted-foreground">
          {t('settings.adminSession')}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="grid size-11 place-items-center rounded-full bg-secondary"
        >
          <XIcon className="size-4.5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
        <div className="grid size-14 place-items-center rounded-2xl bg-secondary">
          <LockIcon className="size-6 text-muted-foreground" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-h2">{t('settings.pinTitle')}</h1>
          <p className="mt-1 text-caption text-muted-foreground">{t('settings.pinSubtitle')}</p>
        </div>
        <motion.div
          key={shake}
          animate={error ? { x: [0, -8, 8, -5, 5, 0] } : { x: 0 }}
          transition={{ duration: 0.4 }}
          className="flex gap-3"
        >
          {Array.from({ length: 6 }).map((_, index) => (
            <span
              key={index}
              className={cn(
                'size-2.5 rounded-full',
                error ? 'bg-perte' : index < pin.length ? 'bg-fayda' : 'bg-border',
              )}
            />
          ))}
        </motion.div>
        <div
          role="status"
          aria-live="polite"
          className="flex h-4 items-center justify-center text-caption font-semibold text-perte"
        >
          {verifying ? (
            <>
              {/* Same instant-feedback line as the lock screen: no wheel. */}
              <Skeleton className="h-1 w-28 rounded-full" />
              <span className="sr-only">{t('auth.checking')}</span>
            </>
          ) : lockedFor > 0 ? (
            t('auth.locked', { s: lockedFor })
          ) : error ? (
            t('auth.wrong')
          ) : null}
        </div>
        <PinPad
          disabled={lockedFor > 0 || verifying}
          onDigit={(digit) => {
            if (verifying || lockedFor > 0) return
            setPin((current) => (current.length < PIN_LENGTH ? current + digit : current))
          }}
          onBackspace={() => {
            if (verifying || lockedFor > 0) return
            setPin((current) => current.slice(0, -1))
          }}
        />
      </div>
    </div>
  )
}
