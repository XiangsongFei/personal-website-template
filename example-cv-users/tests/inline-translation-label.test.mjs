import {test} from 'node:test';
import assert from 'node:assert/strict';
import {translationSuggestionLabel as label} from '../lib/ai/review-gate.ts';

for(const [locale,apply,review,synthetic] of [
  ['zh','采用译文建议','查看译文建议',' · 合成示例'],
  ['en','Apply translation','Review translation',' · Synthetic example'],
]){
  for(const mode of ['owner','example','mock','closed']){
    test(`inline translation accessible name: ${locale} / ${mode}`,()=>{
      const suffix=mode==='example'||mode==='mock'?synthetic:'';
      assert.equal(label(mode,locale,false),mode==='closed'?undefined:apply+suffix);
      assert.equal(label(mode,locale,true),mode==='closed'?undefined:review+suffix);
    });
  }
}
