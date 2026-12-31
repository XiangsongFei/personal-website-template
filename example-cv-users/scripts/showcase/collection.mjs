import {createHash} from 'node:crypto'
import {emptyTextContent,validateTextContent} from '../../lib/editor/resume-text.ts'
import sharp from 'sharp'
export const digest=b=>createHash('sha256').update(b).digest('hex')
function identity(key){
 const h=digest('ecv-fictional-showcase-01/'+key)
 return [h.slice(0,8),h.slice(8,12),'4'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
}
const pair=(zh,en)=>({zh,en})
const items=[
 ['潮廊图书室','Tidal library','把阅读台沿向阳边界展开，留下可办夜读的小院。','A sunlit reading bench wraps around a small courtyard for evening readings.',1600,1000,'Section study'],
 ['回水花园','Rain garden','用三条缓坡小径连接雨水洼地和高处看台。','Three gently graded paths connect a rain basin to an elevated terrace.',1100,1400,'Planting plan'],
 ['旧港的早班车','First ferry','把合成的早高峰客流拆成出发、换乘和等候三段。','A fictional morning commute broken down into departures, transfers and waiting.',1440,900,'Travel survey'],
 ['风从哪里来','Follow the breeze','为虚构的校园设计周制作一组可叠印的双色海报。','Two-colour overprint posters for an imaginary campus design week.',960,1440,'Campaign study'],
 ['潮汐手账','Tide notes','设计一页记录水位的手机界面，让观测者可以单手记下变化。','A one-handed field logging interface for recording water levels.',1400,1000,'Mobile prototype'],
 ['岛间步行图','Island walks','区分遮阴、休息点和开放岸线，测试三种阅读距离。','A walking map with shade and rest stops, tested at three viewing distances.',1400,1050,'Wayfinding'],
 ['一个月的树影','Canopy calendar','用每日同一时刻的模拟光照做树荫覆盖日历。','A daily shade calendar using simulated light at a fixed hour.',1500,800,'Data journal'],
 ['校园修理铺','Fix it together','把工具借用和维修登记放在同一张服务蓝图上。','A service blueprint that connects borrowing tools and signing up for repairs.',1280,960,'Service design'],
 ['临时展亭','Shelter study','比较木构件的三种间距，观察顶棚下的光影。','A timber canopy study comparing three bay widths and the shadows below.',1600,910,'Construction study'],
 ['夜航标记','After dark','为夜间过河的人设计一套色彩与形状并行的站点标记。','A family of ferry markers pairing colour with shape after dark.',1080,1080,'Visual system']
]
export const intro=pair('我是许岚，一名虚构的空间与信息设计学生。我用地图、图表和小型建筑研究日常出行。页面中的经历、机构和图像均为演示创作。','I’m Lan Xu, a fictional student exploring everyday journeys through maps, diagrams and small buildings. All experience, institutions and images on this page were created for this demo.')
export function collection(){
 const profile=emptyTextContent('profile')
 Object.assign(profile.shared,{avatarInitials:'LX',footerName:'Lan Xu · Fictional portfolio',graduationValue:'2027'})
 profile.translations.zh.name='许岚 · 虚构示例'
 profile.translations.en.name='Lan Xu · Fictional demo'
 const row=(k,zh,en)=>({id:identity(k),position:0,translations:pair(zh,en)})
 const projects={entries:items.map(([title,en,description,summary,,,method],position)=>({
  ...row('project'+position,{title,description},{title:en,description:summary}),position,
  methods:pair([{id:identity('zh'+position),position:0,value:'个人习作'}],[{id:identity('en'+position),position:0,value:method}])
 }))}
 const education={entries:[{...row('education',{title:'澄湾设计学院（虚构）',program:'信息与空间设计',period:'2023–2027'},{title:'Clearbay Design School (fictional)',program:'Information and spatial design',period:'2023–2027'}),category:'undergraduate'}]}
 const experience={entries:[row('experience',{organization:'汀线实验室（虚构）',title:'暑期实习生',description:'整理校园步行调研，绘制三条校园路线。'},{organization:'Tidemark Lab (fictional)',title:'Summer intern',description:'Organised a student walking survey and mapped three campus routes.'})]}
 const skills={entries:[row('skills',{title:'设计工具',items:'制图、排版、数据可视化'},{title:'Design tools',items:'Mapping, typography, data visualisation'})]}
 const contact={focus:[],status:[],translations:pair({contactLabel:'联系方式',availability:'示例邮箱，不接收邮件'},{contactLabel:'Contact',availability:'Fictional address. No messages are delivered.'})}
 const links=emptyTextContent('links');links.shared.email='lan@example.invalid';links.shared.emailLabel='Email'
 const data={profile,education,experience,skills,projects,contact,links}
 for(const [k,x]of Object.entries(data))validateTextContent(k,x)
 return data
}
const rep=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('')
const ink='#123e39',jade='#43937a',sun='#dc713c',paper='#faf5e9'
const rect=(x,y,w,h,fill=ink,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`
const dot=(x,y,r,c)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`
const path=(d,c=ink,w=3)=>`<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none"/>`
function drawing(i){
 switch(i){
 case 0:return rect(40,407,920,8)+rep(4,k=>path(`M${95+k*205} 403v-219l105 -58 99 58v219`)+rect(106+k*205,193,180,96,'#a9d8c7')+rep(5,j=>rect(108+k*205+j*36,192,4,208)))+rect(152,324,690,11,sun)+dot(760,63,46,'#edbd5e')
 case 1:return rep(15,k=>path(`M0 ${40+k*26} Q320 ${220+k*22} 550 ${60+k*22}T1000 ${100+k*22}`,'#b7cbb0',2))+rep(78,k=>dot(70+(k*117)%850,64+(k*61)%323,11+k%20,[ink,jade,'#aac582'][k%3]))+path('M10 420 Q412 495 452 213 T989 55',paper,32)+path('M10 420 Q412 495 452 213 T989 55',sun,4)
 case 2:return rep(6,k=>path(`M55 ${80+k*62}h880`,'#abbeb6',1))+rep(24,k=>{const h=55+Math.round(212*Math.sin(k/7)**2);return rect(65+k*36,390-h,24,h,jade)+rect(65+k*36,356-h,24,32,k%3?ink:sun)})+rep(6,k=>`<text x="${60+144*k}" y="425" font-size="18">0${k+4}:00</text>`)
 case 3:return rep(13,k=>path(`M10 ${115+k*22} C310 ${-160+k*25} 590 ${700-k*19} 989 ${90+k*24}`,k%2?ink:sun,15))+dot(170,320,80,'#ebb354')
 case 4:return rep(3,k=>rect(122+k*270,10,220,420,ink,28)+rect(129+k*270,17,206,406,paper,23)+dot(231+k*270,145,79,[sun,jade,ink][k])+rep(6,j=>rect(156+k*270,259+j*16,150-((j+k)%3)*22,6,ink,2))+rect(157+k*270,375,146,27,jade,12))
 case 5:return rep(6,k=>path(`M0 ${30+k*67} L240 ${100+k*56} 640 ${39+k*59} 1000 ${99+k*63}`,'#d6d2bc',14))+path('M130 470Q500 240 355 10','#93cbc6',131)+path('M31 115H228L499 309H702V125H960',sun,11)+[[228,115],[499,309],[702,309],[702,125]].map(([x,y])=>dot(x,y,23,ink)+dot(x,y,12,paper)).join('')
 case 6:return rep(31,k=>rect(48+k%8*114,36+Math.floor(k/8)*95,96,82,[ink,jade,'#8ab58b','#dae3a5'][(k*7+Math.floor(k/3))%4],6)+`<text x="${64+k%8*114}" y="${74+Math.floor(k/8)*95}" font-size="24" fill="white">${k+1}</text>`)
 case 7:return rep(4,k=>path(`M60 ${75+99*k}h880`,ink,2)+rep(5,j=>rect(64+182*j,42+k*99,145,66,(k+j)%3?jade:sun,8)+path(`M${80+182*j} ${68+k*99}h83m-83 13h61`,paper,5)))
 case 8:return rep(16,k=>path(`M${80+46*k} ${442-k*6}v-238l149 -120v245`,k%5?ink:sun,8))+path('M45 452L937 335',jade,7)
 case 9:return rect(0,0,1000,460,ink)+rep(5,k=>dot(135+182*k,228,74,k%2?jade:sun)+rep(k+1,j=>rect(128+182*k+(j-k/2)*20,190,9,76,paper,4)))
 default:return dot(500,218,208,jade)+dot(470,186,110,'#ffce96')+path('M340 168 Q367 12 570 94 L594 186 466 147 344 206Z',ink,32)+dot(449,200,7,ink)+dot(524,200,7,ink)+path('M458 252q28 23 56 -5',ink,6)+path('M350 380q140 -146 304 0',ink,70)
 }
}
export async function art(index){
 const [,title,,,width,height,caption]=items[index]??[null,'',null,null,512,512,'']
 const scale=Math.min(width/1100,height/720)
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'">'+rect(0,0,width,height,paper)+
  '<g transform="translate('+width/2+' '+height/2+') scale('+scale+') translate(-500 -220)" font-family="sans-serif" fill="'+ink+'">'+
  (index<0?'':'<text y="-42" font-size="63" font-weight="bold">'+title+'</text><text y="534" font-size="26">LAN XU / '+String(index+1).padStart(2,'0')+'     '+caption+'     ·     Fictional study</text>')+
  drawing(index)+'</g></svg>'
 const png=await sharp(Buffer.from(svg)).png().toBuffer()
 const chunks=[png.subarray(0,8)]
 for(let i=8;i<png.length;){
  const end=i+12+png.readUInt32BE(i)
  if(['IHDR','IDAT','IEND'].includes(png.toString('ascii',i+4,i+8)))chunks.push(png.subarray(i,end))
  i=end
 }
 return Buffer.concat(chunks)
}
