import {privateSite} from './permission.mjs';
import {project,project2,project3} from './publication.mjs';
const storage='ecv-private-png-v404';
const saved=JSON.parse(sessionStorage.getItem(storage));
const encoded=new Map(saved?.raw.assets.map(([id,asset])=>[id,asset.blob]));
if(saved)for(const [,asset]of saved.raw.assets)asset.blob=new Blob([Uint8Array.from(atob(asset.blob),c=>c.charCodeAt(0))],{type:'image/png'});
const projects=saved?.projects??[project,project2,project3].map(s=>s.slice(8));
const names=new Map(saved?.names??[]);
let w=privateSite(saved,projects);
function commit(){
 const snapshot={...w.snapshot(),projects,names:[...names]};
 for(const [key,asset] of snapshot.raw.assets)asset.blob=encoded.get(key);
 try{sessionStorage.setItem(storage,JSON.stringify(snapshot));}
 catch(error){sessionStorage.removeItem(storage);throw error;}
}
const by=id=>document.getElementById(id);
const urls=new Map(),slot=()=>by('slot').value==='avatar'?'avatar':'project:'+projects[by('slot').selectedIndex-1];
function option(n){
 const x=new Option('项目配图 '+n,'project'+n);
 x.dataset.en='Project '+n;x.dataset.zh=x.text;
 by('slot').append(x);
}
function rebuild(index){
 by('slot').length=1;
 for(let n=1;n<=projects.length;n++)option(n);
 by('slot').selectedIndex=index;
}
rebuild(0);
for(const action of ['up','down','rename','removeProject'])by(action).onclick=()=>{
 const i=by('slot').selectedIndex-1,key=projects[i];
 if(!key||offline||busy||chosen!==undefined)return;
 let next=i;
 if(action==='rename'){
  const name=by('projectName').value.trim();
  if(!name)return;
  names.set(key,name);
 }else if(action==='removeProject'){
  if(!confirm(t('删除该合成项目并撤销对应图片授权？','Remove this sample project and revoke its image?')))return;
  w.revoke(slot());names.delete(key);projects.splice(i,1);
  const snapshot=w.snapshot();delete snapshot.raw.draft['project:'+key];
  w=privateSite(snapshot,projects);next=Math.min(i,projects.length-1);
 }else{
  next=i+(action==='up'?-1:1);
  if(next<0||next>=projects.length)return;
  [projects[next],projects[i]]=[key,projects[next]];
 }
 rebuild(next+1);commit();render();
};
by('addProject').onclick=()=>{
 if(busy||chosen!==undefined||projects.length>=128)return;
 projects.push(crypto.randomUUID());option(projects.length);
 w=privateSite(w.snapshot(),projects);by('slot').selectedIndex=projects.length;
 commit();render();
};
let chosen,pending,en=false,busy=false,offline=false;
const t=(zh,english)=>en?english:zh;
function picture(id,key){
 const box=by(id);
 box.replaceChildren();
 if(key){
  if(!urls.has(key))urls.set(key,URL.createObjectURL(w.image(key)));
  const img=new Image();img.src=urls.get(key);img.alt=t('合成图片','Synthetic PNG');box.append(img);
 }else box.textContent=slot()==='avatar'?'EC':'—';
 box.dataset.key=key||'';
}
function render(message=''){
 document.documentElement.lang=en?'en':'zh-CN';
 for(const el of document.querySelectorAll('[data-en]'))el.textContent=t(el.dataset.zh,el.dataset.en);
 picture('original',undefined);picture('current',chosen===undefined?w.draft[slot()]:chosen);
 picture('draft',w.draft[slot()]);picture('visitor',w.visitor[slot()]);
 by('network').textContent=offline?t('恢复联网','Reconnect'):t('模拟断网','Go offline');
 by('status').textContent=message||t('仅限合成 PNG。当前标签刷新可回读。','Synthetic samples only. Reload within this tab.');
 by('versions').replaceChildren(...w.history().map((_,i)=>new Option(t('公开版本 ','Published v')+i,String(i))));
 by('versions').value=String(Math.max(0,w.live-1));
 for(const el of document.querySelectorAll('button,select,input'))el.disabled=busy;
 const selected=by('slot').selectedIndex-1;
 by('projectOps').hidden=selected<0;
 for(const [i,id] of projects.entries())if(names.has(id))by('slot').options[i+1].textContent=names.get(id);
 by('projectName').value=names.get(projects[selected])??'';
 for(const id of ['up','down','rename','removeProject'])by(id).disabled=busy||offline||chosen!==undefined||(id==='up'&&selected===0)||(id==='down'&&selected===projects.length-1);
 by('publish').disabled=busy||offline||chosen!==undefined;
 by('grant').checked=w.current(slot());
 by('grant').disabled=busy||chosen!==undefined||!w.draft[slot()];
 by('revoke').disabled=busy||(!w.visitor[slot()]&&!w.current(slot()));
 by('restore').disabled=busy||offline||chosen!==undefined;
 by('addProject').disabled=busy||offline||chosen!==undefined||projects.length>=128;
 by('save').disabled=busy||chosen===undefined;
 by('slot').disabled=busy||chosen!==undefined;
 by('cancel').disabled=busy||chosen===undefined;
}
function stage(asset){
 chosen=asset;
 pending={slot:slot(),assetId:asset,requestId:crypto.randomUUID(),expectedRevision:w.revision};
 render(t('预览中，尚未保存','Preview only · unsaved'));
}
async function choose(file){
 if(busy)return;
 busy=true;render();
 try{
  const key=await w.upload(slot(),file,async blob=>{
   const bitmap=await createImageBitmap(blob);bitmap.close();
  },offline?'offline':'online');
  const bytes=new Uint8Array(await w.image(key).arrayBuffer());
  encoded.set(key,btoa(Array.from(bytes,x=>String.fromCharCode(x)).join('')));
  busy=false;stage(key);
 }catch(error){
  busy=false;
  render(t('未更改草稿。请检查网络及 PNG（最多 64 KiB）','Draft unchanged. Check connection and PNG (64 KiB max)')+' · '+error.message);
 }
}
for(const el of document.querySelectorAll('[data-en]'))el.dataset.zh=el.textContent;
for(const id of ['A','B'])by(id).onclick=()=>{
 const canvas=document.createElement('canvas');canvas.width=canvas.height=136;
 const c=canvas.getContext('2d');c.fillStyle=id==='A'?'#175345':'#924927';c.fillRect(0,0,136,136);
 c.fillStyle='#ffefcb';c.textAlign='center';c.font='bold 64px Georgia';c.fillText(id,68,90);
 canvas.toBlob(blob=>{if(blob)void choose(blob);else render('PNG encoding failed');},'image/png');
};
by('file').onchange=event=>{
 const file=event.target.files[0];event.target.value='';if(file)void choose(file);
};
by('lang').onclick=()=>{en=!en;render();};
by('network').onclick=()=>{offline=!offline;render();};
by('slot').onchange=()=>render();
by('cancel').onclick=()=>{pending=chosen=undefined;render();};
by('detach').onclick=()=>stage(null);
by('save').onclick=()=>{
 try{w.save(pending,offline?'offline':'online');}
 catch(error){render(t('保存失败，选择保留','Save failed. Selection retained')+' · '+error.message);return;}
 pending=chosen=undefined;commit();render(t('已保存私人草稿，访客页面未变。','Private draft saved. Public view unchanged.'));
};
by('publish').onclick=()=>{w.publish(w.revision);commit();render(t('已在本地更新访客视图。','Local visitor view updated.'));};
by('restore').onclick=()=>{w.restore(Number(by('versions').value),w.revision);commit();render(t('仅恢复到私人草稿。','Restored to private draft only.'));};
render();

function revoke(){
 w.revoke(slot());
 for(const url of urls.values())URL.revokeObjectURL(url);
 urls.clear();commit();render(t('已停止网站展示，外部副本无法收回。','Site access stopped. Saved copies cannot be recalled.'));
}
by('grant').onchange=()=>{
 if(!by('grant').checked)return revoke();
 w.authorize(slot(),w.draft[slot()]);commit();render(t('已授权此图，请主动发布。','Approved for website. Publish to apply.'));
};
by('revoke').onclick=revoke;
