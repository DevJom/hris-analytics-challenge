import { expect, it } from 'vitest';
import { metricValue } from '../lib/goal-format';

it('distinguishes near misses from an exact match', () => {
  expect(metricValue(2.999, 'count', 3)).toBe('< 3');
  expect(metricValue(3.001, 'percent', 3)).toBe('> 3%');
  expect(metricValue(3, 'count', 3)).toBe('3');
  expect(metricValue(2.96, 'hours', 3)).toBe('2.96 hours');
});
