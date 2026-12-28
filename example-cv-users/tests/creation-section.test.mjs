import assert from 'node:assert/strict';
import test from 'node:test';
import {mountEditorSections, selectEditorSection} from '../app/_components/editor-section-history.ts';

test('a language change preserves editor selection without crossing a preview boundary', t => {
  const globals = {
    location: new URL('https://localhost/dashboard/editor?lang=en#contact'),
    window: new EventTarget(),
    document: {documentElement: {hasAttribute: () => false}},
    history: {
      replaceState(state) { this.state = state; },
      pushState(state, _, url) { this.state = state; globalThis.location = new URL(url); },
    },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  const originals = Object.entries(globals).map(([key]) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const seen = [];
  const unmount = mountEditorSections('current', section => seen.push(section));
  t.after(() => {
    unmount();
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    }
  });
  location.search = '?lang=zh';
  assert.equal(selectEditorSection('links'), true);
  assert.equal(seen.at(-1), 'links');
  assert.equal(location.search, '?lang=zh');
  location.search = '?lang=zh&preview=saved';
  assert.equal(selectEditorSection('links'), false);
});
