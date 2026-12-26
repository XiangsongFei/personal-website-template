import test from 'node:test';
import assert from 'node:assert/strict';
import { validOwnerSiteName } from '../lib/site/owner-setup-contract.ts';

test('owner name controls, surrogate pairs and bidi boundaries remain strict', () => {
  for (let i = 0; i <= 0xffff; i++) {
    const blocked =
      i <= 31 ||
      (i >= 127 && i <= 159) ||
      (i >= 0x202a && i <= 0x202e) ||
      (i >= 0x2066 && i <= 0x2069) ||
      (i >= 0xd800 && i <= 0xdfff);
    assert.equal(
      validOwnerSiteName('x' + String.fromCharCode(i) + 'y'),
      !blocked,
      'U+' + i.toString(16),
    );
  }
  assert.ok(validOwnerSiteName('双语 Example 🌐'));
  assert.equal(validOwnerSiteName(' x'), false);
  assert.equal(validOwnerSiteName('x'.repeat(81)), false);
});
