import { XIcon } from 'lucide-react'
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
import { categoryLabel, resolveCategories, resolveProductCategory } from '@/domain/categories'
import { defaultEmblemForCategory, resolveEmblem } from '@/domain/emblems'
import type { Availability, CategoryId, Emblem, Product, Variant } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/state/store'

import { EmblemPicker } from './EmblemPicker'
import { Choice, Field } from './settings-ui'

export function ProductEditor({
  open,
  product,
  onClose,
}: {
  open: boolean
  product: Product | null
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const variants = useAppStore((state) => state.variants)
  const saveProduct = useAppStore((state) => state.saveProduct)
  const deleteProduct = useAppStore((state) => state.deleteProduct)

  const categories = useMemo(() => resolveCategories(settings), [settings])

  const [nameFr, setNameFr] = useState('')
  const [nameAr, setNameAr] = useState('')
  const [categoryId, setCategoryId] = useState<CategoryId>(() =>
    resolveProductCategory(product, categories),
  )
  const [emblem, setEmblem] = useState<Emblem>(() =>
    defaultEmblemForCategory(resolveProductCategory(product, categories)),
  )
  const [emblemTouched, setEmblemTouched] = useState(false)
  const [drafts, setDrafts] = useState<Variant[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)

  // The draft is initialised once per opening, not on every store refresh:
  // subscribing to `variants` used to re-run the whole effect and silently wipe
  // the category, the icon and the size rows the operator had just typed.
  const initialisedFor = useRef<string | null>(null)

  useEffect(() => {
    if (!open) {
      initialisedFor.current = null
      return
    }
    const key = product?.id ?? 'new'
    if (initialisedFor.current === key) return
    initialisedFor.current = key

    if (product) {
      const nextCategory = resolveProductCategory(product, categories)
      setNameFr(product.nameFr)
      setNameAr(product.nameAr)
      setCategoryId(nextCategory)
      setEmblem(resolveEmblem(product.emblem))
      setEmblemTouched(true)
      setDrafts(
        variants
          .filter((variant) => variant.productId === product.id)
          .sort((a, b) => a.sortOrder - b.sortOrder),
      )
    } else {
      const nextCategory = resolveProductCategory(null, categories)
      setNameFr('')
      setNameAr('')
      setCategoryId(nextCategory)
      setEmblem(defaultEmblemForCategory(nextCategory))
      setEmblemTouched(false)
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
  }, [open, product, variants, categories])

  if (!open) return null

  const productId = product?.id ?? crypto.randomUUID()

  const selectCategory = (nextCategoryId: CategoryId) => {
    setCategoryId(nextCategoryId)
    // Until the operator picks an icon himself, the icon follows the category:
    // an "Autre" product must not keep the mattress mark.
    if (!emblemTouched) setEmblem(defaultEmblemForCategory(nextCategoryId))
  }

  const selectEmblem = (nextEmblem: Emblem) => {
    setEmblem(nextEmblem)
    setEmblemTouched(true)
  }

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
      family: categoryId,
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
              lang="ar"
              className="h-11 rounded-xl bg-secondary px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.family')}>
            <div className="grid grid-cols-2 gap-2">
              {categories.map((category) => (
                <Choice
                  key={category.id}
                  active={categoryId === category.id}
                  onClick={() => selectCategory(category.id)}
                >
                  <span className="truncate">{categoryLabel(category, lang)}</span>
                </Choice>
              ))}
            </div>
          </Field>
          <Field label={t('settings.emblem')}>
            <EmblemPicker value={emblem} onChange={selectEmblem} />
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
