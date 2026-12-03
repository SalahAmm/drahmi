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
 * Bespoke product marks. Same geometry language as the shop: mattresses in
 * emerald, headboards in ink, warm amber only for the capital/pillow accent.
 */
export function ProductEmblem({ emblem, className, muted = false }: ProductEmblemProps) {
  const emerald = muted ? 'var(--muted-foreground)' : 'var(--fayda)'
  const emeraldBright = muted ? 'var(--muted-foreground)' : 'var(--fayda-bright)'
  const amber = muted ? 'var(--muted-foreground)' : 'var(--capital-bright)'
  const soft = muted ? 'transparent' : 'var(--fayda-soft)'

  return (
    <svg
      aria-hidden="true"
      className={cn('size-10', className)}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {emblem === 'ortho' && (
        <>
          <rect x="5" y="12" width="38" height="24" rx="7" fill={soft} />
          <rect x="9" y="25" width="30" height="9" rx="4" fill={emerald} fillOpacity="0.92" />
          <rect x="9" y="18" width="12" height="6.5" rx="3.25" fill={amber} />
          <rect
            x="23"
            y="18"
            width="16"
            height="6.5"
            rx="3.25"
            fill={emeraldBright}
            fillOpacity="0.55"
          />
          <path
            d="M9 28.5h30"
            stroke="var(--card)"
            strokeOpacity="0.55"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </>
      )}

      {emblem === 'springs' && (
        <>
          <rect x="5" y="9" width="38" height="30" rx="7" fill={soft} />
          <rect x="9" y="14" width="30" height="8" rx="3.5" fill={emerald} fillOpacity="0.9" />
          <path
            d="M11 27h4.5l2-4 3 8 3-8 3 8 3-8 2 4h4.5"
            stroke={emerald}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10 32.5h28"
            stroke={emerald}
            strokeOpacity="0.4"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}

      {emblem === 'kids' && (
        <>
          <rect x="6" y="15" width="36" height="20" rx="6" fill={soft} />
          <rect x="10" y="24" width="28" height="7" rx="3.5" fill={emerald} fillOpacity="0.9" />
          <rect x="10" y="19" width="10" height="5" rx="2.5" fill={amber} />
          <path
            d="m35 10 1.1 2.8 2.9.3-2.2 1.9.7 2.8-2.5-1.6-2.5 1.6.7-2.8-2.2-1.9 2.9-.3L35 10Z"
            fill={amber}
            fillOpacity="0.9"
          />
        </>
      )}

      {emblem === 'capitonne' && (
        <>
          <rect x="5" y="8" width="38" height="32" rx="7" fill={soft} />
          <path
            d="M12 10.5v17"
            stroke={emerald}
            strokeOpacity="0.5"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M36 10.5v17"
            stroke={emerald}
            strokeOpacity="0.5"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M12 13.5 36 24M36 13.5 12 24M12 20 36 28M36 20 12 28"
            stroke={emerald}
            strokeOpacity="0.45"
            strokeWidth="1.4"
          />
          <rect x="8" y="29" width="32" height="8" rx="3.5" fill={emerald} fillOpacity="0.92" />
          <circle cx="18" cy="17.5" r="1.5" fill={emerald} />
          <circle cx="30" cy="17.5" r="1.5" fill={emerald} />
          <circle cx="24" cy="24" r="1.5" fill={emerald} />
        </>
      )}

      {emblem === 'coffre' && (
        <>
          <rect x="5" y="9" width="38" height="30" rx="7" fill={soft} />
          <path
            d="M8 17h32"
            stroke={emerald}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeOpacity="0.4"
          />
          <rect x="8" y="21" width="32" height="11" rx="4" fill={emerald} fillOpacity="0.9" />
          <rect
            x="18"
            y="25"
            width="12"
            height="2.6"
            rx="1.3"
            fill="var(--card)"
            fillOpacity="0.8"
          />
          <rect x="10" y="34" width="5" height="4" rx="1.6" fill={emerald} />
          <rect x="33" y="34" width="5" height="4" rx="1.6" fill={emerald} />
        </>
      )}

      {emblem === 'sommier' && (
        <>
          <rect x="5" y="12" width="38" height="24" rx="7" fill={soft} />
          <path
            d="M10 18h28M10 23h28M10 28h28"
            stroke={emerald}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeOpacity="0.75"
          />
          <path d="M13 33v4M35 33v4" stroke={emerald} strokeWidth="2.4" strokeLinecap="round" />
          <rect x="10" y="10" width="6" height="3" rx="1.5" fill={amber} fillOpacity="0.9" />
        </>
      )}

      {emblem === 'pillow' && (
        <>
          <rect x="5" y="10" width="38" height="28" rx="8" fill={soft} />
          <rect
            x="10"
            y="15"
            width="19"
            height="13"
            rx="6"
            fill={emerald}
            fillOpacity="0.92"
            transform="rotate(-6 10 15)"
          />
          <rect
            x="20"
            y="20"
            width="19"
            height="13"
            rx="6"
            fill={amber}
            fillOpacity="0.9"
            transform="rotate(5 20 20)"
          />
        </>
      )}

      {emblem === 'custom' && (
        <>
          <rect x="5" y="10" width="38" height="28" rx="7" fill={soft} />
          <path d="M11 33 33 15" stroke={emerald} strokeWidth="2.4" strokeLinecap="round" />
          <path d="m30 12 5 4-3 3-5-4 3-3Z" fill={amber} fillOpacity="0.95" />
          <path
            d="M9 20h12M9 25h8M9 30h5"
            stroke={emerald}
            strokeWidth="2"
            strokeLinecap="round"
            strokeOpacity="0.5"
          />
        </>
      )}
    </svg>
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
        <ProductEmblem emblem="custom" className="size-8" />
      </div>
      <p className="text-body font-semibold">{title}</p>
      <p className="max-w-64 text-caption text-muted-foreground">{body}</p>
    </div>
  )
}
