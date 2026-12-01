import assert from 'node:assert/strict';
import test from 'node:test';
import {contrastRatio,customPreviewTheme,defaultPreviewAppearance,previewFontStacks,previewHex} from '../lib/editor/preview-appearance.ts';

test('custom fonts choose independent, local stacks for each content language and headings',()=>{
  const fonts={zh:'kai',en:'times',heading:'serif'};
  assert.match(previewFontStacks(fonts,'zh').body,/Kaiti SC/);
  assert.match(previewFontStacks(fonts,'en').body,/Times New Roman/);
  assert.match(previewFontStacks(fonts,'zh').heading,/Songti SC/);
  assert.match(previewFontStacks(fonts,'en').heading,/Georgia/);
  assert.deepEqual(defaultPreviewAppearance.customFonts,{zh:'system',en:'system',heading:'sans'});
  for(const locale of ['zh','en']){
    const stack=previewFontStacks(defaultPreviewAppearance.customFonts,locale);
    assert.match(stack.body,/^system-ui/);
    assert.match(stack.heading,/^system-ui/);
  }
});
import {fitPreviewScale,previewDimension,viewportPresets} from '../lib/editor/preview-viewport.ts';

test('custom preview dimensions accept only whole pixels and clamp safely',()=>{
  for(const input of ['', ' ', 'Infinity', '4e2', '1.5', '-300', 'no', '99999999999999999999999']){
    assert.equal(previewDimension(input),undefined);
  }
  assert.deepEqual(['0','240',' 390 ','2560','2600'].map(previewDimension),[240,240,390,2560,2560]);
  assert.equal(fitPreviewScale({width:720,height:700},viewportPresets.desktop),.5);
  assert.equal(fitPreviewScale({width:1440,height:450},viewportPresets.desktop),.5);
  assert.equal(fitPreviewScale({width:1440,height:900},viewportPresets.mobile),1);
});

test('custom preview accepts canonical hex only and substitutes readable foregrounds',()=>{
  assert.equal(previewHex(' #AbC '),'#aabbcc');
  assert.equal(previewHex('#00Fa1E'),'#00fa1e');
  for(const value of ['#abc0','#ccddff77','red','url(a)','</style>',' #abc;']){
    assert.equal(previewHex(value),undefined);
  }
  for(const background of ['#ffffff','#777777','#808080','#000000','#1d2733','#ea8100']){
    const theme=customPreviewTheme({background,accent:background});
    assert.ok(theme.corrected);
    for(const foreground of [theme.text,theme.secondary,theme.accentText]){
      assert.ok(contrastRatio(foreground,background)>=4.5);
    }
  }
  const valid=customPreviewTheme({background:'#000000',accent:'#9de8cb'});
  assert.equal(valid.accentText,'#9de8cb');
  assert.equal(valid.corrected,false);
  assert.equal(customPreviewTheme({background:'red',accent:'blue'}).background,defaultPreviewAppearance.customColors.background);
});
