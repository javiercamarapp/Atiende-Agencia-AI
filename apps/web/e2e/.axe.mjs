import { chromium } from "@playwright/test"; import A from "@axe-core/playwright"; const Axe=A.default??A;
const [,, ancho, ...rutas] = process.argv; const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: +ancho, height: 850 }, locale: "es-MX", isMobile: +ancho<600, hasTouch:+ancho<600 }); const p = await c.newPage();
await p.goto(`http://127.0.0.1:4191/restaurantes/auth/google/callback?code=cap${Date.now()}~restaurantes-owner`); await p.waitForURL((u) => !u.pathname.includes("/auth/google/callback")); await p.waitForTimeout(1200);
for (const r of rutas) { await p.goto("http://127.0.0.1:4191/restaurantes/taqueria-el-faro/" + r); await p.waitForTimeout(3000);
 const x = await new Axe({ page: p }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]).exclude(".leaflet-container").analyze();
 for (const v of x.violations) for (const n of v.nodes) console.log(r, v.id, n.html.slice(0,170), "|", (n.any[0]??n.all[0]??n.none[0])?.message?.slice(0,230)); }
await b.close();
