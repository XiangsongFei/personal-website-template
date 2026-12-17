import {test} from 'node:test';
import assert from 'node:assert/strict';
import {needsTranslationReview as review} from './review-gate.ts';
for (const [label,current,text,notes,expected] of [
 ['existing target','已有译文','A',[],true],
 ['pending fact','','A',['Name?'],true],
 ['short','','A',undefined,false],
 ['boundary','','A'.repeat(65),[],false],
 ['long','','A'.repeat(66),[],true]
]) test(label,()=>assert.equal(review(current,text,notes),expected));
