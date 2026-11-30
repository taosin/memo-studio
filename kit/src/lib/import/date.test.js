import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImportDate } from './date.js';

test('ISO imports preserve offsets, local wall time and fractional seconds', () => {
  assert.deepEqual(parseImportDate('2024-02-29T02:01:04.12345+0800'), {iso:'2024-02-28T18:01:04.123Z',local:false});
  const {iso, local} = parseImportDate('2024-03-01');
  const date = new Date(iso);
  assert.deepEqual([local, date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()], [true, 2024, 2, 1, 0]);
});
test('impossible, ambiguous and out-of-range dates stay invalid', () => {
  for (const value of ['2023-02-29','2025-02-30T12:00Z','2025-03-03T24:01:00Z','01/03/24','0001-01-01T00:00:00+20:00','9999-12-31T23:59:59-22:00']) {
    assert.equal(parseImportDate(value), null, value);
  }
});
