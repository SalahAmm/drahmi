import { cn } from '@/lib/utils'

/**
 * A shimmering placeholder block. `aria-hidden` because loading states are
 * announced by their own status text: a screen reader must not read a
 * decorative box.
 */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('shimmer rounded-xl', className)} />
}
