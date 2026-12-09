import { ProductEmblem } from '@/components/brand'
import { EMBLEM_IDS, resolveEmblem } from '@/domain/emblems'
import type { Emblem } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

/**
 * The one icon picker of the app. Tiles are big enough for a thumb and show the
 * emblem name under the mark, because the marks alone are not self-explanatory
 * for a non-technical operator.
 */
export function EmblemPicker({
  value,
  onChange,
}: {
  value: Emblem
  onChange: (emblem: Emblem) => void
}) {
  const { t } = useI18n()
  const selected = resolveEmblem(value)

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[0.6875rem] leading-snug text-muted-foreground">
        {t('settings.emblemHint')}
      </p>
      <div className="grid grid-cols-3 gap-2">
        {EMBLEM_IDS.map((emblem) => {
          const active = emblem === selected
          return (
            <button
              key={emblem}
              type="button"
              aria-pressed={active}
              aria-label={t(`emblem.${emblem}`)}
              onClick={() => onChange(emblem)}
              className={cn(
                'flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 transition-colors',
                active ? 'bg-fayda-soft shadow-[inset_0_0_0_2px_var(--fayda)]' : 'bg-secondary',
              )}
            >
              <ProductEmblem emblem={emblem} className="size-8" />
              <span className="line-clamp-2 text-center text-[0.5625rem] font-medium leading-tight text-muted-foreground">
                {t(`emblem.${emblem}`)}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
