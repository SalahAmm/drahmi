import BedBunkIcon from '@hugeicons/core-free-icons/BedBunkIcon'
import BedDoubleIcon from '@hugeicons/core-free-icons/BedDoubleIcon'
import BedIcon from '@hugeicons/core-free-icons/BedIcon'
import Cabinet03Icon from '@hugeicons/core-free-icons/Cabinet03Icon'
import PillowIcon from '@hugeicons/core-free-icons/PillowIcon'
import RulerIcon from '@hugeicons/core-free-icons/RulerIcon'
import TableLamp01Icon from '@hugeicons/core-free-icons/TableLamp01Icon'
import Wardrobe02Icon from '@hugeicons/core-free-icons/Wardrobe02Icon'
import { HugeiconsIcon } from '@hugeicons/react'

import { resolveEmblem, type CurrentEmblem } from '@/domain/emblems'
import type { Emblem } from '@/domain/types'
import { cn } from '@/lib/utils'

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={cn('size-8', className)}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="64" height="64" rx="18" fill="var(--foreground)" />
      <rect x="12" y="34" width="40" height="13" rx="5" fill="var(--fayda-bright)" />
      <rect x="12" y="20" width="18" height="9" rx="4.5" fill="var(--capital-bright)" />
      <rect
        x="33"
        y="20"
        width="19"
        height="9"
        rx="4.5"
        fill="var(--fayda-bright)"
        fillOpacity="0.55"
      />
      <path
        d="M12 31h40"
        stroke="var(--background)"
        strokeOpacity="0.18"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <BrandMark />
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="font-bold text-h3 tracking-[-0.02em]">Drahmi</span>
          <span className="mt-1 text-[0.625rem] font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Literie &amp; Lits
          </span>
        </span>
      )}
    </span>
  )
}

interface ProductEmblemProps {
  emblem: Emblem
  className?: string
  muted?: boolean
}

/**
 * Product marks come from the Hugeicons library (stroke-rounded, 24px grid),
 * one stroke family for the whole catalogue. Legacy ids written by older
 * versions resolve to their closest current mark, so an old sale line never
 * renders a blank icon.
 */
const ICON_BY_EMBLEM: Record<CurrentEmblem, typeof BedIcon> = {
  matelas: BedIcon,
  lit: BedDoubleIcon,
  litSuperpose: BedBunkIcon,
  chevet: TableLamp01Icon,
  armoire: Wardrobe02Icon,
  commode: Cabinet03Icon,
  oreiller: PillowIcon,
  surMesure: RulerIcon,
}

export function ProductEmblem({ emblem, className, muted = false }: ProductEmblemProps) {
  const current = resolveEmblem(emblem)
  return (
    <HugeiconsIcon
      icon={ICON_BY_EMBLEM[current]}
      size={48}
      strokeWidth={1.8}
      color={muted ? 'var(--muted-foreground)' : 'var(--fayda)'}
      className={cn('shrink-0', className)}
      aria-hidden="true"
    />
  )
}

export function EmptyState({
  title,
  body,
  className,
}: {
  title: string
  body: string
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <div className="grid size-14 place-items-center rounded-2xl bg-secondary">
        <ProductEmblem emblem="surMesure" className="size-8" />
      </div>
      <p className="text-body font-semibold">{title}</p>
      <p className="max-w-64 text-caption text-muted-foreground">{body}</p>
    </div>
  )
}
