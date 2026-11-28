export const viewportPresets={
  desktop:{width:1440,height:900},
  laptop:{width:1280,height:800},
  tablet:{width:768,height:1024},
  mobile:{width:390,height:844},
} as const;

export type PreviewSize={width:number;height:number};
export type PreviewPreset=keyof typeof viewportPresets|'custom';
export const previewZooms=['fit','100','85','70'] as const;
export type PreviewZoom=(typeof previewZooms)[number];

export function previewDimension(value:string){
  if(!/^\d+$/.test(value.trim()))return;
  const dimension=Number(value);
  if(!Number.isSafeInteger(dimension))return;
  return Math.min(2560,Math.max(240,dimension));
}

export function fitPreviewScale(space:PreviewSize,viewport:PreviewSize){
  return Math.min(1,space.width/viewport.width,space.height/viewport.height);
}
