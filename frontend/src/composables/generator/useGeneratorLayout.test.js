import { it, expect } from 'vitest'
import { panelWidth } from './useGeneratorLayout'

it.each([900, 1024, 1199, 1200, 1280, 1440, 1920])('reserves editor space at %i px', width => {
  expect(panelWidth(10000, width)).toBeLessThanOrEqual(width - (width >= 1200 ? 610 : 490))
  expect(panelWidth(-1, width)).toBeGreaterThanOrEqual(340)
})
