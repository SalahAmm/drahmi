import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { EMBLEM_IDS } from '@/domain/emblems'
import type { Emblem } from '@/domain/types'

import { ProductEmblem } from './brand'

describe('ProductEmblem', () => {
  it('draws a non-empty mark for every known emblem', () => {
    for (const emblem of EMBLEM_IDS) {
      const { container, unmount } = render(<ProductEmblem emblem={emblem} />)
      const svg = container.querySelector('svg')
      expect(svg, emblem).not.toBeNull()
      expect(svg?.childElementCount, emblem).toBeGreaterThan(0)
      unmount()
    }
  })

  it('falls back to the custom mark for an unknown emblem', () => {
    const { container } = render(<ProductEmblem emblem={'futur' as Emblem} />)
    expect(container.querySelector('svg')?.childElementCount).toBeGreaterThan(0)
  })
})
