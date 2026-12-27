// Arma la vista de «Cobros y conciliacion» a partir de la lectura cruda de `cobros_leer` (117). Puro: el API la devuelve tal cual y la web solo
// la pinta. Una comparacion sin dato del otro lado viaja como null (nunca como 0): «sin cierre», «sin SoftRestaurant», «sin liquidaciones».
import { esFuentePlataforma } from "../pedido-historico.ts";
import type { LecturaCobrosSql, Plataforma } from "./tipos.ts";

export const METODOS_COBRO = ["efectivo", "tarjeta", "transferencia", "sin_dato"] as const;
export type MetodoCobro = (typeof METODOS_COBRO)[number];
export type PorMetodo = Readonly<Record<MetodoCobro, number>>;

export interface DiaCobros {
  readonly dia: string;
  readonly propertyId: string;
  readonly pedidos: number;
  readonly porMetodo: PorMetodo;
  readonly cobradoCentavos: number;
  readonly propinaCentavos: number;
  /** Ventas del cierre del dia guardado; null si ese dia no se genero cierre. */
  readonly cierreCentavos: number | null;
  /** cobrado - cierre (positivo = hoy se ve mas de lo que dijo el cierre). */
  readonly diferenciaCierreCentavos: number | null;
  /** SoftRestaurant vigente sin la forma «plataforma»; null sin archivo de ese dia. */
  readonly softrestaurantCentavos: number | null;
  /** cobrado - SoftRestaurant, mismo sentido que el cierre y que el cuadre de Estadisticas (negativo = el POS registra mas: incluye comedor y mostrador). */
  readonly diferenciaSrCentavos: number | null;
  readonly plataformasBrutoCentavos: number | null;
}

export interface TotalPlataforma {
  readonly plataforma: Plataforma;
  readonly filas: number;
  readonly brutoCentavos: number;
  readonly comisionCentavos: number;
  readonly ajustesCentavos: number;
  readonly netoCentavos: number;
}

export interface ResumenCobros {
  readonly desde: string;
  readonly hasta: string;
  readonly totales: { readonly pedidos: number; readonly cobradoCentavos: number; readonly propinaCentavos: number; readonly porMetodo: PorMetodo };
  readonly dias: readonly DiaCobros[];
  readonly plataformas: readonly TotalPlataforma[];
  /** % de ventas por canal: directo = pedidos de Atiende (sin los de plataforma); apps = liquidaciones importadas (o, sin ellas, SoftRestaurant «plataforma»). */
  readonly canales: {
    readonly directoCentavos: number;
    readonly appsCentavos: number | null;
    readonly appsFuente: "liquidaciones" | "softrestaurant" | null;
    readonly pctApps: number | null;
  };
  readonly lotesImportados: number;
}

const ceros = (): Record<MetodoCobro, number> => ({ efectivo: 0, tarjeta: 0, transferencia: 0, sin_dato: 0 });

function metodo(m: string): MetodoCobro {
  return (METODOS_COBRO as readonly string[]).includes(m) ? (m as MetodoCobro) : "sin_dato";
}

export function armarResumenCobros(l: LecturaCobrosSql, desde: string, hasta: string): ResumenCobros {
  const llave = (dia: string, propertyId: string) => `${dia}|${propertyId}`;
  const dias = new Map<string, { dia: string; propertyId: string; pedidos: number; porMetodo: Record<MetodoCobro, number>; cobrado: number; propina: number }>();
  const asegurar = (dia: string, propertyId: string) => {
    const k = llave(dia, propertyId);
    let d = dias.get(k);
    if (!d) {
      d = { dia, propertyId, pedidos: 0, porMetodo: ceros(), cobrado: 0, propina: 0 };
      dias.set(k, d);
    }
    return d;
  };
  const totalMetodo = ceros();
  let pedidos = 0;
  let cobrado = 0;
  let propina = 0;
  for (const m of l.metodos) {
    // La venta de Rappi, Uber Eats y DiDi entra por sus liquidaciones: contarla tambien como cobro directo la sumaria dos veces.
    if (esFuentePlataforma(m.source)) continue;
    const d = asegurar(m.dia, m.propertyId);
    const met = metodo(m.metodo);
    d.pedidos += Number(m.pedidos);
    d.porMetodo[met] += Number(m.cobradoCentavos);
    d.cobrado += Number(m.cobradoCentavos);
    d.propina += Number(m.propinaCentavos);
    totalMetodo[met] += Number(m.cobradoCentavos);
    pedidos += Number(m.pedidos);
    cobrado += Number(m.cobradoCentavos);
    propina += Number(m.propinaCentavos);
  }
  const cierre = new Map<string, number>();
  for (const c of l.cierres) {
    if (c.ventasCentavos === null) continue;
    cierre.set(llave(c.dia, c.propertyId), Number(c.ventasCentavos));
    asegurar(c.dia, c.propertyId);
  }
  const sr = new Map<string, number>();
  let srPlataforma = 0;
  let haySrPlataforma = false;
  for (const s of l.softrestaurant) {
    if (s.formaPago === "plataforma") {
      srPlataforma += Number(s.netaCentavos);
      haySrPlataforma = true;
      continue;
    }
    const k = llave(s.dia, s.propertyId);
    sr.set(k, (sr.get(k) ?? 0) + Number(s.netaCentavos));
    asegurar(s.dia, s.propertyId);
  }
  const plat = new Map<string, number>();
  const porPlataforma = new Map<Plataforma, TotalPlataforma>();
  for (const p of l.plataformas) {
    const k = llave(p.dia, p.propertyId);
    plat.set(k, (plat.get(k) ?? 0) + Number(p.brutoCentavos));
    asegurar(p.dia, p.propertyId);
    const t = porPlataforma.get(p.plataforma) ?? { plataforma: p.plataforma, filas: 0, brutoCentavos: 0, comisionCentavos: 0, ajustesCentavos: 0, netoCentavos: 0 };
    porPlataforma.set(p.plataforma, {
      plataforma: p.plataforma,
      filas: t.filas + Number(p.filas),
      brutoCentavos: t.brutoCentavos + Number(p.brutoCentavos),
      comisionCentavos: t.comisionCentavos + Number(p.comisionCentavos),
      ajustesCentavos: t.ajustesCentavos + Number(p.ajustesCentavos),
      netoCentavos: t.netoCentavos + Number(p.netoCentavos),
    });
  }
  const filas: DiaCobros[] = [...dias.values()]
    .sort((a, b) => (a.dia === b.dia ? a.propertyId.localeCompare(b.propertyId) : b.dia.localeCompare(a.dia)))
    .map((d) => {
      const k = llave(d.dia, d.propertyId);
      const c = cierre.get(k) ?? null;
      const s = sr.get(k) ?? null;
      return {
        dia: d.dia,
        propertyId: d.propertyId,
        pedidos: d.pedidos,
        porMetodo: d.porMetodo,
        cobradoCentavos: d.cobrado,
        propinaCentavos: d.propina,
        cierreCentavos: c,
        diferenciaCierreCentavos: c === null ? null : d.cobrado - c,
        softrestaurantCentavos: s,
        diferenciaSrCentavos: s === null ? null : d.cobrado - s,
        plataformasBrutoCentavos: plat.get(k) ?? null,
      };
    });
  const plataformas = [...porPlataforma.values()].sort((a, b) => a.plataforma.localeCompare(b.plataforma));
  const liq = plataformas.reduce((s, p) => s + p.brutoCentavos, 0);
  const appsFuente = plataformas.length > 0 ? "liquidaciones" : haySrPlataforma ? "softrestaurant" : null;
  const appsCentavos = appsFuente === "liquidaciones" ? liq : appsFuente === "softrestaurant" ? srPlataforma : null;
  const base = appsCentavos === null ? 0 : cobrado + appsCentavos;
  return {
    desde,
    hasta,
    totales: { pedidos, cobradoCentavos: cobrado, propinaCentavos: propina, porMetodo: totalMetodo },
    dias: filas,
    plataformas,
    canales: {
      directoCentavos: cobrado,
      appsCentavos,
      appsFuente,
      pctApps: appsCentavos === null || base <= 0 ? null : Math.round((appsCentavos / base) * 1000) / 10,
    },
    lotesImportados: Number(l.lotesImportados),
  };
}
