import { motion } from 'motion/react'
import {
  ChevronRightIcon,
  DownloadIcon,
  KeyRoundIcon,
  LockIcon,
  RefreshCwIcon,
  UploadIcon,
  XIcon,
} from 'lucide-react'
import { useEffect, useState, type ChangeEvent } from 'react'

import { ProductEmblem } from '@/components/brand'
import { PinPad, SectionLabel } from '@/components/controls'
import {
  Drawer,
  DrawerClose,
  DrawerFooter,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from '@/components/ui/drawer'
import { toastManager } from '@/components/ui/toast'
import { formatNumber } from '@/domain/money'
import type { Availability, Emblem, Family, Product, Variant } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/state/store'

const FAMILIES: { id: Family; key: 'family.matelas' | 'family.lits' | 'family.autre' }[] = [
  { id: 'matelas', key: 'family.matelas' },
  { id: 'lits', key: 'family.lits' },
  { id: 'autre', key: 'family.autre' },
]

const EMBLEMS: Emblem[] = [
  'ortho',
  'springs',
  'kids',
  'capitonne',
  'coffre',
  'sommier',
  'pillow',
  'custom',
]

export function SettingsScreen({ onClose }: { onClose: () => void }) {
  const adminUntil = useAppStore((state) => state.adminUntil)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (adminUntil == null) return
    const remaining = Math.max(0, adminUntil - Date.now())
    const timer = window.setTimeout(() => setNow(Date.now()), remaining + 50)
    return () => window.clearTimeout(timer)
  }, [adminUntil])

  const admin = adminUntil != null && adminUntil > now

  if (!admin) {
    return <PinGate onSuccess={() => setNow(Date.now())} onClose={onClose} />
  }

  return <SettingsContent onClose={onClose} />
}

function PinGate({ onSuccess, onClose }: { onSuccess: () => void; onClose: () => void }) {
  const { t } = useI18n()
  const unlockAdmin = useAppStore((state) => state.unlockAdmin)
  const [pin, setPin] = useState('')
  const [error, setError] = useState(false)
  const [shake, setShake] = useState(0)
  const [failed, setFailed] = useState(0)
  const [lockUntil, setLockUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  const lockedFor = Math.max(0, Math.ceil((lockUntil - now) / 1000))

  useEffect(() => {
    if (lockedFor <= 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [lockedFor])

  useEffect(() => {
    if (pin.length !== 6) return
    void unlockAdmin(pin).then((valid) => {
      if (valid) {
        onSuccess()
      } else {
        const next = failed + 1
        setError(true)
        setShake((value) => value + 1)
        setPin('')
        window.setTimeout(() => setError(false), 1500)
        if (next >= 10) {
          setLockUntil(Date.now() + 5 * 60_000)
          setFailed(0)
        } else {
          if (next >= 5) setLockUntil(Date.now() + 30_000)
          setFailed(next)
        }
      }
    })
  }, [pin, unlockAdmin, onSuccess, failed])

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
        <div role="status" aria-live="polite" className="h-4 text-caption font-semibold text-perte">
          {lockedFor > 0 ? t('auth.locked', { s: lockedFor }) : error ? t('auth.wrong') : ''}
        </div>
        <PinPad
          disabled={lockedFor > 0}
          onDigit={(digit) => setPin((current) => (current.length < 6 ? current + digit : current))}
          onBackspace={() => setPin((current) => current.slice(0, -1))}
        />
      </div>
    </div>
  )
}

function SettingsContent({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const products = useAppStore((state) => state.products)
  const variants = useAppStore((state) => state.variants)
  const outboxPending = useAppStore((state) => state.outboxPending)
  const adapterKind = useAppStore((state) => state.adapterKind)
  const syncing = useAppStore((state) => state.syncing)
  const syncError = useAppStore((state) => state.syncError)
  const lastSyncedAt = useAppStore((state) => state.lastSyncedAt)
  const restoreFromCloud = useAppStore((state) => state.restoreFromCloud)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const exportBackup = useAppStore((state) => state.exportBackup)
  const importBackup = useAppStore((state) => state.importBackup)
  const resetData = useAppStore((state) => state.resetData)
  const syncNow = useAppStore((state) => state.syncNow)
  const lockNow = useAppStore((state) => state.lockNow)
  const lockAdmin = useAppStore((state) => state.lockAdmin)

  const [editing, setEditing] = useState<{ product: Product | null } | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [pendingImport, setPendingImport] = useState<string | null>(null)
  const [shopName, setShopName] = useState(settings.shopName)
  const [floatInput, setFloatInput] = useState(String(settings.floatDa))

  const close = () => {
    lockAdmin()
    onClose()
  }

  const handleExport = async () => {
    const json = await exportBackup()
    const file = new File(
      [json],
      `drahmi-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`,
      {
        type: 'application/json',
      },
    )
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean
      share?: (data: { files: File[]; title?: string }) => Promise<void>
    }
    try {
      if (nav.canShare?.({ files: [file] }) && nav.share) {
        await nav.share({ files: [file], title: 'Drahmi' })
      } else {
        const url = URL.createObjectURL(file)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = file.name
        anchor.click()
        URL.revokeObjectURL(url)
      }
      toastManager.add({ title: t('settings.exportDone'), type: 'success' })
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
    }
  }

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const text = await file.text()
    setPendingImport(text)
    event.target.value = ''
  }

  const confirmImport = async () => {
    if (!pendingImport) return
    try {
      await importBackup(pendingImport)
      toastManager.add({ title: t('settings.importDone'), type: 'success' })
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
    }
    setPendingImport(null)
  }

  return (
    <div className="safe-top flex h-svh flex-col">
      <header className="flex items-center justify-between gap-3 px-4 pb-2 pt-2">
        <h1 className="text-h2">{t('settings.title')}</h1>
        <button
          type="button"
          onClick={close}
          aria-label={t('common.close')}
          className="grid size-11 place-items-center rounded-full bg-secondary"
        >
          <XIcon className="size-4.5" aria-hidden="true" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 pb-16">
        <div className="flex flex-col gap-4">
          <Card title={t('settings.shop')}>
            <Field label={t('settings.shopName')}>
              <input
                value={shopName}
                aria-label={t('settings.shopName')}
                onChange={(event) => setShopName(event.target.value)}
                onBlur={() =>
                  void updateSettings({ shopName: shopName.trim() || 'Literie & Lits' })
                }
                className="h-11 w-full rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </Field>
          </Card>

          <PinChangeCard />

          <Card title={t('settings.cash')}>
            <Field label={t('settings.float')}>
              <input
                value={floatInput}
                aria-label={t('settings.float')}
                onChange={(event) => setFloatInput(event.target.value.replace(/\D/g, ''))}
                onBlur={() =>
                  void updateSettings({
                    floatDa: Number.parseInt(floatInput || '0', 10) || 0,
                  })
                }
                inputMode="numeric"
                className="h-11 w-full rounded-xl bg-secondary px-3 text-body font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </Field>
            <Field label={t('settings.dayStart')}>
              <div className="grid grid-cols-3 gap-2">
                {[0, 2, 4].map((hour) => (
                  <Choice
                    key={hour}
                    active={settings.dayStartHour === hour}
                    onClick={() => void updateSettings({ dayStartHour: hour })}
                  >
                    {t('settings.hour', { h: hour })}
                  </Choice>
                ))}
              </div>
            </Field>
          </Card>

          <Card title={t('settings.display')}>
            <Field label={t('settings.language')}>
              <div className="grid grid-cols-2 gap-2">
                {(['fr', 'ar'] as const).map((option) => (
                  <Choice
                    key={option}
                    active={settings.language === option}
                    onClick={() => void updateSettings({ language: option })}
                  >
                    {t(option === 'fr' ? 'settings.french' : 'settings.arabic')}
                  </Choice>
                ))}
              </div>
            </Field>

            <Field label={t('settings.theme')}>
              <div className="grid grid-cols-3 gap-2">
                {(['light', 'dark', 'system'] as const).map((option) => (
                  <Choice
                    key={option}
                    active={settings.theme === option}
                    onClick={() => void updateSettings({ theme: option })}
                  >
                    {t(
                      option === 'light'
                        ? 'settings.light'
                        : option === 'dark'
                          ? 'settings.dark'
                          : 'settings.system',
                    )}
                  </Choice>
                ))}
              </div>
            </Field>

            <Field label={t('settings.currency')}>
              <div className="grid grid-cols-2 gap-2">
                {(['da', 'm'] as const).map((option) => (
                  <Choice
                    key={option}
                    active={settings.currency === option}
                    onClick={() => void updateSettings({ currency: option })}
                  >
                    {t(option === 'da' ? 'settings.currencyDa' : 'settings.currencyM')}
                  </Choice>
                ))}
              </div>
            </Field>
          </Card>

          <Card title={t('settings.data')}>
            {pendingImport ? (
              <div className="flex flex-col gap-2 rounded-xl bg-capital-soft p-3">
                <p className="text-caption font-semibold text-capital">
                  {t('settings.importConfirm')}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingImport(null)}
                    className="h-11 flex-1 rounded-lg bg-card text-caption font-semibold"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmImport()}
                    className="h-11 flex-1 rounded-lg bg-capital text-caption font-semibold text-white"
                  >
                    {t('settings.import')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleExport()}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-secondary text-caption font-semibold"
                >
                  <DownloadIcon className="size-4" aria-hidden="true" />
                  {t('settings.export')}
                </button>
                <label className="flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-secondary text-caption font-semibold">
                  <UploadIcon className="size-4" aria-hidden="true" />
                  {t('settings.import')}
                  <input
                    type="file"
                    accept="application/json"
                    className="sr-only"
                    onChange={(event) => void handleImport(event)}
                  />
                </label>
              </div>
            )}
            <p className="text-[0.625rem] leading-relaxed text-faint-foreground">
              {t('settings.dataWarning')}
            </p>

            <div className="h-px bg-hairline" />

            {confirmReset ? (
              <div className="flex flex-col gap-2 rounded-xl bg-perte-soft p-3">
                <p className="text-caption font-semibold text-perte">
                  {t('settings.resetConfirm')}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="h-11 flex-1 rounded-lg bg-card text-caption font-semibold"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void resetData().then(() => {
                        setConfirmReset(false)
                        toastManager.add({ title: t('settings.resetDone'), type: 'success' })
                      })
                    }}
                    className="h-11 flex-1 rounded-lg bg-perte text-caption font-semibold text-white"
                  >
                    {t('settings.reset')}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="h-11 w-full rounded-xl bg-perte-soft text-caption font-semibold text-perte"
              >
                {t('settings.reset')}
              </button>
            )}
          </Card>

          <Card title={t('settings.sync')}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-caption font-medium text-muted-foreground">
                {adapterKind === 'supabase' ? t('settings.connected') : t('settings.local')}
              </span>
              {adapterKind === 'supabase' && (
                <span className="rounded-full bg-secondary px-2.5 py-1 text-[0.625rem] font-semibold tabular-nums text-muted-foreground">
                  {t('settings.queue', { n: outboxPending })}
                </span>
              )}
            </div>

            {adapterKind === 'supabase' && (
              <>
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'size-2 rounded-full',
                      syncError
                        ? 'bg-perte'
                        : outboxPending > 0 || syncing
                          ? 'bg-capital-bright'
                          : 'bg-fayda-bright',
                    )}
                  />
                  <span className="text-caption font-semibold">
                    {syncError
                      ? t('settings.syncError')
                      : outboxPending > 0 || syncing
                        ? t('settings.syncPending')
                        : t('settings.syncOk')}
                  </span>
                  {lastSyncedAt && !syncError && (
                    <span className="ms-auto text-[0.625rem] tabular-nums text-faint-foreground">
                      {t('settings.lastSync', {
                        time: new Date(lastSyncedAt).toLocaleTimeString(
                          lang === 'ar' ? 'ar-DZ' : 'fr-FR',
                          { hour: '2-digit', minute: '2-digit' },
                        ),
                      })}
                    </span>
                  )}
                </div>

                {syncError && (
                  <p className="rounded-lg bg-perte-soft px-2.5 py-2 text-[0.6875rem] leading-snug text-perte">
                    {t('settings.syncErrorDetail', { message: syncError.slice(0, 140) })}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() =>
                    void syncNow().then(() => {
                      const error = useAppStore.getState().syncError
                      toastManager.add({
                        title: error ? t('toast.error') : t('toast.saved'),
                        type: error ? 'error' : 'success',
                      })
                    })
                  }
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-secondary text-caption font-semibold"
                >
                  <RefreshCwIcon className="size-4" aria-hidden="true" />
                  {t('settings.syncNow')}
                </button>

                {confirmRestore ? (
                  <div className="flex flex-col gap-2 rounded-xl bg-perte-soft p-3">
                    <p className="text-[0.75rem] font-medium leading-snug text-perte">
                      {t('settings.restoreCloudConfirm')}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmRestore(false)}
                        className="h-10 flex-1 rounded-lg bg-card text-caption font-semibold"
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRestore(false)
                          void restoreFromCloud().then((ok) => {
                            toastManager.add({
                              title: ok
                                ? t('settings.restoreDone')
                                : t('settings.restoreUnavailable'),
                              type: ok ? 'success' : 'error',
                            })
                          })
                        }}
                        className="h-10 flex-1 rounded-lg bg-perte text-caption font-semibold text-white"
                      >
                        {t('settings.restoreCloud')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRestore(true)}
                    className="h-10 rounded-xl bg-secondary text-[0.75rem] font-semibold text-muted-foreground"
                  >
                    {t('settings.restoreCloud')}
                  </button>
                )}
              </>
            )}
          </Card>

          <Card title={t('settings.costTitle')}>
            <p className="text-caption leading-snug text-muted-foreground">
              {t('settings.costHelp')}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {products.map((product) => {
                const missing = variants.filter(
                  (variant) => variant.productId === product.id && variant.costPriceDa == null,
                ).length
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => setEditing({ product })}
                    className="flex min-h-12 flex-col items-start justify-center rounded-xl bg-secondary px-3 py-2 text-start"
                  >
                    <span className="line-clamp-1 text-caption font-semibold">
                      {product.nameFr}
                    </span>
                    <span
                      className={cn(
                        'text-[0.625rem] font-medium',
                        missing > 0 ? 'text-capital' : 'text-fayda',
                      )}
                    >
                      {missing > 0 ? `${missing} ${t('settings.costToDefine').toLowerCase()}` : '✓'}
                    </span>
                  </button>
                )
              })}
            </div>
          </Card>

          <Card title={t('settings.catalog')}>
            <div className="flex flex-col gap-2">
              {products.length === 0 ? (
                <p className="text-caption text-muted-foreground">{t('settings.noProducts')}</p>
              ) : (
                [...products]
                  .sort((a, b) => a.sortOrder - b.sortOrder)
                  .map((product) => {
                    const owned = variants.filter((variant) => variant.productId === product.id)
                    const prices = owned.map((variant) => variant.sellPriceDa)
                    const min = prices.length > 0 ? Math.min(...prices) : 0
                    return (
                      <button
                        key={product.id}
                        type="button"
                        onClick={() => setEditing({ product })}
                        className="flex items-center gap-3 rounded-xl bg-secondary/60 px-3 py-2.5 text-start"
                      >
                        <span className="grid size-11 place-items-center rounded-lg bg-card">
                          <ProductEmblem emblem={product.emblem} className="size-7" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-caption font-semibold">
                            {lang === 'ar' ? product.nameAr : product.nameFr}
                          </span>
                          <span className="block text-[0.625rem] text-muted-foreground">
                            {t('sell.sizes', { n: owned.length })} · {formatNumber(min)} DA
                          </span>
                        </span>
                        <ChevronRightIcon
                          className="size-4 text-muted-foreground rtl:rotate-180"
                          aria-hidden="true"
                        />
                      </button>
                    )
                  })
              )}
            </div>
            <button
              type="button"
              onClick={() => setEditing({ product: null })}
              className="h-11 rounded-xl bg-foreground text-caption font-semibold text-background"
            >
              {t('settings.addProduct')}
            </button>
          </Card>

          <Card title={t('settings.about')}>
            <p className="text-caption text-muted-foreground">
              {t('common.version', { v: '0.1.0' })}
            </p>
            <p className="text-[0.625rem] text-faint-foreground">{t('settings.dataWarning')}</p>
            <button
              type="button"
              onClick={() => lockNow()}
              className="h-11 rounded-xl bg-secondary text-caption font-semibold"
            >
              {t('settings.lockNow')}
            </button>
          </Card>
        </div>
      </div>

      <ProductEditor
        open={editing !== null}
        product={editing?.product ?? null}
        onClose={() => setEditing(null)}
      />
    </div>
  )
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-card">
      <SectionLabel>{title}</SectionLabel>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[0.625rem] font-semibold text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function PinChangeCard() {
  const { t } = useI18n()
  const adapterKind = useAppStore((state) => state.adapterKind)
  const changePin = useAppStore((state) => state.changePin)
  const [open, setOpen] = useState(false)
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // The PIN is a cloud secret; the local demo adapter cannot change it.
  if (adapterKind !== 'supabase') return null

  const digits = (value: string) => value.replace(/\D/g, '').slice(0, 6)
  const complete = currentPin.length === 6 && newPin.length === 6 && confirmPin.length === 6

  const close = () => {
    setOpen(false)
    setCurrentPin('')
    setNewPin('')
    setConfirmPin('')
    setError(null)
  }

  const submit = async () => {
    if (!complete || saving) return
    if (newPin !== confirmPin) {
      setError(t('settings.pinMismatch'))
      return
    }
    if (newPin === currentPin) {
      setError(t('settings.pinUnchanged'))
      return
    }
    setSaving(true)
    setError(null)
    const result = await changePin(currentPin, newPin)
    setSaving(false)
    if (result.ok) {
      toastManager.add({ title: t('settings.pinChanged'), type: 'success' })
      close()
      return
    }
    const message =
      result.reason === 'invalid_code'
        ? t('settings.pinWrong')
        : result.reason === 'invalid_new_code'
          ? t('settings.pinWeak')
          : result.reason === 'rate_limited'
            ? t('settings.pinRateLimited')
            : result.reason === 'offline'
              ? t('settings.pinOffline')
              : t('settings.pinError')
    setError(message)
  }

  return (
    <Card title={t('settings.pinCode')}>
      {!open ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <span className="text-caption font-semibold">{t('settings.security')}</span>
            <span className="text-[0.6875rem] leading-snug text-muted-foreground">
              {t('settings.pinHint')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-secondary px-3 text-caption font-semibold"
          >
            <KeyRoundIcon className="size-4" aria-hidden="true" />
            {t('settings.changePin')}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label={t('settings.currentPin')}>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={currentPin}
              aria-label={t('settings.currentPin')}
              onChange={(event) => setCurrentPin(digits(event.target.value))}
              className="h-11 w-full rounded-xl bg-secondary px-3 text-body tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.newPin')}>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={newPin}
              aria-label={t('settings.newPin')}
              onChange={(event) => setNewPin(digits(event.target.value))}
              className="h-11 w-full rounded-xl bg-secondary px-3 text-body tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.confirmPin')}>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={confirmPin}
              aria-label={t('settings.confirmPin')}
              onChange={(event) => setConfirmPin(digits(event.target.value))}
              className="h-11 w-full rounded-xl bg-secondary px-3 text-body tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          {error && (
            <p role="alert" className="text-[0.6875rem] font-medium text-perte">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={close}
              disabled={saving}
              className="h-11 flex-1 rounded-xl bg-secondary text-caption font-semibold"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!complete || saving}
              className="h-11 flex-1 rounded-xl bg-fayda text-caption font-semibold text-white disabled:opacity-40"
            >
              {saving ? '…' : t('settings.pinSave')}
            </button>
          </div>
        </div>
      )}
    </Card>
  )
}

function Choice({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex h-11 items-center justify-center rounded-xl text-caption font-semibold transition-colors',
        active ? 'bg-foreground text-background' : 'bg-secondary text-foreground',
      )}
    >
      {children}
    </button>
  )
}

function ProductEditor({
  open,
  product,
  onClose,
}: {
  open: boolean
  product: Product | null
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const variants = useAppStore((state) => state.variants)
  const saveProduct = useAppStore((state) => state.saveProduct)
  const deleteProduct = useAppStore((state) => state.deleteProduct)

  const [nameFr, setNameFr] = useState('')
  const [nameAr, setNameAr] = useState('')
  const [family, setFamily] = useState<Family>('matelas')
  const [emblem, setEmblem] = useState<Emblem>('ortho')
  const [drafts, setDrafts] = useState<Variant[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    if (product) {
      setNameFr(product.nameFr)
      setNameAr(product.nameAr)
      setFamily(product.family)
      setEmblem(product.emblem)
      setDrafts(
        variants
          .filter((variant) => variant.productId === product.id)
          .sort((a, b) => a.sortOrder - b.sortOrder),
      )
    } else {
      setNameFr('')
      setNameAr('')
      setFamily('matelas')
      setEmblem('ortho')
      setDrafts([
        {
          id: crypto.randomUUID(),
          productId: '',
          sizeLabel: '160×190',
          sellPriceDa: 0,
          costPriceDa: null,
          availability: 'stock',
          isDefault: true,
          sortOrder: 0,
          updatedAt: new Date().toISOString(),
        },
      ])
    }
    setConfirmDelete(false)
  }, [open, product, variants])

  if (!open) return null

  const productId = product?.id ?? crypto.randomUUID()

  const save = async () => {
    if (!nameFr.trim() || drafts.length === 0) {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      return
    }
    const now = new Date().toISOString()
    const nextProduct: Product = {
      id: productId,
      nameFr: nameFr.trim(),
      nameAr: nameAr.trim() || nameFr.trim(),
      family,
      emblem,
      pinned: product?.pinned ?? false,
      sortOrder: product?.sortOrder ?? 99,
      createdAt: product?.createdAt ?? now,
      updatedAt: now,
    }
    const nextVariants = drafts.map((variant, index) => ({
      ...variant,
      productId,
      isDefault: variant.isDefault || index === 0,
      sortOrder: index,
      updatedAt: now,
    }))
    await saveProduct(nextProduct, nextVariants)
    toastManager.add({ title: t('toast.saved'), type: 'success' })
    onClose()
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <DrawerTitle className="text-h3">
              {product ? t('settings.editProduct') : t('settings.addProduct')}
            </DrawerTitle>
            <DrawerClose
              className="grid size-11 place-items-center rounded-full bg-secondary"
              aria-label={t('common.close')}
            >
              <XIcon className="size-4.5" aria-hidden="true" />
            </DrawerClose>
          </div>
        </DrawerHeader>
        <DrawerPanel className="flex flex-col gap-4 px-5 pb-2 pt-0">
          <Field label={t('settings.productNameFr')}>
            <input
              value={nameFr}
              aria-label={t('settings.productNameFr')}
              onChange={(event) => setNameFr(event.target.value)}
              className="h-11 rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.productNameAr')}>
            <input
              value={nameAr}
              aria-label={t('settings.productNameAr')}
              onChange={(event) => setNameAr(event.target.value)}
              dir="rtl"
              className="h-11 rounded-xl bg-secondary px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.family')}>
            <div className="grid grid-cols-3 gap-2">
              {FAMILIES.map((item) => (
                <Choice
                  key={item.id}
                  active={family === item.id}
                  onClick={() => setFamily(item.id)}
                >
                  {item.id === 'lits' ? t('sell.bedsShort') : t(item.key)}
                </Choice>
              ))}
            </div>
          </Field>
          <Field label={t('settings.emblem')}>
            <div className="grid grid-cols-4 gap-2">
              {EMBLEMS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setEmblem(item)}
                  aria-label={t(`emblem.${item}`)}
                  className={cn(
                    'grid h-12 place-items-center rounded-xl transition-colors',
                    emblem === item
                      ? 'bg-fayda-soft shadow-[inset_0_0_0_2px_var(--fayda)]'
                      : 'bg-secondary',
                  )}
                >
                  <ProductEmblem emblem={item} className="size-8" />
                </button>
              ))}
            </div>
          </Field>

          <Field label={t('settings.variants')}>
            <div className="flex flex-col gap-2">
              {drafts.map((variant, index) => (
                <div key={variant.id} className="rounded-xl bg-secondary/60 p-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      value={variant.sizeLabel}
                      aria-label={`${t('settings.variants')} ${index + 1}`}
                      dir="ltr"
                      onChange={(event) =>
                        setDrafts((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, sizeLabel: event.target.value } : item,
                          ),
                        )
                      }
                      className="h-9 min-w-0 flex-1 rounded-lg bg-card px-2 text-caption font-semibold outline-none"
                      placeholder="160×190"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((current) =>
                          current.map((item, itemIndex) => ({
                            ...item,
                            isDefault: itemIndex === index,
                          })),
                        )
                      }
                      aria-pressed={variant.isDefault}
                      className={cn(
                        'grid size-11 place-items-center rounded-lg text-[0.625rem] font-bold',
                        variant.isDefault
                          ? 'bg-fayda text-primary-foreground'
                          : 'bg-card text-muted-foreground',
                      )}
                    >
                      {variant.isDefault ? '★' : '☆'}
                    </button>
                    {drafts.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((current) =>
                            current.filter((_, itemIndex) => itemIndex !== index),
                          )
                        }
                        className="grid size-11 place-items-center rounded-lg bg-card text-perte"
                        aria-label={t('sheet.remove')}
                      >
                        <XIcon className="size-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[0.5625rem] font-medium text-muted-foreground">
                        {t('settings.sellPrice')}
                      </span>
                      <input
                        value={variant.sellPriceDa || ''}
                        aria-label={`${t('settings.sellPrice')} ${variant.sizeLabel}`}
                        onChange={(event) =>
                          setDrafts((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? {
                                    ...item,
                                    sellPriceDa:
                                      Number.parseInt(event.target.value || '0', 10) || 0,
                                  }
                                : item,
                            ),
                          )
                        }
                        inputMode="numeric"
                        className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[0.5625rem] font-medium text-muted-foreground">
                        {t('settings.costPrice')}
                      </span>
                      <input
                        value={variant.costPriceDa ?? ''}
                        aria-label={`${t('settings.costPrice')} ${variant.sizeLabel}`}
                        placeholder={t('settings.costToDefine')}
                        onChange={(event) =>
                          setDrafts((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? {
                                    ...item,
                                    costPriceDa:
                                      event.target.value === ''
                                        ? null
                                        : Number.parseInt(event.target.value, 10) || 0,
                                  }
                                : item,
                            ),
                          )
                        }
                        inputMode="numeric"
                        className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none"
                      />
                    </label>
                  </div>
                  <div className="mt-2 flex gap-2">
                    {(['stock', 'commande'] as Availability[]).map((availability) => (
                      <button
                        key={availability}
                        type="button"
                        onClick={() =>
                          setDrafts((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index ? { ...item, availability } : item,
                            ),
                          )
                        }
                        aria-pressed={variant.availability === availability}
                        className={cn(
                          'h-8 flex-1 rounded-lg text-[0.625rem] font-semibold',
                          variant.availability === availability
                            ? 'bg-foreground text-background'
                            : 'bg-card text-muted-foreground',
                        )}
                      >
                        {t(availability === 'stock' ? 'sell.stock' : 'sell.surCommande')}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setDrafts((current) => [
                    ...current,
                    {
                      id: crypto.randomUUID(),
                      productId: '',
                      sizeLabel: '',
                      sellPriceDa: 0,
                      costPriceDa: null,
                      availability: 'stock',
                      isDefault: false,
                      sortOrder: current.length,
                      updatedAt: new Date().toISOString(),
                    },
                  ])
                }
                className="h-11 rounded-xl bg-secondary text-caption font-semibold"
              >
                + {t('settings.addVariant')}
              </button>
            </div>
          </Field>

          {product && (
            <div className="flex flex-col gap-2">
              {confirmDelete ? (
                <div className="flex flex-col gap-2 rounded-xl bg-perte-soft p-3">
                  <p className="text-caption font-semibold text-perte">
                    {t('settings.deleteConfirm', {
                      name: lang === 'ar' ? product.nameAr : product.nameFr,
                    })}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="h-11 flex-1 rounded-lg bg-card text-caption font-semibold"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void deleteProduct(product.id).then(() => {
                          toastManager.add({ title: t('toast.deleted'), type: 'info' })
                          onClose()
                        })
                      }}
                      className="h-11 flex-1 rounded-lg bg-perte text-caption font-semibold text-white"
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="h-11 rounded-xl bg-perte-soft text-caption font-semibold text-perte"
                >
                  {t('settings.deleteProduct')}
                </button>
              )}
            </div>
          )}
        </DrawerPanel>
        <DrawerFooter className="px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <button
            type="button"
            onClick={() => void save()}
            className="h-12 w-full rounded-xl bg-primary text-caption font-semibold text-primary-foreground"
          >
            {t('settings.saveProduct')}
          </button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}
