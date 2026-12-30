export const paperStyles = `*{box-sizing:border-box}
body,h2,h3,p{margin:0}
:root{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",Arial,sans-serif;background:#e7ede9;--green:#1d5545}
.paper{display:flex;flex-direction:column;width:210mm;height:297mm;overflow:hidden;margin:auto auto 24px;padding:15.5mm 17.5mm 11mm;background:white;box-shadow:0 4px 16px #142c2412;color:#202b29;font-size:10.6pt;line-height:1.56}
.sheet-frame:last-child .paper{margin-bottom:0}
.content{flex:1;min-height:0;overflow:hidden}
.paper h2{font-size:26pt;letter-spacing:.4px;line-height:1.18;color:#153f35;font-weight:650;overflow-wrap:anywhere}
.contacts{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 20px;font-size:10pt;color:#415851;margin:10px 0 0}
.paper a{color:inherit;text-decoration:underline;text-decoration-color:#a4bfaf;text-underline-offset:3px;overflow-wrap:anywhere}
.mast{border-bottom:2px solid var(--green);padding-bottom:16px}
.mast.with-avatar{display:flow-root;min-height:28mm}
.print-avatar{float:right;width:24mm;height:26mm;object-fit:contain;margin-left:5mm}
.print-project{display:block;object-fit:contain;object-position:left center;width:100%;height:36mm;margin:2mm 0}
.mast.cont{font-size:12pt;font-weight:600;letter-spacing:.4px;color:var(--green);border-bottom-width:1px;padding-bottom:9px}
.unit{padding-top:12px;overflow-wrap:anywhere}
.unit h3{font-size:12.5pt;color:var(--green);font-weight:650;letter-spacing:.55px;border-top:1px solid #d3dfd9;padding-top:13px;margin-top:6px;margin-bottom:6px}
.unit:first-child h3{border:0;padding-top:3px;margin-top:0}
.unit>a{display:block;max-width:100%}
.unit p{white-space:pre-wrap;margin:4px 0 0;overflow-wrap:anywhere;word-break:normal}
.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:14px;align-items:baseline}
.row strong{font-weight:630;color:#172924;font-size:11pt}
.row time{font-size:9.8pt;color:#4a615a;white-space:nowrap;font-variant-numeric:tabular-nums}
.meta{color:#50615b;margin-top:2px;font-size:10pt}
.foot{flex:none;display:flex;justify-content:space-between;border-top:1px solid #d4deda;line-height:1.35;padding-top:9px;margin-top:12px;font-size:9pt;letter-spacing:.35px;color:#52655d}

.mast{flex:none;overflow-wrap:anywhere}
.contacts a{min-width:0}
.row time{white-space:normal;overflow-wrap:anywhere;text-align:right}
.row{grid-template-columns:minmax(0,1fr) fit-content(34%)}
html[lang=zh-CN] .paper{font-family:Arial,"STHeiti","Microsoft YaHei","PingFang SC",sans-serif}
@page{size:auto;margin:0}
@media screen{main{padding:20px 0}}
@media print{
 :root,body{width:100%;background:white;margin:0;padding:0;print-color-adjust:exact;-webkit-print-color-adjust:exact}
 .sheet-frame{position:relative;break-inside:avoid;page-break-inside:avoid}
 .sheet-frame+.sheet-frame{break-before:page;page-break-before:always}
 .paper{height:296.8mm;box-shadow:none;margin:0}
}
/* The screen paginator measures an A4 canvas. Scale the whole sheet on
   shorter paper so that the measured line breaks and footer stay together. */
@media print and (max-height: 286mm){
 main[data-measuring] .paper{zoom:1}
 .paper{zoom:0.92;margin-inline:auto}
}
/* Safari can paginate a full-height flex item before applying zoom.
   Use a short physical frame and keep the measured canvas out of flow. */
@supports (-webkit-hyphens:none){
 @media print{
  .sheet-frame{height:258mm;overflow:hidden}
  .paper{position:absolute;inset:0 auto auto 50%;margin-left:-105mm;zoom:1;transform-origin:top center;transform:scale(.86)}
 }
}
`;
