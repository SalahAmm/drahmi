import {
  ChevronRightIcon,
  DownloadIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  UploadIcon,
  XIcon,
} from 'lucide-react'
import { useEffect, useState, type ChangeEvent } from 'react'

import { ProductEmblem } from '@/components/brand'
import { toastManager } from '@/components/ui/toast'
import { formatNumber } from '@/domain/money'
import { groupBySize } from '@/domain/options'
import type { Product } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { CategoriesSettings } from './CategoriesSettings'
import { PinGate } from './PinGate'
import { ProductEditor } from './ProductEditor'
import { Card, Choice, Field } from './settings-ui'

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
          <Card title={t('settings.shop')} index={0}>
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

          <CategoriesSettings index={1} />

          <PinChangeCard index={2} />

          <LinkedPinChangeCard index={3} />

          <Card title={t('settings.cash')} index={4}>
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

          <Card title={t('settings.display')} index={5}>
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

          <Card title={t('settings.data')} index={6}>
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

          <Card title={t('settings.sync')} index={7}>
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

          <Card title={t('settings.costTitle')} index={8}>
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

          <Card title={t('settings.catalog')} index={9}>
            <div className="flex flex-col gap-2">
              {products.length === 0 ? (
                <p className="text-caption text-muted-foreground">{t('settings.noProducts')}</p>
              ) : (
                [...products]
                  .sort((a, b) => a.sortOrder - b.sortOrder)
                  .map((product) => {
                    const owned = variants.filter((variant) => variant.productId === product.id)
                    // Le catalogue raisonne par **taille**, jamais par variante :
                    // une nuance EST une variante (SPEC §1, §5). Sans ce
                    // regroupement, 3 tailles × 8 nuances s'affichaient « 24 tailles ».
                    const sizeCount = groupBySize(owned).length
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
                            {t('sell.sizes', { n: sizeCount })} · {formatNumber(min)} DA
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

          <Card title={t('settings.about')} index={10}>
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

function PinChangeCard({ index }: { index: number }) {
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
    <Card title={t('settings.pinCode')} index={index}>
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

/**
 * Owner-only card that rewrites the **employee's** code on the linked shop.
 * Rendered only when a shop is actually linked: the server would answer
 * `no_linked_shop` and there would be no second account to target.
 *
 * The owner proves himself with his own code (`currentPin`); the confirmation
 * field and the "new === owner code" guard are local only — the server rechecks
 * everything and owns the truth (including "already the employee's code").
 */
export function LinkedPinChangeCard({ index }: { index: number }) {
  const { t } = useI18n()
  const link = useLinkedShopStore((state) => state.link)
  const changeLinkedPin = useAppStore((state) => state.changeLinkedPin)
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // A plain shop has no second account: keep the settings page unchanged.
  if (!link) return null

  const digits = (value: string) => value.replace(/\D/g, '').slice(0, 6)
  const complete = currentPin.length === 6 && newPin.length === 6 && confirmPin.length === 6

  const clear = () => {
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
    // Local guard only: the owner code must never become the employee's code.
    if (newPin === currentPin) {
      setError(t('settings.linkedPinSameAsEmployee'))
      return
    }
    setSaving(true)
    setError(null)
    const result = await changeLinkedPin(currentPin, newPin)
    setSaving(false)
    if (result.ok) {
      toastManager.add({ title: t('settings.linkedPinChanged'), type: 'success' })
      clear()
      return
    }
    const message =
      result.reason === 'invalid_code'
        ? t('settings.pinWrong')
        : result.reason === 'invalid_new_code'
          ? t('settings.pinWeak')
          : result.reason === 'unchanged'
            ? t('settings.linkedPinSameAsEmployee')
            : result.reason === 'rate_limited'
              ? t('settings.pinRateLimited')
              : result.reason === 'offline'
                ? t('settings.pinOffline')
                : result.reason === 'no_linked_shop'
                  ? t('settings.linkedPinNoLink')
                  : t('settings.pinError')
    setError(message)
  }

  return (
    <Card title={t('settings.linkedPinTitle')} index={index}>
      <p className="text-[0.6875rem] leading-snug text-muted-foreground">
        {t('settings.linkedPinHint')}
      </p>
      <Field label={t('settings.linkedPinCurrent')}>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={currentPin}
          aria-label={t('settings.linkedPinCurrent')}
          onChange={(event) => setCurrentPin(digits(event.target.value))}
          className="h-11 w-full rounded-xl bg-secondary px-3 text-body tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </Field>
      <Field label={t('settings.linkedPinNew')}>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={newPin}
          aria-label={t('settings.linkedPinNew')}
          onChange={(event) => setNewPin(digits(event.target.value))}
          className="h-11 w-full rounded-xl bg-secondary px-3 text-body tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </Field>
      <Field label={t('settings.linkedPinConfirm')}>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={confirmPin}
          aria-label={t('settings.linkedPinConfirm')}
          onChange={(event) => setConfirmPin(digits(event.target.value))}
          className="h-11 w-full rounded-xl bg-secondary px-3 text-body tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </Field>
      {error && (
        <p role="alert" className="text-[0.6875rem] font-medium text-perte">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void submit()}
        disabled={!complete || saving}
        className="h-11 w-full rounded-xl bg-fayda text-caption font-semibold text-white disabled:opacity-40"
      >
        {saving ? '…' : t('settings.pinSave')}
      </button>
    </Card>
  )
}
