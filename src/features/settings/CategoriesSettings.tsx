import { ChevronRightIcon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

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
import {
  MAX_CATEGORIES,
  canDeleteCategory,
  categoryLabel,
  categoryProductCount,
  isDefaultCategory,
  resolveCategories,
  validateCategoryDraft,
  type CategoryValidationReason,
} from '@/domain/categories'
import type { Category } from '@/domain/types'
import { useI18n } from '@/i18n'
import { useAppStore } from '@/state/store'

import { Card, Field } from './settings-ui'

/**
 * Settings card that lets the operator group his models himself. The three
 * base categories are always present and can only be renamed; a custom one is
 * deletable until a product uses it.
 */
export function CategoriesSettings({ index }: { index?: number }) {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const products = useAppStore((state) => state.products)
  const [editing, setEditing] = useState<{ category: Category | null } | null>(null)

  const categories = useMemo(() => resolveCategories(settings), [settings])

  return (
    <>
      <Card title={t('settings.categories')} index={index}>
        <p className="text-caption leading-snug text-muted-foreground">
          {t('settings.categoriesHint')}
        </p>
        <div className="flex flex-col gap-2">
          {categories.map((category) => {
            const count = categoryProductCount(products, category.id)
            return (
              <button
                key={category.id}
                type="button"
                onClick={() => setEditing({ category })}
                className="flex items-center gap-3 rounded-xl bg-secondary/60 px-3 py-2.5 text-start"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-caption font-semibold">
                      {categoryLabel(category, lang)}
                    </span>
                    {isDefaultCategory(category.id) && (
                      <span className="shrink-0 rounded-full bg-card px-2 py-0.5 text-[0.5625rem] font-semibold text-muted-foreground">
                        {t('settings.categoryBase')}
                      </span>
                    )}
                  </span>
                  <span className="block text-[0.625rem] text-muted-foreground">
                    {count === 1
                      ? t('settings.categoryProductOne')
                      : t('settings.categoryProducts', { n: count })}
                  </span>
                </span>
                <ChevronRightIcon
                  className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                  aria-hidden="true"
                />
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={() => setEditing({ category: null })}
          className="h-11 w-full rounded-xl bg-foreground text-caption font-semibold text-background"
        >
          {t('settings.addCategory')}
        </button>
      </Card>

      <CategoryEditor
        open={editing !== null}
        category={editing?.category ?? null}
        onClose={() => setEditing(null)}
      />
    </>
  )
}

function reasonMessage(
  reason: CategoryValidationReason,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (reason === 'name_required') return t('settings.categoryNameRequired')
  if (reason === 'name_too_long') return t('settings.categoryNameTooLong')
  if (reason === 'duplicate') return t('settings.categoryDuplicate')
  return t('settings.categoryLimit', { n: MAX_CATEGORIES })
}

function CategoryEditor({
  open,
  category,
  onClose,
}: {
  open: boolean
  category: Category | null
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const products = useAppStore((state) => state.products)
  const updateSettings = useAppStore((state) => state.updateSettings)

  const categories = useMemo(() => resolveCategories(settings), [settings])

  const [nameFr, setNameFr] = useState('')
  const [nameAr, setNameAr] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap.
  const deletingRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setNameFr(category?.nameFr ?? '')
    setNameAr(category?.nameAr ?? '')
    setError(null)
    setNotice(null)
    setConfirmDelete(false)
    setSaving(false)
    setDeleting(false)
    deletingRef.current = false
  }, [open, category])

  const save = async () => {
    if (saving) return
    const result = validateCategoryDraft(categories, { nameFr, nameAr }, category?.id ?? null)
    if (!result.ok) {
      setError(reasonMessage(result.reason, t))
      return
    }
    const next: Category[] = category
      ? categories.map((item) => (item.id === result.category.id ? { ...result.category } : item))
      : [...categories, result.category]
    setSaving(true)
    try {
      await updateSettings({
        categories: next.map((item, index) => ({ ...item, sortOrder: index })),
      })
      toastManager.add({ title: t('toast.saved'), type: 'success' })
      onClose()
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
    } finally {
      setSaving(false)
    }
  }

  const requestDelete = async () => {
    if (!category || deletingRef.current) return
    const check = canDeleteCategory(categories, products, category.id)
    if (check.blocked === 'default') {
      setError(null)
      setNotice(t('settings.categoryDeleteDefault'))
      setConfirmDelete(false)
      return
    }
    if (check.blocked === 'in_use') {
      setError(null)
      setNotice(t('settings.categoryDeleteBlocked', { n: check.count }))
      setConfirmDelete(false)
      return
    }
    if (!confirmDelete) {
      setError(null)
      setNotice(null)
      setConfirmDelete(true)
      return
    }
    deletingRef.current = true
    setDeleting(true)
    try {
      const next = categories
        .filter((item) => item.id !== category.id)
        .map((item, index) => ({ ...item, sortOrder: index }))
      await updateSettings({ categories: next })
      toastManager.add({ title: t('toast.deleted'), type: 'info' })
      onClose()
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
    } finally {
      deletingRef.current = false
      setDeleting(false)
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <DrawerTitle className="text-h3">
              {category ? t('settings.editCategory') : t('settings.newCategory')}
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
          <Field label={t('settings.categoryNameFr')}>
            <input
              value={nameFr}
              aria-label={t('settings.categoryNameFr')}
              onChange={(event) => {
                setNameFr(event.target.value)
                setError(null)
              }}
              className="h-11 rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.categoryNameAr')}>
            <input
              value={nameAr}
              aria-label={t('settings.categoryNameAr')}
              onChange={(event) => {
                setNameAr(event.target.value)
                setError(null)
              }}
              dir="rtl"
              lang="ar"
              className="h-11 rounded-xl bg-secondary px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>

          {error && (
            <p role="alert" className="text-[0.6875rem] font-medium text-perte">
              {error}
            </p>
          )}

          {category && (
            <div className="flex flex-col gap-2 pt-1">
              {confirmDelete ? (
                <div className="flex flex-col gap-2 rounded-xl bg-perte-soft p-3">
                  <p className="text-caption font-semibold text-perte">
                    {t('settings.categoryDeleteConfirm', {
                      name: categoryLabel(category, lang),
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
                      onClick={() => void requestDelete()}
                      disabled={deleting}
                      className="h-11 flex-1 rounded-lg bg-perte text-caption font-semibold text-white disabled:opacity-40"
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void requestDelete()}
                  disabled={deleting}
                  className="h-11 rounded-xl bg-perte-soft text-caption font-semibold text-perte disabled:opacity-40"
                >
                  {t('settings.categoryDelete')}
                </button>
              )}
              {notice && (
                <p
                  role="alert"
                  className="rounded-xl bg-perte-soft px-3 py-2 text-[0.6875rem] font-medium leading-snug text-perte"
                >
                  {notice}
                </p>
              )}
            </div>
          )}
        </DrawerPanel>
        <DrawerFooter className="px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="h-12 w-full rounded-xl bg-primary text-caption font-semibold text-primary-foreground disabled:opacity-40"
          >
            {t('settings.saveCategory')}
          </button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}
