import type {PreviewSection} from './site-text';
import type {ContentLocale} from './draft';

export const previewPalettes=['default','evergreen','indigo','white','custom'] as const;
export const previewFonts=['default','reading','custom'] as const;
export const previewChineseFonts=['system','song','kai'] as const;
export const previewEnglishFonts=['system','arial','georgia','times'] as const;
export const previewHeadingFonts=['sans','serif'] as const;
export const previewLayouts=['default','compact'] as const;
export const optionalPreviewSections=['introduction','education','experience','projects','skills','awards'] as const satisfies readonly PreviewSection[];

type PreviewColors={background:string;accent:string};
type PreviewFonts={
  zh:typeof previewChineseFonts[number];
  en:typeof previewEnglishFonts[number];
  heading:typeof previewHeadingFonts[number];
};

const chineseStacks={
  system:'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif',
  song:'"Songti SC", SimSun, "Noto Serif CJK SC", serif',
  kai:'"Kaiti SC", KaiTi, "STKaiti", "Songti SC", serif',
} satisfies Record<PreviewFonts['zh'],string>;
const englishStacks={
  system:'system-ui, -apple-system, sans-serif',
  arial:'Arial, Helvetica, sans-serif',
  georgia:'Georgia, "Times New Roman", serif',
  times:'"Times New Roman", Times, serif',
} satisfies Record<PreviewFonts['en'],string>;

export function previewFontStacks(fonts:PreviewFonts,locale:ContentLocale){
  const chinese=locale==='zh';
  const body=chinese?chineseStacks[fonts.zh]:englishStacks[fonts.en];
  const heading=fonts.heading==='serif'
    ? (chinese?chineseStacks.song:englishStacks.georgia)
    : (chinese?chineseStacks.system:englishStacks.system);
  return {body,heading};
}

export const presetPreviewColors={
  default:{background:'#ffffff',accent:'#202020'},
  evergreen:{background:'#f7faf6',accent:'#235540'},
  indigo:{background:'#faf9ff',accent:'#3f4683'},
  white:{background:'#ffffff',accent:'#505050'},
} satisfies Record<Exclude<(typeof previewPalettes)[number],'custom'>,PreviewColors>;

export type PreviewAppearance={
  palette:typeof previewPalettes[number];
  font:typeof previewFonts[number];
  layout:typeof previewLayouts[number];
  hidden:readonly (typeof optionalPreviewSections[number])[];
  customColors:PreviewColors;
  customFonts:PreviewFonts;
};

export const defaultPreviewAppearance:PreviewAppearance={
  palette:'default',font:'default',layout:'default',hidden:[],
  customColors:{background:'#ffffff',accent:'#315844'},
  customFonts:{zh:'system',en:'system',heading:'sans'},
};

export function previewHex(value:string){
  const hex=value.trim().toLowerCase();
  if(/^#[0-9a-f]{6}$/.test(hex))return hex;
  if(/^#[0-9a-f]{3}$/.test(hex))return '#'+Array.from(hex.slice(1),digit=>digit.repeat(2)).join('');
}

function channels(hex:string){
  return [1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16));
}

function luminance(hex:string){
  const [r,g,b]=channels(hex).map(channel=>{
    const x=channel/255;
    return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
  });
  return .2126*r+.7152*g+.0722*b;
}

export function contrastRatio(left:string,right:string){
  const a=luminance(left),b=luminance(right);
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
}

export function customPreviewTheme(colors:PreviewColors){
  const defaults=defaultPreviewAppearance.customColors;
  const background=previewHex(colors.background)??defaults.background;
  const accent=previewHex(colors.accent)??defaults.accent;
  const text=contrastRatio('#202020',background)>=4.5?'#202020':
    contrastRatio('#000000',background)>=contrastRatio('#ffffff',background)?'#000000':'#ffffff';
  const backgroundChannels=channels(background);
  const muted='#'+channels(text).map((value,index)=>Math.round(value*.8+backgroundChannels[index]*.2)
    .toString(16).padStart(2,'0')).join('');
  const corrected=contrastRatio(accent,background)<4.5;
  return {background,accent,text,secondary:contrastRatio(muted,background)>=4.5?muted:text,
    accentText:corrected?text:accent,corrected};
}
