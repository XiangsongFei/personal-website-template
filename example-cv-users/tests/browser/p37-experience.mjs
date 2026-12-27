import assert from 'node:assert/strict';
import test from 'node:test';
import { customSectionTitle, previewSections, siteNavigationLabel } from '../../lib/editor/site-text.ts';

test('experience labels preserve user-owned headings and navigation independently', () => {
  assert.deepEqual(previewSections.experience, ['工作经历', 'Experience']);
  assert.equal(customSectionTitle(undefined, 'experience', 'zh'), undefined);
  const text = {
    translations: { zh: { experienceLabel: '我的实践经历' }, en: { experienceLabel: 'In the field' } },
    navigation: { zh: { experience: '实习与工作' } },
  };
  const before = structuredClone(text);
  const draft = { 'site-text': text };
  assert.equal(customSectionTitle(draft, 'experience', 'zh'), '我的实践经历');
  assert.equal(customSectionTitle(draft, 'experience', 'en'), 'In the field');
  assert.equal(siteNavigationLabel(text, 'zh', 'experience'), '实习与工作');
  assert.deepEqual(text, before);
});
