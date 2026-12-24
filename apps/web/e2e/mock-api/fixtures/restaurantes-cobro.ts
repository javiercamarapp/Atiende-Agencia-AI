// Transferencias, «Listo» a domicilio, perfil del personal, aviso «va en camino», «WhatsApp en silencio» y retomar conversaciones. Misma forma y mismas
// reglas que admin-orders / pago-transferencia / admin-staff / aviso-en-camino-config / admin-alertas-duenio / conversaciones-retomar.
import { fallo } from "../respuestas.ts";
import type { Ruta } from "../tipos.ts";
import { MIEMBROS_SEMILLA, ORDENES_SEMILLA } from "./restaurantes.ts";

const B = "/v1/restaurantes/:id/admin";
const GESTION = ["owner", "admin", "staff"] as const;

interface CobroMock {
  status: string;
  canal?: string | null;
  paymentMethod: string | null;
  pagoTransferenciaEstado?: string | null;
  listoAt?: string | null;
}
type Peticion = Parameters<Ruta["manejador"]>[0];
const pedido = (p: Peticion): CobroMock | undefined => (p.estado.obtener("rest.ordenes", () => structuredClone(ORDENES_SEMILLA)) as unknown as (CobroMock & { id: string })[]).find((o) => o.id === p.params["orderId"]);

/** «Listo» sobre un pedido del tablero de Pedidos (la cola del encargado tiene los suyos). `null` = no es de este tablero. */
export function listoEnTablero(p: Peticion): { yaAplicado: boolean; listoAt: string } | null {
  const o = pedido(p);
  if (!o || o.status !== "preparando" || o.canal !== "domicilio") return null;
  const yaAplicado = Boolean(o.listoAt);
  o.listoAt ??= new Date().toISOString();
  return { yaAplicado, listoAt: o.listoAt };
}

const decidir =
  (estado: "verificado" | "no_llego"): Ruta["manejador"] =>
  (p) => {
    const o = pedido(p);
    if (!o) return fallo(404, "Pedido no encontrado.");
    if (o.paymentMethod !== "transferencia" || !o.pagoTransferenciaEstado) return fallo(409, "Este pedido no se pagó por transferencia.");
    const anterior = o.pagoTransferenciaEstado;
    o.pagoTransferenciaEstado = estado;
    return { estado, anterior };
  };

export const rutasRestaurantesCobro: readonly Ruta[] = [
  { metodo: "POST", patron: `${B}/orders/:orderId/pago-transferencia/verificar`, roles: GESTION, manejador: decidir("verificado") },
  { metodo: "POST", patron: `${B}/orders/:orderId/pago-transferencia/no-llego`, roles: GESTION, manejador: decidir("no_llego") },
  {
    metodo: "GET",
    patron: `${B}/staff/miembros`,
    roles: ["owner", "admin"],
    manejador: (p) => {
      const perfiles = p.estado.obtener<Record<string, string>>("rest.perfiles", () => ({}));
      const miembros = p.estado.obtener("rest.miembros", () => structuredClone(MIEMBROS_SEMILLA));
      return { perfilesDisponibles: true, miembros: miembros.map((m) => (m.verticalRole === "staff" ? { ...m, perfilOperativo: perfiles[m.id] ?? "encargado" } : m)) };
    },
  },
  {
    metodo: "PUT",
    patron: `${B}/staff/miembros/:userId/perfil-operativo`,
    roles: ["owner", "admin"],
    manejador: (p) => {
      const perfil = ((p.cuerpo ?? {}) as { perfil?: string }).perfil;
      if (perfil !== "encargado" && perfil !== "cajero") return fallo(400, 'perfil: se esperaba "encargado", "cajero" o null.');
      p.estado.obtener<Record<string, string>>("rest.perfiles", () => ({}))[p.params["userId"] ?? ""] = perfil;
      return { ok: true, perfil };
    },
  },
  { metodo: "GET", patron: `${B}/whatsapp/aviso-en-camino`, roles: GESTION, manejador: (p) => ({ disponible: true, activo: p.estado.obtener("rest.aviso-en-camino", () => ({ activo: true })).activo }) },
  {
    metodo: "PUT",
    patron: `${B}/whatsapp/aviso-en-camino`,
    roles: ["owner", "admin"],
    manejador: (p) => {
      const activo = ((p.cuerpo ?? {}) as { activo?: unknown }).activo;
      if (typeof activo !== "boolean") return fallo(400, "activo debe ser true o false.");
      p.estado.obtener("rest.aviso-en-camino", () => ({ activo: true })).activo = activo;
      return { disponible: true, activo };
    },
  },
  { metodo: "GET", patron: `${B}/alertas-duenio`, roles: ["owner", "admin"], manejador: (p) => p.estado.obtener("rest.alertas-duenio", () => ({ disponible: true, silencioActivo: true, silencioVentanaMin: 60, silencioHistoricoMin: 3 })) },
  {
    metodo: "PUT",
    patron: `${B}/alertas-duenio`,
    roles: ["owner", "admin"],
    manejador: (p) => {
      const c = (p.cuerpo ?? {}) as { silencioActivo?: unknown; silencioVentanaMin?: unknown; silencioHistoricoMin?: unknown };
      if (typeof c.silencioActivo !== "boolean" || typeof c.silencioVentanaMin !== "number" || c.silencioVentanaMin < 15 || c.silencioVentanaMin > 360 || typeof c.silencioHistoricoMin !== "number") return fallo(400, "Revisa los minutos y los mensajes.");
      const nuevo = { disponible: true, silencioActivo: c.silencioActivo, silencioVentanaMin: c.silencioVentanaMin, silencioHistoricoMin: c.silencioHistoricoMin };
      p.estado.guardar("rest.alertas-duenio", nuevo);
      return nuevo;
    },
  },
  {
    metodo: "GET",
    patron: `${B}/handoffs/:handoffId/retomar`,
    roles: GESTION,
    manejador: () => ({ puede: false, motivo: "ventana_abierta", mensaje: "El cliente escribió en las últimas 24 horas: puedes responderle normalmente.", vistaPrevia: "Hola, le escribimos para dar seguimiento a la conversación que quedó pendiente." }),
  },
];
