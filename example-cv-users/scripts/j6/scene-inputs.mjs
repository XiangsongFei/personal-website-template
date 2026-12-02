import assert from 'node:assert/strict';
import {bilingualSections} from '../j5/native-scene.mjs';
import {validateTextContent} from '../../lib/editor/resume-text.ts';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {j6aSceneId,j6aSourceInputs} from './native-target.mjs';

export function j6SceneInputs(run){
  const id=label=>j6aSceneId(run,label);
  const sections=bilingualSections(run,id('project'),id('method/zh'),id('method/en'),name=>id('record/'+name));
  for(const [section,content] of Object.entries(sections))assert.deepEqual(validateTextContent(section,content),content);
  return {run,source:j6aSourceInputs(run),sections,
    introductions:[{zh:'第一版公开中文简介',en:'First published introduction'},
      {zh:'第二版公开中文简介',en:'Second published introduction'},
      {zh:'仍然私人的中文内容',en:'Still private saved content'}],
    appearance:{...defaultPreviewAppearance,hidden:['projects']},
    operations:[{action:'publish',key:'initial-publication',revision:0},
      {action:'publish',key:'updated-publication',revision:1},{action:'withdraw',key:'withdraw-publication',revision:2},
      {action:'publish',key:'restore-publication',revision:3}],
  };
}
