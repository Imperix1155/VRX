import { expect, it } from 'vitest'
import { compareNames } from './compareNames'

it('sorts names from A to Z whatever their case, accents and outer spaces', () => {
  const names = ['zoe', ' Émile', 'Bo', 'emil', 'anna']
  expect(names.sort(compareNames)).toEqual(['anna', 'Bo', 'emil', ' Émile', 'zoe'])
  expect(compareNames('Élan ', 'elan')).toBe(0)
})
