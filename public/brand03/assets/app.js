"use strict";
// Original vector artwork. Every preview is local and uses the same fictional portfolio.
const svg = (box, body, cls = '') => `<svg preserveAspectRatio="xMidYMid slice" aria-hidden="true" class="${cls}" viewBox="0 0 ${box}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const paths = {
    eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    back: 'M20 12H4m7-7-7 7 7 7',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    desktop: 'M2 4h20v13H2ZM12 17v4M8 21h8',
    phone: 'M7 2h10q1 0 1 1v18q0 1-1 1H7q-1 0-1-1V3q0-1 1-1ZM11 19h2',
    reset: 'M4 4v6h6M4 10a8.5 8.5 0 1 1 .8 6',
    arrow: 'M4 12h16m-7-7 7 7-7 7',
    up: 'M6 18 18 6M6 6h12v12',
    down: 'M6 9l6 6 6-6',
    globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z',
    menu: 'M3 6h18M3 12h18M3 18h18',
    close: 'M5 5l14 14M19 5 5 19',
    resume: 'M5 2h10l4 4v16H5ZM14 2v5h5M9 11h6m-6 4h6m-6 4h3',
    site: 'M2 4h20v16H2ZM2 9h20m-16-2.5h.2m3 0h.2M9 9v11',
    edit: 'M15 5l4 4m-14 6L17 3q1-1 2 0l2 2q1 1 0 2L9 19l-6 2Z',
    zoom: 'M4 10V4h6M14 4h6v6m0 4v6h-6m-4 0H4v-6',
    team: 'M2 21v-2a6 6 0 0 1 12 0v2M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM16 3q6 4 0 8m1 3q5 1 5 7',
    brief: 'M2 7h20v14H2ZM8 7V3h8v4M2 11q10 5 20 0M12 13v3',
    ai: 'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM19 1v6m-3-3h6',
    search: 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-2 6 6 6M7 10l2 2 4-4',
    tick: 'M4 12l5 5L20 6',
    add: 'M5 12h14M12 5v14',
    lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
    mail: 'M2 5h20v14H2ZM3 6l9 7 9-7',
};
const icon = (key) => svg('24 24', `<path d="${paths[key]}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`, 'icon');
let pic = 0;
const portrait = () => face.replaceAll('portrait', 'face' + ++pic);
const face = svg('160 160', `
<circle cx="80" cy="80" r="80" fill="#f6e2c4"/>
<clipPath id="portrait"><circle cx="80" cy="80" r="80"/></clipPath>
<g clip-path="url(#portrait)">
<path fill="#202e31" d="M34 113Q24 98 38 64Q35 21 74 20Q97 12 117 33Q131 46 130 78Q133 103 144 110Q124 132 88 130Z"/>
<path fill="var(--accent,#215e56)" d="M9 168Q11 126 53 115L92 107Q139 116 150 170Z"/>
<path fill="#fcc19a" d="m66 92 1 19-12 5q4 23 26 27 16-5 27-29l-14-5V86Z"/>
<path fill="#de8465" d="M66 98q8 17 26 17l2-23Z"/>
<path fill="#ffc9a3" d="M48 57q0 48 28 51 18 0 29-25 11 2 12-9 0-10-11-5L97 42 74 34Z"/>
<path fill="#243135" d="M41 62q1-37 35-37 37 0 42 41l-13 5q-13-12-19-31-18 20-45 22Z"/>
<g stroke="#272e2d" stroke-width="2.6" fill="none" stroke-linecap="round"><path d="M51 64l9-2M79 61l11 1M62 89q8 8 18-1"/><path stroke="#cf7c5f" d="m69 70-3 10 5 1"/></g>
<g fill="#202e31"><ellipse cx="56" cy="71" rx="2.3" ry="3.2"/><ellipse cx="84" cy="70" rx="2.3" ry="3.2"/></g>
<path fill="#ed9474" d="M50 77q9-3 10 3l-9 2zm32 2q6-6 13-1-4 6-13 1"/>
<circle fill="#fffae4" cx="109" cy="85" r="4"/>
<path fill="#fff8e7" d="m65 108 15 30-19-9-12-13Zm30 1-15 29 24-10 8-13Z"/>
<path d="M39 116Q20 124 16 153M107 37q14 8 14 31M48 42q7-12 18-13" stroke="#729889" stroke-width="2" fill="none"/>
</g>`, 'face');
const hills = svg('320 190', `
<path fill="#c1daca" d="M0 0H320V190H0z"/>
<circle cx="227" cy="56" r="32" fill="#fff5ce"/>
<path fill="#94bbab" d="M0 85 37 63 55 67 94 42 123 57 130 54 184 90 205 92 251 66 269 70 320 35V190H0Z"/>
<path fill="#62978a" d="M0 77 23 82 60 69 75 78 90 74 165 111 193 98 233 90 249 85 268 88 320 58V190H0Z"/>
<path fill="#347565" d="M0 66Q89 76 180 127T320 96V190H0Z"/>
<path fill="#194e46" d="M0 128Q32 132 61 142T160 130Q220 104 320 84V190H0Z"/>
<path fill="#8fb770" d="M0 92Q40 88 103 130T320 152V190H0Z"/>
<path fill="#ecdc9d" d="M75 190Q158 152 95 135T89 106Q49 121 107 130T113 190Z"/>
<g fill="#123f37">${Array.from({ length: 32 }, (_, i) => `<path transform="translate(${188 + i * 4.5} ${137 - i * 0.84}) scale(${0.32 + ((i * 19) % 11) * 0.04})" d="M0 0l-12 0 8-16h-5l6-14h-3l6-18 6 18H4l6 14H5l8 16Z"/>`).join('')}</g>
<path fill="#225545" d="M111 190Q250 116 320 105V190Z"/>
<path stroke="#315c55" stroke-width="2.1" fill="none" d="M150 39q6 0 9 4 2-6 9-7m-1-8q6 0 9 4 2-6 9-7"/>
`, 'project-art');
const objectArt = svg('320 190', `
<path fill="#e7c7ad" d="M0 0H320V190H0z"/>
<path fill="#d2a384" d="m0 168 143-119 177 9v132H0Z"/>
<g transform="translate(161,98) rotate(-14)">
<path fill="#976651" d="M-82-52-58-66 64-57 62 78-81 78Z"/>
<rect x="-58" y="-70" width="120" height="146" fill="#f2e5c9"/>
<rect x="-60" y="-75" width="120" height="146" fill="#fcf1db"/>
<path fill="#ed6941" d="M-60 71V-28Q-10-28-10 22Q-10-6 60-6V71Z"/>
<path fill="#522f35" d="M-60 71V54Q-10 54-10 22Q-10 58 60 35V71Z"/>
<circle cx="23" cy="-9" r="18" fill="#ea9b2f"/>
<text x="-49" y="-39" font-size="34" font-family="Georgia,serif" fill="#412f2e" letter-spacing="-2">Forma</text>
<path stroke="#ad7158" d="M-54-75V70"/>
</g>`, 'project-art');
// A contour is sampled at three different scales. The back ranges have quieter edges.
function contour(points, start, rough, fill) {
    const n = points.length - 1;
    let d = 'M0 405';
    for (let i = 0; i <= 800; i++) {
        const p = (i * n) / 800, k = Math.min(n - 1, Math.floor(p)), x = p - k;
        const y = points[k] * (1 - x) +
            points[k + 1] * x +
            rough *
                (Math.sin(0.88 * i + start) +
                    Math.sin(i * 2.56) +
                    1.4 * Math.cos(i / 4 + start) +
                    Math.cos(i / 13) * 3);
        d += 'L' + i * 2 + ' ' + Math.round(y);
    }
    return '<path fill="' + fill + '" d="' + d + 'V405Z"/>';
}
function forest(x, base, count, height, slope, fill, seed) {
    return ('<g fill="' +
        fill +
        '">' +
        Array.from({ length: count }, (_, i) => {
            const scale = (height * (0.4 + 0.52 * (0.5 + Math.cos(seed + i * 1.45) * 0.5) + 0.19 * Math.sin(i * 3))) / 90;
            const step = (i + 0.35 * Math.sin(i * 2.7)) * height * 0.18;
            return ('<use href="#fir" transform="translate(' +
                Math.round(x + step) +
                ' ' +
                Math.round(base + step * slope + 2 * Math.cos(i)) +
                ') scale(' +
                scale.toFixed(2) +
                ')"/>');
        }).join('') +
        '</g>');
}
// UX-PUBLIC-07 · selected Playful Premium.
const edition = 'B';
document.documentElement.dataset.edition = edition;
const warm = edition === 'B';
const landscapeDetails = warm ? `
 <g class="afternoon">
  <circle cx="636" cy="212" r="53" fill="#f6d28b"/>
  <path d="M568 205q21-4 38 0t58 0h-98M629 188q49-8 81 0" fill="#fffef3" opacity=".84"/>
  <path d="M597 213q11 1 54-1" stroke="#f9ebbc" stroke-width="2" fill="none"/>
 </g>` : `<circle cx="622" cy="221" r="38" fill="#ecd8a8" opacity=".78"/>`;
function fieldNotes(){
 const count=warm?64:30;
 return Array.from({length:count},(_,i)=>{
  const x= i%2? 122+(i*63)%204: 1046+(i*127)%383;
  const y= 381+(i*19)%31;
  return `<g transform="translate(${x} ${y}) scale(${(i%5+5)/10})">
   <path d="M0 0q0-6-2-14M0-4q4-6 7-6-1 4-7 6" stroke="#477853" stroke-width="1.3" fill="none"/>
   <path d="M-2-12q-7-3-3-6l3 2q0-5 3-3 3 4-3 7" fill="${i%3?'#fff9db':'#eab453'}"/></g>`;
 }).join('');
}
const panorama = svg('1600 405', `
<defs>
 <path id="fir" d="M-1 1V-9l-16 3 9-15-6 2 9-17-7 4 9-20-5 1 6-17-3 3L0-90 6-63 3-66 9-47 4-50 11-31 6-34 15-18 9-20 18-5 2-9 2 1Z"/>
 <path id="swift" d="M0 0Q9-1 15 5Q20-5 35-4Q22-1 16 10L14 9Q11 4 0 0Z"/>
 <linearGradient id="fog" x2="0" y2="1"><stop stop-color="#cadfd6"/><stop offset="1" stop-color="#f2f8eb"/></linearGradient>
 <linearGradient id="meadow" x2=".2" y2="1"><stop stop-color="#b1d29a"/><stop offset="1" stop-color="#7fba91"/></linearGradient>
</defs>
${landscapeDetails}
<g class="swifts" fill="#356957" opacity=".81"><use href="#swift" transform="translate(672 131) scale(.78) rotate(-9)"/><use href="#swift" transform="translate(711 110) scale(.48) rotate(12)"/><use href="#swift" transform="translate(694 152) scale(.38)"/></g>
<g fill="#fff" opacity=".8"><path d="M0 151q16-5 31-2 15-31 46-4 19-4 28 6l35 2H0Z"/><path d="M1364 82q10-8 22-7 32-31 65 0 14-6 23 6l28 3h-159Z"/></g>
${contour([149, 219, 234, 261, 285, 276, 221, 192, 230, 183, 141, 198, 163, 178, 115, 169, 92], 2, 1.4, 'url(#fog)')}
${contour([221, 238, 284, 301, 263, 267, 214, 247, 270, 219, 200, 193, 242, 196, 147, 121, 172], 4, 0.9, '#bdd9ca')}
${contour([188, 255, 268, 280, 301, 299, 280, 234, 247, 224, 258, 218, 182, 228, 188, 204, 144], 1, 1.1, '#a5ccbb')}
<path d="M463 287L669 252 704 254 781 279 890 248 947 262 1016 247 1180 304Z" fill="#8bb9a4" opacity=".65"/>
<path fill="#fff8df" opacity=".48" d="M0 234Q243 286 541 273T935 274Q1196 257 1600 177V296H0Z"/>
<path fill="#dfeddb" d="M0 281Q266 306 576 283T1120 273L1600 255V405H0Z"/>
<path fill="#c7e2d4" d="M0 304Q472 291 659 289T1120 289H1600V405H0Z"/>
<g class="water" fill="#fffbef">${Array.from({ length: 32 }, (_, i) => `<path d="M${((i * 191) % 840) + 300} ${293 + ((i * 11) % 43)}l${8 + ((i * 18) % 62)} 1h-39Z"/>`).join('')}</g>
<g stroke="#fdf9de" stroke-linecap="round" fill="none" opacity=".85">
<path d="M564 309h34m124 9h63m-120 9h18m-153-14h21m155-11h25m47-4h23"/>
</g><path fill="#8db9a4" d="M0 211Q195 307 538 311L0 323ZM1600 159Q1395 261 1280 271T860 311L1600 298Z"/>
${forest(-10, 245, 31, 41, 0.32, '#74ac95', 3)}${forest(1245, 296, 45, 52, -0.27, '#73a98e', 2)}
<path fill="#74ac95" d="M0 238 234 314Q293 324 368 332H0ZM1600 191 1245 295Q1106 320 1052 339H1600Z"/>
<g class="sail"><g transform="translate(664,293)">
 <path fill="#fff9de" d="M-19-2 1-34V-2ZM4-22 14-2H4Z"/>
 <path d="M1-34l-10 2 10 3" fill="#c6773a"/><path fill="#365e54" d="M-22 0H17L12 5H-14Z"/>
 <path stroke="#ecf6df" stroke-width="2" d="M-24 9H5M-14 14H15M-4 18H1"/>
</g></g>
<path fill="#a4c888" d="M0 289C236 295 282 353 606 357S1168 303 1330 315 1512 319 1600 290V405H0Z"/>
<path fill="url(#meadow)" d="M0 306Q214 310 395 355T919 346 1600 242V405H0Z"/>
<path fill="#dce4ab" d="M0 355Q144 320 361 363T798 405H0Z"/>
<path fill="#faf1ce" d="M320 405C348 381 494 388 479 359C470 344 386 347 410 328C394 346 495 339 501 360C508 385 403 386 377 405Z"/>
${forest(1351, 369, 34, 82, -0.27, '#528f76', 1)}
<path fill="#528f76" d="m1600 289-249 75-334 41h583Z"/>
${forest(-10, 364, 13, 68, 0.19, '#488870', 3)}
<path fill="#488870" d="m0 349 166 36 126 20H0Z"/>
<g fill="#276a56"><use href="#fir" transform="translate(33 400) scale(1.48)"/><use href="#fir" transform="translate(79 404) scale(.89)"/><use href="#fir" transform="translate(1545 410) scale(1.72)"/><use href="#fir" transform="translate(1497 419) scale(1.39)"/><use href="#fir" transform="translate(1584 407) scale(1.23)"/></g>
<path d="M0 386Q71 376 172 404H0M1600 377Q1418 390 1351 405H1600" fill="#276a56"/>
<path d="M596 397Q819 376 1040 330Q879 378 596 397" fill="#d1e6aa" opacity=".7"/>
<g fill="#426c55" transform="translate(516 370)"><ellipse cx="-2" cy="2" rx="10" ry="1.6" opacity=".3"/><path d="M-5-6H3L6-12 9-12 13-9 9-7 6-7 4 0H2L1-3H-4L-6 0H-8L-7-5Z"/><path class="tail" d="M-6-4Q-13-9-11-12Q-9-13-4-5Z"/></g>
${fieldNotes()}<g fill="#faf4bf">${Array.from({ length: 43 }, (_, i) => `<circle cx="${(i % 2 ? 1100 : 176) + ((i * 97) % 170)}" cy="${367 + ((i * 47) % 39)}" r="${1 + (i % 4) / 3}"/>`).join('')}</g>
<g transform="translate(480 362) scale(1.08)"><ellipse cx="-5" cy="2" rx="12" ry="2" fill="#608467" opacity=".45"/><path d="m-2-14-6 14m7-12L4 0" stroke="#254a3d" stroke-width="3.3" fill="none"/><path d="m8-16 3 16" stroke="#274f42" stroke-width="1.4"/><path d="m-5-19 6-3 4 7 4-1 1 4-5 2-11-1Z" fill="#d56836"/><rect x="-9" y="-21" width="6" height="12" rx="2" fill="#214c45"/><circle cx="0" cy="-25" r="3.6" fill="#bb6849"/><path d="m-5-24q0-8 8-4l4 3Z" fill="#1e443c"/></g>
`, 'panorama').replace(/#[a-fA-F0-9]{6}/g,hex=>({
 '#cadfd6':warm?'#d5e2d5':'#dae3db','#f2f8eb':'#f8f8ed',
 '#bdd9ca':warm?'#bcd8cb':'#c7d8cf','#a5ccbb':warm?'#a3c7b4':'#aec7bb',
 '#8bb9a4':'#8bb5a7','#dfeddb':'#ebedce','#c7e2d4':warm?'#abdacb':'#b9d9d2',
 '#b1d29a':warm?'#bcd37f':'#b6c99e','#7fb77a':'#91b58e',
 '#74ac95':warm?'#66a488':'#7ba693','#488870':'#397965',
 '#276a56':warm?'#185a49':'#245746','#528f76':'#497e68'
})[hex]||hex);

const experience = () => [
    [
        '2024 – 2026',
        t('屿光设计 · 产品设计师', 'Islelight Studio · Product designer'),
        t('负责出行产品的交互设计，组织可用性走查，搭建双语组件库。', 'Led interaction design for travel tools, ran usability reviews and built a bilingual component library.'),
    ],
    [
        '2023 – 2024',
        t('轻舟工作室 · 设计实习生', 'Lightboat Studio · Design intern'),
        t('绘制城市导览地图，参与访谈与网站原型测试。', 'Illustrated city maps and tested web prototypes with local readers.'),
    ],
];
const projects = () => [
    [
        '2025',
        t('山径 · 徒步指南', 'Trail Notes'),
        t('为初次徒步的人设计路线筛选和离线地图，让坡度与补给点一目了然。', 'Designed trail filters and offline maps that show slopes and water stops for first-time hikers.'),
    ],
    [
        '2024',
        t('Forma · 城市读本', 'Forma City Guide'),
        t('设计城市文化读本的视觉系统，将街区故事转化为双语导览。', 'Created a visual identity and turned neighborhood stories into bilingual walking guides.'),
    ],
];
const details = (title, items) => `<section class="details"><h3>${title}</h3>${items.map(([date, head, text]) => `<div><time>${date}</time><div><b>${head}</b><p>${text}</p></div></div>`).join('')}</section>`;
const faq = () => [
    [
        t('我可以只写简历，不发布网站吗？', 'Can I keep my résumé private?'),
        t('可以。保存草稿和发布网站是两个独立操作。你可以先完善内容，只在预览满意且账户支持时选择发布。', 'Yes. Saving a draft and publishing a website are separate actions. You can keep editing privately and publish only when you choose, if enabled.'),
    ],
    [
        t('中英文版本需要分别填写吗？', 'How do the two languages work?'),
        t('可以分别编写中文和英文版本。切换界面语言不会自动翻译你的简历，方便你针对不同岗位调整内容。', 'Write each version separately. Switching the interface language keeps your own wording intact so you can tailor it to each role.'),
    ],
    [
        t('发布个人网站后，企业能直接检索我的简历吗？', 'Does publishing make my résumé searchable by employers?'),
        t('不会自动加入人才库。公开网站可由访客浏览，企业在人才库中能检索哪些资料，取决于你在求职中心的授权。', 'No. Visitors can view a public website. Inclusion in the talent pool is a separate choice you make in the job search workspace.'),
    ],
    [
        t('企业如何开始招聘？', 'How can my team start hiring?'),
        t('登录后查看企业工作台入口，创建或加入企业并按提示提交认证。岗位管理、人才检索和人工联系还取决于团队角色及授权范围。', 'Look for the hiring workspace after signing in. Create or join a company and follow the verification steps. Roles and permissions determine which tools are available.'),
    ],
    [
        t('哪些功能可以免费开始使用？', 'What can I start for free?'),
        t('可以免费开始创建简历。网站发布、AI 辅助及招聘服务以账户权限为准。没有相应权限时，这些功能暂不开放。', 'You can start creating a résumé for free. Publishing, AI and hiring access depend on your account. Tools without the required permissions remain unavailable.'),
    ],
]
    .map(([q, a]) => `<details><summary>${q}${icon('add')}</summary><p>${a}</p></details>`)
    .join('');
const app = document.querySelector('#app'), modal = document.querySelector('dialog');
const section = document.body.dataset.page;
const path = document.body.dataset.root;
const isHome = section === 'home';
const initial = {
    zh: { name: '林知夏', role: '产品设计师', bio: '我用设计拉近人与自然的距离。', project: '山径 · 徒步指南' },
    en: {
        name: 'Zixia Lin',
        role: 'Product designer',
        bio: 'I design for life outdoors.',
        project: 'Trail Notes',
    },
};
let data = structuredClone(initial);
let language = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh';
if (location.hash === '#en' || location.hash === '#zh')
    language = location.hash.slice(1);
if (!new URLSearchParams(location.search).has('lang')) {
    try {
        const saved = sessionStorage.getItem('preferredLanguageSession');
        if (saved === 'en' || saved === 'zh') language = saved;
        else if (!navigator.language.startsWith('zh')) language = 'en';
    } catch { /* use the default */ }
}
function classicAnchor() {
    if (isHome && /^#(about|education|experience|projects|skills|awards|contact)$/.test(location.hash))
        location.replace('/demo?lang=' + language + location.hash);
}
classicAnchor();
window.addEventListener('hashchange', classicAnchor);
let view = 'site', tone = 0, narrow = false, selected = false, overlay = '', previous = null;
let exampleLang = language;
const t = (zh, en) => (language === 'zh' ? zh : en);
const esc = (str) => str.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const value = (field, lang = language) => data[lang][field] || initial[lang][field];
const slot = (field) => `<span data-bind="${field}">${esc(value(field))}</span>`;
const link = (page, lang = language) => (page === 'home' ? '/' : '/' + page) + '?lang=' + lang;
const same = (hash) => (isHome ? '#' + hash : link('home') + '#' + hash);
const mark = (dark = false) => `<a class="word" href="${link('home')}" aria-label="EXAMPLE_CV">${dark ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -1 305 38" fill="#fcfdfb" fill-rule="evenodd" role="img" aria-label="EXAMPLE_CV"><title>EXAMPLE_CV</title><path transform="translate(1.0)" d="M20 0H0V30H20V26H4.5V16.6H18V12.6H4.5V4H20Z"/><path transform="translate(28.0)" d="M0 0H5.4L13 11.6 20.6 0H26L15.8 14.7 26.5 30H21L13 18 5 30H-.5L10.2 14.7Z"/><path transform="translate(59.6)" d="M0 30 11.9 0H17L29 30H24L21.1 22.3H7.8L4.9 30ZM9.3 18.3H19.6L14.45 4.6Z"/><path transform="translate(94.9)" d="M0 30V0H6L16 23.4 26 0H32V30H27.7V6.8L17.8 30H14.2L4.3 6.8V30Z"/><path transform="translate(134.3)" d="M0 30V0H11C25.6 0 25.5 19.5 11 19.5H4.5V30ZM4.5 4V15.5H11C19.4 15.5 19.4 4 11 4Z"/><path transform="translate(162.6)" d="M0 0H4.5V26H19V30H0Z"/><path transform="translate(188.1)" d="M20 0H0V30H20V26H4.5V16.6H18V12.6H4.5V4H20Z"/><path class="underscore" fill="#7ad8ac" d="M213.9 31h24v4.6h-24z"/><path transform="translate(243.5)" d="M27 8.3 23 10C19.4.1 4.7 2.4 4.7 15S19.4 29.9 23 20L27 21.7C21.4 36.4 0 32.5 0 15S21.4-6.4 27 8.3Z"/><path transform="translate(276.0)" d="M0 0H5L14 24.4 23 0H28L16.5 30H11.5Z"/></svg>' : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -1 305 38" fill="#11251f" fill-rule="evenodd" role="img" aria-label="EXAMPLE_CV"><title>EXAMPLE_CV</title><path transform="translate(1.0)" d="M20 0H0V30H20V26H4.5V16.6H18V12.6H4.5V4H20Z"/><path transform="translate(28.0)" d="M0 0H5.4L13 11.6 20.6 0H26L15.8 14.7 26.5 30H21L13 18 5 30H-.5L10.2 14.7Z"/><path transform="translate(59.6)" d="M0 30 11.9 0H17L29 30H24L21.1 22.3H7.8L4.9 30ZM9.3 18.3H19.6L14.45 4.6Z"/><path transform="translate(94.9)" d="M0 30V0H6L16 23.4 26 0H32V30H27.7V6.8L17.8 30H14.2L4.3 6.8V30Z"/><path transform="translate(134.3)" d="M0 30V0H11C25.6 0 25.5 19.5 11 19.5H4.5V30ZM4.5 4V15.5H11C19.4 15.5 19.4 4 11 4Z"/><path transform="translate(162.6)" d="M0 0H4.5V26H19V30H0Z"/><path transform="translate(188.1)" d="M20 0H0V30H20V26H4.5V16.6H18V12.6H4.5V4H20Z"/><path class="underscore" fill="#187454" d="M213.9 31h24v4.6h-24z"/><path transform="translate(243.5)" d="M27 8.3 23 10C19.4.1 4.7 2.4 4.7 15S19.4 29.9 23 20L27 21.7C21.4 36.4 0 32.5 0 15S21.4-6.4 27 8.3Z"/><path transform="translate(276.0)" d="M0 0H5L14 24.4 23 0H28L16.5 30H11.5Z"/></svg>'}</a>`;
const locale = () => `<button class="locale" data-action="language" aria-label="${t('Switch to English', '切换为中文')}">${icon('globe')}${t('EN', '中文')}</button>`;
const heading = (view) => (view === 'site' ? t('网站', 'Website') : t('简历', 'Résumé'));
function toggles() {
    return `<div class="seg" role="group" aria-label="${t('展示方式', 'View')}">${['site', 'cv'].map((v) => `<button data-view="${v}" aria-pressed="${view === v}">${heading(v)}</button>`).join('')}</div>`;
}
function colors() {
    return `<div class="colors" role="group" aria-label="${t('配色', 'Colors')}">${[t('松林绿', 'Pine'), t('湖水蓝', 'Lake'), t('枫叶红', 'Maple')].map((name, k) => `<button data-tone="${k}" aria-pressed="${tone === k}" aria-label="${name}" title="${name}"><span></span></button>`).join('')}</div>`;
}
function devices() {
    return `<div class="devices">${['desktop', 'phone'].map((k, i) => `<button data-device="${k}" aria-label="${[t('桌面预览', 'Desktop preview'), t('手机预览', 'Mobile preview')][i]}" aria-pressed="${narrow === !!i}">${icon(k)}</button>`).join('')}</div>`;
}
const action = (id, label, cls = 'plain', ic) => `<button data-action="${id}" class="${cls}">${label}${ic ? icon(ic) : ''}</button>`;
const enlarge = () => `<button data-action="expand" aria-label="${t('展开完整作品', 'Open full sample')}" title="${t('展开完整作品', 'Open full sample')}">${icon('zoom')}</button>`;
function portfolio(full = false) {
    return `<div class="site"><div class="site-head"><b>${slot('name')}<i>.</i></b>
 ${[
        [t('项目', 'Work'), 'projects'],
        [t('经历', 'Experience'), 'jobs'],
        [t('关于我', 'About'), 'intro'],
    ]
        .map(([title, id]) => `<button data-focus="${id}">${title}</button>`)
        .join('')}</div>
 <div class="intro" data-target="intro">${portrait()}<div><h3>${t('你好，我是', 'Hi, I’m ')}${slot('name')}</h3><strong>${slot('role')}</strong><p>${slot('bio')}</p></div></div>
 <div class="selected" data-target="projects"><b>${t('精选项目', 'Selected projects')}</b><small>01 — 02</small></div>
 <div class="gallery">${[hills, objectArt].map((art, i) => `<button data-focus="work${i}">${art}<b>${i ? projects()[1][1] : slot('project')}${icon('up')}</b><small>${i ? t('品牌与编辑设计', 'Visual identity') : t('移动应用设计', 'Mobile app design')}</small></button>`).join('')}</div>
 ${full
        ? `<div class="more">${projects()
            .map(([year, title, text], i) => `<article data-target="work${i}"><time>${year}</time><h3>${i ? title : slot('project')}</h3><p>${text}</p></article>`)
            .join('')}
 <div data-target="jobs">${details(t('工作经历', 'Experience'), experience())}</div><p>zixia@studio.example</p></div>`
        : ''}</div>`;
}
function cv(full = false) {
    const sample = projects();
    sample[0][1] = slot('project');
    if (!full) {
        sample[0][2] = t('为徒步新手设计路线筛选与离线地图。', 'Designed trail filters and offline maps for hikers.');
        sample[1][2] = t('设计双语城市读本及街区导览。', 'Designed a bilingual city guide.');
    }
    return `<div class="paper"><div class="intro">${portrait()}<div><h3>${slot('name')}</h3><strong>${slot('role')}</strong><small>zixia@studio.example</small></div></div>
 <p>${slot('bio')}</p>${details(t('项目经历', 'Projects'), sample)}
 ${full ? details(t('工作经历', 'Experience'), experience()) + details(t('教育背景', 'Education'), [['2020 – 2024', t('海岬设计学院 · 视觉传达学士', 'Cape College of Design · Visual Communication'), t('信息与交互设计方向', 'Focus on interaction design')]]) + `<h3>${t('技能与语言', 'Skills and languages')}</h3><p>${t('用户研究、原型设计、插画、Figma · 中文、英语', 'Research, prototyping, illustration, Figma · Chinese and English')}</p>` : ''}</div>`;
}
function surface(full = false) {
    return view === 'cv' ? cv(full) : portfolio(full);
}
function viewer(edit = false) {
    return `<div class="viewer">
 <div class="frame"><div class="chrome">
 <div class="dots" aria-hidden="true"><i></i><i></i><i></i></div>
 <span>${icon('lock')}<span>zixia.example</span></span>
 ${edit ? locale() : `<button class="quick" data-action="edit">${icon('edit')}${t('编辑示例', 'Edit sample')}</button>`}</div>
 <div class="stage"><div class="sheet" tabindex="0" aria-label="${t('互动预览', 'Interactive preview')}">${surface()}</div></div>
 <div class="controls">${toggles()}${edit ? '' : colors()}<div class="end">${devices()}${enlarge()}</div></div>
 </div></div>`;
}
function form() {
    const names = {
        name: t('姓名', 'Name'),
        role: t('职业方向', 'Role'),
        bio: t('个人介绍', 'About me'),
        project: t('项目名称', 'Project title'),
    };
    return `<div class="form"><div class="form-title"><b>${t('示例资料', 'Sample profile')}</b><button data-action="reset">${icon('reset')}${t('恢复示例', 'Reset')}</button></div>
 <div class="fields">${Object.keys(names).map((k) => `<label class="${k}">${names[k]}${k === 'bio' ? `<textarea autocomplete="off" rows="2" data-field="bio" maxlength="96">${esc(data[language].bio)}</textarea>` : `<input data-field="${k}" autocomplete="off" value="${esc(data[language][k])}" maxlength="${k === 'name' ? 22 : 36}">`}</label>`).join('')}</div>
 <div class="tone-label">${t('配色', 'Colors')}${colors()}</div>
 <p>${t('虚构资料，刷新后还原。', 'Sample only. Reload to reset.')}</p></div>`;
}
const start = () => action('create', t('免费创建我的简历', 'Create my résumé'), 'primary', 'arrow');
const demoLink = (title, cls = 'line-btn', lang = language) => `<a class="${cls} demo" href="${link('demo', lang)}">${title}${icon('up')}</a>`;
function nav() {
    return `<a href="${same('product')}">${t('产品功能', 'Features')}</a><a href="${link('templates')}">${t('网站模板', 'Templates')}</a><a href="${same('jobs')}">${t('求职服务', 'Job seekers')}</a><a href="${same('hiring')}">${t('企业招聘', 'Employers')}</a>`;
}
function header() {
    return `<header id="top"><div class="wrap bar">${mark()}<nav>${nav()}</nav><div class="actions">${locale()}${action('login', t('登录', 'Log in'), 'login')}
 ${isHome ? action('create', t('免费开始', 'Start free'), 'primary') : `<a class="primary" href="${link('home')}#try">${t('试用示例', 'Try editor')}</a>`}
 <button class="menu" data-action="menu" aria-expanded="false" aria-controls="mobile" aria-label="${t('菜单', 'Menu')}">${icon('menu')}</button></div></div>
 <nav hidden id="mobile">${nav()}${action('login', t('登录', 'Log in'))}</nav></header>`;
}
function hero() {
    return `<section class="hero">${panorama}<div class="wrap split"><div class="pitch">
 <h1>${t('让你的简历，<br>成为你的<em>个人网站</em>。', 'Your résumé.<br>Your own <em>website.</em>')}</h1>
 <p>${t('用中英文写下经历，把项目做成作品集。<br>准备好求职时，再选择与谁分享。', 'Build a bilingual résumé and show your projects. Choose when to share them with employers.')}</p>
 <div class="pair">${start()}${demoLink(t('查看完整示例', 'View full example'))}</div>
 <a class="employer" href="#hiring">${icon('brief')} ${t('正在招聘？', 'Hiring?')} <b>${t('了解企业工作台', 'Explore hiring tools')}</b>${icon('arrow')}</a>
 </div>${viewer()}</div></section>`;
}
function product() {
    return `<section class="wrap feature" id="product"><div><h2>${t('一份资料，<br>两种方式介绍自己。', 'One profile.<br>Two ways to share it.')}</h2>
 <p>${t('简历让人快速了解你的经历，网站给作品更多空间。中英文可以分别编辑，AI 润色以账户权限为准。', 'A résumé puts your experience in focus. A website gives your work room to breathe. Write each language separately. AI editing depends on account access.')}</p>
 <button class="text" data-action="edit">${t('试着改个项目名', 'Try renaming a project')}${icon('arrow')}</button></div>
 <div class="proof"><div class="proof-head"><span>${t('同一个项目', 'The same project')}</span><button data-action="pairLang">${icon('globe')}${t('看英文示例', 'See Chinese')}</button></div><div id="paired"></div></div>
 </section>`;
}
function paired() {
    const zh = exampleLang === 'zh', name = esc(value('project', exampleLang));
    return `<div class="row-sample" lang="${exampleLang}"><button data-example="cv">${icon('resume')} ${zh ? '简历' : 'Résumé'} ${icon('up')}</button>
 <div class="excerpt"><time>2025</time><b>${name}</b><p>${zh ? '设计离线路线图，帮助新手判断坡度、补给点和所需时间。' : 'Designed offline maps showing trail grades, water stops and walking time.'}</p></div></div>
 <div class="row-sample" lang="${exampleLang}"><button data-example="site">${icon('site')} ${zh ? '网站' : 'Website'} ${icon('up')}</button><div class="work-example">${hills}<b>${name}</b></div></div>`;
}
function snapshot(lang = language, device = 'desktop') {
    return `<a class="shot ${device}" href="${link('demo', lang)}" aria-label="${t('预览经典模板', 'Preview Classic')}"><div class="chrome"><div class="dots"><i></i><i></i><i></i></div><span>Classic</span>${icon('up')}</div><img loading="lazy" src="${path}assets/classic-${lang}-${device}.png" width="${device === 'desktop' ? 1120 : 390}" height="${device === 'desktop' ? 780 : 844}" alt="${t('示例用户的经典个人网站', 'Demo User’s Classic website')}"></a>`;
}
const classicButton = () => action('use', selected ? t('已选择 Classic', 'Classic selected') : t('使用此模板', 'Use this template'), 'plain', 'arrow');
function classicBlock() {
    return `<section class="classic"><div class="wrap">${snapshot()}<div>
 <a class="crumb" href="${link('templates')}">${t('网站模板', 'Website templates')}${icon('arrow')}</a>
 <h2><a href="${link('templates/classic')}">${t('Classic · 经典系列', 'Classic')}</a></h2>
 <p>${t('从 EXAMPLE_CV 第一款模板开始。清晰的双语时间线，让学习、工作和项目经历一目了然。', 'Meet the original EXAMPLE_CV template. A simple bilingual timeline connects education, work and projects.')}</p>
 <div class="pair">${demoLink(t('预览完整网站', 'Preview full site'), 'primary')}${classicButton()}</div>
 </div></div></section>`;
}
function services() {
    return `<section class="people wrap">
 <article id="jobs">${icon('brief')}<h2>${t('准备好了，再分享求职资料', 'Share when you’re ready')}</h2><p>${t('发布网站不会自动加入人才库。你可以单独设置求职意向，决定是否授权企业检索和联系。', 'Publishing a website doesn’t put you in the talent pool. Set your job preferences and choose whether employers can find or contact you.')}</p>${action('job', t('了解授权方式', 'How sharing works'), 'text', 'arrow')}</article>
 <article id="hiring">${icon('team')}<h2>${t('从作品中发现合适的人选', 'See the work behind a résumé')}</h2><p>${t('企业认证后，按权限管理团队和岗位，检索已授权的资料。联系意向由招聘人员逐一确认。', 'Verified employers can manage teams and roles, search shared profiles and review each introduction before reaching out.')}</p>${action('hire', t('了解企业工作台', 'Explore the hiring workspace'), 'text', 'arrow')}</article></section>`;
}
function footer() {
    return `<footer><div class="wrap">${mark(true)}<nav>${nav()}<a href="${link('demo')}">Classic</a><a href="${same('faq')}">${t('常见问题', 'FAQ')}</a></nav><a href="${link("home")}">${t('返回首页', 'Home')}${icon('up')}</a></div></footer>`;
}
function home() {
    return (hero() +
        product() +
        classicBlock() +
        services() +
        `<section class="wrap qa" id="faq"><h2>${t('常见问题', 'Common questions')}</h2><div>${faq()}</div></section>
 <section class="closing"><div class="wrap"><div><h2>${t('从你的第一段经历开始。', 'Start with your story.')}</h2><p>${t('现在可以试写示例，正式制作时再注册。', 'Explore the sample now. Sign up when you’re ready to build.')}</p></div>
 <div class="pair">${start()}${action('register', t('注册', 'Sign up'), 'plain', 'up')}</div></div></section>`);
}
let examplePhone = false;
function templates() {
    const detail = section === 'classic';
    const file = '/resume_' + exampleLang + '.pdf';
    const support = detail
        ? `<div class="files"><div><h3>${t('随网站提供的简历', 'Résumés included with the site')}</h3>
 <p>${t('原版 PDF 保留了匿名示例文字。下载语言跟随上方预览。', 'Original PDFs use placeholder names. Downloads follow the preview language.')}</p></div><div class="pair"><a class="text pdf" target="_blank" rel="noopener" href="${file}">${t('预览', 'View')} PDF · ${exampleLang === 'en' ? 'EN' : '中文'}${icon('up')}</a><a class="line-btn pdf" download href="${file}">${icon('download')}${t('下载简历', 'Download PDF')}</a></div></div>`
        : '';
    return `<div class="wrap library"><nav class="crumbs"><a href="${link('home')}">${t('首页', 'Home')}</a> / ${detail ? `<a href="${link('templates')}">${t('网站模板', 'Templates')}</a> / Classic` : t('网站模板', 'Templates')}</nav>
 <div class="library-intro"><h1>${detail ? t('Classic · 经典系列', 'Classic') : t('个人网站模板', 'Website templates')}</h1><p>${detail ? t('为想要清晰呈现学习和工作经历的人设计。', 'A clear, chronological home for your education and experience.') : t('先看完整作品，再决定是否适合你。', 'Explore the full website before choosing a template.')}</p></div>
 <div class="display"><div class="display-art">
 <div class="sample-controls"><span>${t('同一模板 · 不同视图', 'One template · different views')}</span><button data-action="changeExample">${icon('globe')}${exampleLang === 'en' ? 'EN' : '中文'}</button>
 ${['desktop', 'phone'].map((device, i) => `<button data-screen="${device}" aria-label="${[t('电脑', 'Desktop'), t('手机', 'Phone')][i]}" aria-pressed="${examplePhone === !!i}">${icon(device)}</button>`).join('')}</div>
 <div id="sample-frame">${snapshot(exampleLang, examplePhone ? 'phone' : 'desktop')}</div></div>
 <div class="description"><h2>${detail ? t('清晰的时间线，<br>完整的个人经历。', 'A timeline with room for detail.') : t('Classic · 经典系列', 'Classic')}</h2>
 <p>${t('原版个人网站以示例用户 Demo User 展示。保留双语内容、分区导航和原有 PDF 简历。', 'The original personal site features Demo User, with bilingual pages, section navigation and the original PDF résumés.')}</p>
 <ul>${[t('教育背景与工作经历', 'Education and experience'), t('项目、技能与奖项', 'Projects, skills and awards'), t('联系方式与简历下载', 'Contact details and PDF downloads')].map((s) => `<li>${icon('tick')}${s}</li>`).join('')}</ul>
 <div class="pair">${demoLink(t('预览完整网站', 'Preview full site'), 'primary', exampleLang)}${classicButton()}</div>
 ${detail ? `<a class="text" href="${link('home')}">${t('返回官网', 'Back to home')}</a> <a class="text" href="${link('templates')}">${icon('back')}${t('返回模板目录', 'Back to templates')}</a>` : `<a class="text" href="${link('templates/classic')}">${t('查看模板详情', 'Template details')}${icon('arrow')}</a>`}</div></div>
 ${support}<p class="note">${t('当前目录仅有 Classic。林知夏是首页互动演示中的虚构人物，演示样式不在模板目录内。', 'Classic is the only template in this collection. Zixia Lin is a fictional character in the homepage demo, which is not a separate template.')}</p></div>`;
}
function render() {
    document.documentElement.lang = t('zh-CN', 'en');
    document.title = 'EXAMPLE_CV | ' + (isHome ? t('简历与职业发展', 'Career & Portfolio') :
        section === 'classic' ? t('Classic 经典模板', 'Classic template') : t('网站模板', 'Website templates'));
    const description = t('在 EXAMPLE_CV 制作双语简历和个人网站。', 'Build a bilingual résumé and personal portfolio with EXAMPLE_CV.');
    document.querySelectorAll('meta[property="og:title"],meta[name="twitter:title"]').forEach(node => node.content = document.title);
    document.querySelectorAll('meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]').forEach(node => node.content = description);
    app.innerHTML = header() + '<main>' + (isHome ? home() : templates()) + '</main>' + footer();
    if (isHome)
        document.querySelector('#paired').innerHTML = paired();
    sync();
}
const fields = ['name', 'role', 'bio', 'project'];
function sync() {
    document.body.dataset.palette = String(tone);
    document.body.classList.toggle('phone', narrow);
    for (const el of document.querySelectorAll('[data-tone]'))
        el.setAttribute('aria-pressed', String(Number(el.dataset.tone) === tone));
    for (const el of document.querySelectorAll('[data-view]'))
        el.setAttribute('aria-pressed', String(el.dataset.view === view));
    for (const el of document.querySelectorAll('[data-device]'))
        el.setAttribute('aria-pressed', String((el.dataset.device === 'phone') === narrow));
    for (const k of fields) {
        document.querySelectorAll('[data-bind=' + k + ']').forEach((el) => {
            if (el.textContent !== value(k))
                el.textContent = value(k);
        });
        document.querySelectorAll('[data-field=' + k + ']').forEach((el) => {
            if (el.value !== data[language][k])
                el.value = data[language][k];
        });
    }
}
function updateView() {
    document.querySelectorAll('.sheet,.full').forEach((el) => {
        el.innerHTML = surface(el.classList.contains('full'));
        el.scrollTop = 0;
    });
    sync();
}
function show(kind) {
    if (!modal.open)
        previous = document.activeElement;
    overlay = kind;
    const info = {
        login: [
            t('登录 EXAMPLE_CV', 'Log in to EXAMPLE_CV'),
            t('离线预览没有连接账户服务。你可以返回首页试用示例，不需要输入密码。', 'This preview isn’t connected to accounts. Try the sample without providing a password.'),
        ],
        register: [
            t('注册与开始制作', 'Getting started'),
            t('在正式服务中，使用邮箱注册并完成验证，再进入个人工作台。这里可以直接编辑虚构示例。', 'In the live service, register and verify your email to enter your workspace. This offline demo lets you try a fictional profile.'),
        ],
        hire: [
            t('企业工作台', 'Hiring workspace'),
            t('登录后创建或加入企业，按提示提交认证。团队成员可以使用的功能取决于企业状态与各自角色。', 'Create or join a company, then submit its details for verification. Available tools depend on your team role and company status.'),
        ],
        job: [
            t('求职意向由你控制', 'Your job preferences'),
            t('求职服务开放后，先保存私人草稿，预览企业能看到的资料，再决定是否加入人才库。联系偏好单独管理。', 'If job services are enabled, preview what employers will see before opting in. You can manage contact preferences separately.'),
        ],
        use: [
            t('已选择 Classic', 'Classic selected'),
            t('新简历默认使用 Classic。已有资料和外观将保留，不会复制示例或自动发布。', 'New résumés use Classic. Your existing content and appearance stay intact. No sample data is copied or published.'),
        ],
    };
    const title = kind === 'edit'
        ? t('编辑示例', 'Edit sample')
        : kind === 'expand'
            ? t('作品预览 · 虚构资料', 'Fictional sample')
            : info[kind][0];
    const back = kind === 'expand' && previous?.closest('.pitch, .feature, .viewer, .actions, .closing')
        ? action('edit', t('继续编辑', 'Edit'), 'text')
        : '';
    modal.className = kind;
    modal.innerHTML =
        `<div class="modal-head"><b id="modal-title">${title}</b>${back}${action('close', t('完成', 'Done'), 'finish', 'close')}</div>` +
            (kind === 'edit'
                ? `<div class="studio"><div>${form()}<div class="pair">${start()}</div></div>${viewer(true)}</div>`
                : kind === 'expand'
                    ? `<div class="switcher">${toggles()}${colors()}${locale()}</div><div class="full">${surface(true)}</div>`
                    : `<div class="info"><p>${info[kind][1]}</p><div class="pair">${kind === 'use' ? start() + demoLink(t('预览完整网站', 'View Classic'), 'plain', exampleLang) + action('unuse', t('取消选择', 'Undo selection')) : kind === 'hire' ? action('login', t('登录', 'Log in'), 'primary') : isHome ? action('edit', t('试写示例', 'Try the editor'), 'primary', 'arrow') : `<a href="${link('home')}#try" class="primary">${t('试写示例', 'Try the editor')}</a>`}</div></div>`);
    if (!modal.open)
        modal.showModal();
    modal.scrollTop = 0;
    sync();
    modal.querySelector('.finish')?.focus({ preventScroll: true });
}
function menu(open) {
    const b = document.querySelector('.menu');
    b.setAttribute('aria-expanded', String(open));
    b.innerHTML = icon(open ? 'close' : 'menu');
    document.getElementById('mobile').hidden = !open;
}
function switchLang(next) {
    language = next;
    exampleLang = language;
    const scroll = scrollY;
    if (location.protocol === 'file:')
        history.replaceState(null, '', '#' + language);
    else
        history.replaceState(null, '', '?lang=' + language);
    try { sessionStorage.setItem('preferredLanguageSession', language); } catch { /* optional */ }
    render();
    if (modal.open)
        show(overlay);
    window.scrollTo({ top: scroll, behavior: 'instant' });
    document
        .querySelector(modal.open ? 'dialog .locale' : '.bar .locale')
        ?.focus({ preventScroll: true });
}
document.addEventListener('input', (e) => {
    const el = e.target;
    const field = el.dataset.field;
    if (fields.includes(field)) {
        data[language][field] = el.value;
        sync();
    }
});
document.addEventListener('click', (e) => {
    const el = e.target, btn = el.closest('button');
    if (el === modal) {
        const b = modal.getBoundingClientRect();
        if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
            modal.close();
        return;
    }
    if (!btn) {
        if (el.closest('a'))
            menu(false);
        return;
    }
    const { action: id, view: v, device, tone: color, focus, example, screen } = btn.dataset;
    if (id === 'create' || id === 'login' || id === 'register') {
        const path = id === 'create' ? 'dashboard?create=classic&' :
            id === 'login' && overlay === 'hire' ? 'login/enterprise?' : id + '?';
        const hr = id === 'login' && overlay === 'hire' && document.body.dataset.hr === 'hr';
        const origin = hr ? 'https://hr.example-cv.com/' : 'https://admin.example-cv.com/';
        location.assign(origin + path + 'lang=' + language);
        return;
    }
    if (id === 'menu') {
        menu(btn.getAttribute('aria-expanded') !== 'true');
        return;
    }
    if (btn.closest('#mobile'))
        document.querySelector('.menu').focus();
    menu(false);
    if (id === 'language')
        switchLang(language === 'zh' ? 'en' : 'zh');
    else if (id === 'close')
        modal.close();
    else if (id === 'reset') {
        data = structuredClone(initial);
        tone = 0;
        view = 'site';
        narrow = false;
        updateView();
    }
    else if (id === 'pairLang') {
        exampleLang = exampleLang === 'zh' ? 'en' : 'zh';
        document.querySelector('#paired').innerHTML = paired();
        btn.innerHTML =
            icon('globe') +
                (exampleLang === 'zh' ? t('看英文示例', 'See English') : t('看中文示例', 'See Chinese'));
    }
    else if (id === 'changeExample' || screen) {
        if (id === 'changeExample')
            exampleLang = exampleLang === 'zh' ? 'en' : 'zh';
        else
            examplePhone = screen === 'phone';
        const selector = screen ? '[data-screen=' + screen + ']' : '[data-action=changeExample]';
        render();
        document.querySelector(selector)?.focus({ preventScroll: true });
    }
    else if (id === 'use' || id === 'unuse') {
        selected = id === 'use';
        document.querySelector('[data-action=use]').outerHTML = classicButton();
        if (selected)
            show('use');
        else
            modal.close();
        previous = document.querySelector('[data-action=use]');
    }
    else if (v) {
        view = v;
        updateView();
    }
    else if (color !== undefined) {
        tone = Number(color);
        sync();
    }
    else if (device) {
        narrow = device === 'phone';
        sync();
    }
    else if (focus) {
        view = 'site';
        if (overlay !== 'expand')
            show('expand');
        modal
            .querySelector('[data-target=' + focus + ']')
            ?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    else if (example) {
        view = example;
        if (exampleLang !== language)
            switchLang(exampleLang);
        updateView();
        show('expand');
    }
    else if (id)
        show(id);
});
modal.addEventListener('close', () => {
    modal.replaceChildren();
    overlay = '';
    if (isHome) {
        updateView();
        document.querySelector('#paired').innerHTML = paired();
    }
    if (previous?.isConnected)
        previous.focus({ preventScroll: true });
    else
        document.querySelector('.bar .locale')?.focus({ preventScroll: true });
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.open && !document.getElementById('mobile').hidden) {
        menu(false);
        document.querySelector('.menu').focus();
    }
});
render();
if (isHome && location.hash === '#try')
    show('edit');

// Listen only for state changes. Landscape movement stops on hidden tabs.
function pauseArtwork(){
 document.documentElement.toggleAttribute('data-paused',document.hidden);
}
document.documentElement.toggleAttribute('data-motion-off',new URLSearchParams(location.search).get('motion')==='off');pauseArtwork();
document.addEventListener('visibilitychange',pauseArtwork);
window.addEventListener('message',event=>{
 if(event.source!==window.parent||!['motion-on','motion-off'].includes(event.data))return;
 document.documentElement.toggleAttribute('data-motion-off',event.data==='motion-off');
});
