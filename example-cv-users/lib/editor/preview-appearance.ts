import type {PreviewSection} from './site-text';

export const previewPalettes=['default','evergreen','indigo'] as const;
export const previewFonts=['default','reading'] as const;
export const previewLayouts=['default','compact'] as const;
export const optionalPreviewSections=['introduction','education','experience','projects','skills','awards'] as const satisfies readonly PreviewSection[];

export type PreviewAppearance={
  palette:typeof previewPalettes[number];
  font:typeof previewFonts[number];
  layout:typeof previewLayouts[number];
  hidden:readonly (typeof optionalPreviewSections[number])[];
};

export const defaultPreviewAppearance:PreviewAppearance={palette:'default',font:'default',layout:'default',hidden:[]};
