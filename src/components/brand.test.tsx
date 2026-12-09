import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { EMBLEM_IDS, LEGACY_EMBLEMS } from '@/domain/emblems'
import type { Emblem } from '@/domain/types'

import { ProductEmblem } from './brand'

describe('ProductEmblem', () => {
  it('draws a non-empty library mark for every current emblem', () => {
    for (const emblem of EMBLEM_IDS) {
      const { container, unmount } = render(<ProductEmblem emblem={emblem} />)
      const svg = container.querySelector('svg')
      expect(svg, emblem).not.toBeNull()
      expect(svg?.childElementCount, emblem).toBeGreaterThan(0)
      unmount()
    }
  })

  it('still renders every legacy emblem through its alias', () => {
    for (const emblem of LEGACY_EMBLEMS) {
      const { container, unmount } = render(<ProductEmblem emblem={emblem} />)
      expect(container.querySelector('svg')?.childElementCount, emblem).toBeGreaterThan(0)
      unmount()
    }
  })

  it('falls back to the current custom mark for an unknown emblem', () => {
    const { container } = render(<ProductEmblem emblem={'futur' as Emblem} />)
    expect(container.querySelector('svg')?.childElementCount).toBeGreaterThan(0)
  })
})
