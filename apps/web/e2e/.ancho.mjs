import { chromium } from "@playwright/test";
const b = await chromium.launch(); 
const c = await b.newContext({ viewport: { width: 390, height: 844 }, locale: "es-MX", hasTouch: true, isMobile: true }); const p = await c.newPage();
const [,, rol, ...rutas] = process.argv;
await p.goto(`http://127.0.0.1:4191/restaurantes/auth/google/callback?code=cap${Date.now()}~${rol==="superadmin"?"plataforma-superadmin":"restaurantes-"+rol}`);
await p.waitForURL((u) => !u.pathname.includes("/auth/google/callback")); await p.waitForTimeout(1200);
for (const r of rutas) { await p.goto("http://127.0.0.1:4191" + r); await p.waitForTimeout(2200);
 console.log(r, await p.evaluate(() => { const out=[]; for (const e of document.body.querySelectorAll("*")) { const w=e.getBoundingClientRect(); if (w.right<=391||!w.width) continue;
  let q=e, tapa=false; const pos=getComputedStyle(e).position; let abs=pos==="absolute"; q=e.parentElement; while(q&&q!==document.body){ const s=getComputedStyle(q); if(!(abs&&s.position==="static")){ abs=s.position==="absolute"; if(/auto|scroll|hidden|clip/.test(s.overflowX)){tapa=true;break;} } q=q.parentElement;}
  if(!tapa) out.push(e.tagName+"."+String(e.className).slice(0,80)+" R"+Math.round(w.right)+" "+pos+" «"+e.textContent.slice(0,20)+"» < "+String(e.parentElement.className).slice(0,60)); } return innerWidth+" "+visualViewport.scale+"\n"+out.slice(0,14).join("\n"); }));
}
await b.close();
