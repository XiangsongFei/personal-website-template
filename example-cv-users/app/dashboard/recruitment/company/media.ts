// Always re-encode the pixels. Never send embedded metadata or a personal file link.
export async function companyImage(file:File){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||file.size>15*1024*1024)throw Error('BAD_IMAGE');
  const img=await createImageBitmap(file,{imageOrientation:'from-image'});
  try{
    if(img.width*img.height>24000000||Math.max(img.width,img.height)>8192)throw Error('BAD_IMAGE');
    const canvas=document.createElement('canvas'),drawing=canvas.getContext('2d');
    if(!drawing)throw Error('BAD_IMAGE');
    for(let scale=Math.min(1,1600/Math.max(img.width,img.height),Math.sqrt(1600000/(img.width*img.height)));
      scale>0.025;scale*=.79){
      canvas.width=Math.max(1,Math.floor(img.width*scale));canvas.height=Math.max(1,Math.floor(img.height*scale));
      drawing.imageSmoothingEnabled=true;drawing.imageSmoothingQuality='high';
      drawing.drawImage(img,0,0,canvas.width,canvas.height);
      const raw=atob(canvas.toDataURL('image/png').split(',')[1]);
      if(raw.length>524288)continue;
      let out=raw.slice(0,8);
      for(let i=8;i<raw.length;){
        const length=(raw.charCodeAt(i)*16777216+raw.charCodeAt(i+1)*65536+raw.charCodeAt(i+2)*256+raw.charCodeAt(i+3))+12;
        if(['IHDR','IDAT','IEND'].includes(raw.slice(i+4,i+8)))out+=raw.slice(i,i+length);
        i+=length;
      }
      return btoa(out);
    }
    throw Error('BAD_IMAGE');
  }finally{img.close();}
}
