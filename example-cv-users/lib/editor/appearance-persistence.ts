import {deny,exact} from '../business/protocol.mjs';
import {
  optionalPreviewSections, previewChineseFonts, previewEnglishFonts, previewFonts, previewHeadingFonts,
  previewHex, previewLayouts, previewPalettes, type PreviewAppearance,
} from './preview-appearance';

export const appearancePath='/api/appearance';

function choice<T extends string>(choices:readonly T[],value:unknown):T {
  const found=choices.find(item=>item===value);
  return found??deny('INVALID_INPUT',400);
}

export function parsePersistedAppearance(value:unknown):PreviewAppearance {
  const data=exact(value,['palette','font','layout','hidden','customColors','customFonts']);
  const colors=exact(data.customColors,['background','accent']);
  const fonts=exact(data.customFonts,['zh','en','heading']);
  const background=typeof colors.background==='string'&&previewHex(colors.background);
  const accent=typeof colors.accent==='string'&&previewHex(colors.accent);
  if(!background||!accent||!Array.isArray(data.hidden)||new Set(data.hidden).size!==data.hidden.length)
    return deny('INVALID_INPUT',400);
  const hidden=data.hidden.map((section:unknown)=>choice(optionalPreviewSections,section));
  return {
    palette:choice(previewPalettes,data.palette),font:choice(previewFonts,data.font),
    layout:choice(previewLayouts,data.layout),hidden:optionalPreviewSections.filter(section=>hidden.includes(section)),
    customColors:{background,accent},customFonts:{
      zh:choice(previewChineseFonts,fonts.zh),en:choice(previewEnglishFonts,fonts.en),
      heading:choice(previewHeadingFonts,fonts.heading),
    },
  };
}
