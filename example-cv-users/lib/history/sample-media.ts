import type {FileReference} from './model';

export const sampleProjectId='b79afcb1-ce69-4c53-ac31-e25ceddf9bf5';
type Visual='portrait'|'map'|'cv-zh'|'cv-en';
type SampleFile=FileReference & {visual:Visual;updated:boolean};

const versions:readonly (readonly [SampleFile,SampleFile])[]=[
  [
    {slot:'avatar',name:'portrait.png',version:'73e9ad7e-6352-4557-b1ba-108a46712a41',visual:'portrait',updated:false},
    {slot:'avatar',name:'portrait-updated.png',version:'a71535b4-5356-4893-a3b1-1ea16feb9484',visual:'portrait',updated:true},
  ],[
    {slot:'project:'+sampleProjectId,name:'community-map.png',version:'2d3cc769-65a1-4e81-a70a-5e705a99592b',visual:'map',updated:false},
    {slot:'project:'+sampleProjectId,name:'community-map-accessible.png',version:'4e6a070c-c989-4cb8-a90f-7c3f41522cc9',visual:'map',updated:true},
  ],[
    {slot:'pdf-zh',name:'resume-sample-zh.pdf',version:'5b0fffa2-e056-487b-bfeb-316688b4d20f',visual:'cv-zh',updated:false},
    {slot:'pdf-zh',name:'resume-sample-zh-updated.pdf',version:'abd56625-7e5b-4b18-bd2a-06d4b917c7b1',visual:'cv-zh',updated:true},
  ],[
    {slot:'pdf-en',name:'resume-sample-en.pdf',version:'e81605df-50fc-4f6c-b591-e83af1073a44',visual:'cv-en',updated:false},
    {slot:'pdf-en',name:'resume-sample-en-updated.pdf',version:'b082b18a-4855-4be9-b622-7788c2a3df80',visual:'cv-en',updated:true},
  ],
];

export function sampleFileReferences(revision:number):FileReference[]{
  return versions.map(([old,next],index)=>{
    const {slot,name,version}=revision>index+1?next:old;
    return {slot,name,version};
  });
}

export function sampleMedia(file:FileReference){
  return versions.flat().find(item=>item.slot===file.slot&&item.version===file.version&&item.name===file.name);
}

export async function renderSampleMedia(file:SampleFile,signal:AbortSignal):Promise<Blob>{
  signal.throwIfAborted();
  if(file.visual==='cv-zh'||file.visual==='cv-en'){
    const {PDFDocument,StandardFonts,rgb}=await import('pdf-lib');
    signal.throwIfAborted();
    const book=await PDFDocument.create();
    const chinese=file.visual==='cv-zh';
    const title=chinese?'中文简历 · 示例':'English CV sample';
    book.setTitle(title);
    const serif=await book.embedFont(StandardFonts.TimesRoman);
    const sans=await book.embedFont(StandardFonts.Helvetica);
    for(const [index,heading] of ['Profile','Selected work'].entries()){
      const page=book.addPage([595,842]);
      const green=rgb(.19,.35,.28),ink=rgb(.15,.22,.19);
      page.drawRectangle({x:52,y:757,width:491,height:2,color:green});
      if(chinese){
        const preview=document.createElement('canvas');
        preview.width=982;preview.height=420;
        const ctx=preview.getContext('2d');
        if(!ctx)throw Error('Sample canvas unavailable');
        const paint=(value:string,y:number,size:number,color:string)=>{
          ctx.fillStyle=color;ctx.font=size+'px system-ui';ctx.fillText(value,0,y);
        };
        paint(title,32,24,'#315841');
        paint(index===0?'个人资料':'项目经历',167,68,'#263831');
        paint(index===0?'示例候选人':'社区地图',268,46,'#263831');
        paint(index===0?'社区设计与无障碍步行研究':file.updated?'补充无障碍路线、坡道和过街说明':'记录初版步行路线的起点和终点',
          334,28,'#263831');
        const raster=await new Promise<Blob>((ok,fail)=>preview.toBlob(blob=>blob?ok(blob):fail(Error('Sample PDF image unavailable')),'image/png'));
        signal.throwIfAborted();
        page.drawImage(await book.embedPng(await raster.arrayBuffer()),{x:52,y:585,width:491,height:210});
      }else{
        page.drawText(title,{x:52,y:779,font:sans,size:12,color:green});
        page.drawText(heading,{x:52,y:690,font:serif,size:42,color:ink});
      }
      const lines=index===0?['Sample candidate','Community design and accessible navigation']:
        ['Community map',file.updated?'Accessible route survey and crossing details':'Initial walking route inventory'];
      if(!chinese)lines.forEach((line,n)=>page.drawText(line,{x:52,y:635-n*34,font:n?sans:serif,size:n?14:25,color:ink}));
      page.drawText((file.updated?'Updated sample':'Initial sample')+'  /  '+(index+1),{x:52,y:48,font:sans,size:11,color:green});
    }
    const bytes=await book.save();
    signal.throwIfAborted();
    return new Blob([bytes.slice().buffer],{type:'application/pdf'});
  }
  const canvas=document.createElement('canvas');
  canvas.width=file.visual==='portrait'?640:880;canvas.height=560;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Sample canvas unavailable');
  const w=canvas.width,h=canvas.height;
  ctx.fillStyle=file.updated?'#dbe8de':'#eee3d5';
  ctx.fillRect(0,0,w,h);
  if(file.visual==='portrait'){
    const circle=(x:number,y:number,r:number,color:string)=>{
      ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    };
    circle(320,268,202,file.updated?'#b7d1c1':'#d6bc9f');
    circle(320,525,171,file.updated?'#355b47':'#765846');
    circle(320,236,105,'#382d29');
    circle(320,268,82,'#c88c69');
    ctx.fillStyle='#382d29';ctx.beginPath();ctx.ellipse(315,218,77,42,-.22,0,Math.PI*2);ctx.fill();
    circle(292,267,4,'#382d29');circle(345,267,4,'#382d29');
  }else{
    ctx.strokeStyle='#fbfcf7';ctx.lineWidth=13;
    for(let x=72;x<w;x+=96){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x-55,h);ctx.stroke();}
    for(let y=66;y<h;y+=89){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y+30);ctx.stroke();}
    const route=file.updated?[[98,464],[251,378],[348,399],[470,243],[588,286],[753,102]]:
      [[98,464],[239,276],[423,339],[546,145],[753,102]];
    ctx.strokeStyle=file.updated?'#306d52':'#935e46';ctx.lineJoin='round';ctx.lineCap='round';ctx.lineWidth=12;
    ctx.beginPath();route.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();
    for(const [x,y] of route){ctx.fillStyle='#fbfcf7';ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.fill();}
  }
  const blob=await new Promise<Blob>((ok,fail)=>canvas.toBlob(result=>result?ok(result):fail(Error('Sample image unavailable')),'image/png'));
  signal.throwIfAborted();
  return blob;
}
