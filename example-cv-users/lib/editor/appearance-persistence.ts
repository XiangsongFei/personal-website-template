import {deny,exact,uuid} from '../business/protocol.mjs';
import {
  optionalPreviewSections, previewChineseFonts, previewEnglishFonts, previewFonts, previewHeadingFonts,
  previewHex, previewLayouts, previewPalettes, type PreviewAppearance,
} from './preview-appearance.ts';

export const appearancePath='/api/appearance';
export type AppearanceSnapshot={siteId:string;revision:number;appearance:PreviewAppearance|null};
export type AppearanceCommand={siteId:string;requestId:string;expectedRevision:number;appearance:PreviewAppearance};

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

export function parseAppearanceSnapshot(value:unknown):AppearanceSnapshot {
  const data=exact(value,['siteId','revision','appearance']);
  if(!uuid(data.siteId)||!Number.isSafeInteger(data.revision)||data.revision<0||
    ((data.revision===0)!==(data.appearance===null)))return deny('INVALID_INPUT',400);
  return {siteId:data.siteId,revision:data.revision,appearance:data.appearance===null?null:parsePersistedAppearance(data.appearance)};
}

export function parseAppearanceCommand(value:unknown):AppearanceCommand {
  const data=exact(value,['siteId','requestId','expectedRevision','appearance']);
  if(!uuid(data.siteId)||!uuid(data.requestId)||!Number.isSafeInteger(data.expectedRevision)||data.expectedRevision<0||
    data.expectedRevision>=Number.MAX_SAFE_INTEGER)return deny('INVALID_INPUT',400);
  return {siteId:data.siteId,requestId:data.requestId,expectedRevision:data.expectedRevision,
    appearance:parsePersistedAppearance(data.appearance)};
}
