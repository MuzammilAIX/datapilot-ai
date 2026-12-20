import { describe, expect, it } from 'vitest';
import { normalizeUploadedRows } from '../dataEngine.ts';

describe('frontend upload header normalization', () => {
  it('normalizes uploaded BOM, blank, and duplicate headers safely', () => {
    const cleaned = normalizeUploadedRows([
      { '\uFEFFRevenue': 100, ' Revenue ': 200, '': 'A', __EMPTY_1: 'B' },
    ]);
    expect(Object.keys(cleaned[0])).toEqual(['Revenue', 'Revenue (2)', 'Column_3', 'Column_4']);
  });
});
