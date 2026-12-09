import { motion } from 'motion/react'
import type { ReactNode } from 'react'

import { SectionLabel } from '@/components/controls'
import { cn } from '@/lib/utils'

export function Card({
  title,
  children,
  index = 0,
}: {
  title: string
  children: ReactNode
  index?: number
}) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.24,
        delay: Math.min(index * 0.02, 0.12),
        ease: [0.22, 1, 0.36, 1],
      }}
      className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-card"
    >
      <SectionLabel>{title}</SectionLabel>
      {children}
    </motion.section>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[0.625rem] font-semibold text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

export function Choice({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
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
