// Cliente HTTP de «OrderHub · Xpedidos». `fetch` SIEMPRE se inyecta (las pruebas nunca tocan la red).
//
// Defensa de salida: el destino no es configurable. Las URL se arman con dos hosts fijos por https y el `branch_code` (validado
// como codigo simple y codificado como parametro); `assertDestinoOrderHub` vuelve a comprobarlo antes de cada llamada y las
// redirecciones se rechazan (`redirect: "error"`), asi que el token de una sucursal solo puede viajar a esos dos hosts.
//
// Reintentos DENTRO del cliente: solo 504 y fallas de red/tiempo limite, con espera. 409 con `duplicate` es «ya enviado».
// 400/401/404/413/422 no se reintentan. Otros 5xx y 429 se devuelven como no disponibles: los reintenta la cola con su espera.
// Nada de lo que devuelve este modulo contiene el token ni el cuerpo del pedido.
import type { CausaNoDisponible, MotivoRechazoComanda } from "../types.ts";
import { ORDERHUB_HOST_CATALOGO, ORDERHUB_HOST_ENVIO, type CuerpoXpedidos } from "./tipos.ts";

const BRANCH_CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const DETALLE_MAX = 160;
const RESPUESTA_MAX_BYTES = 2_000_000;

export interface OpcionesClienteOrderHub {
  readonly fetch: typeof fetch;
  /** Tiempo limite por intento. Default 3000 ms (el intento en linea del outbox corta a los 4 s). */
  readonly timeoutMs?: number;
  /** Reintentos ademas del primer intento, solo para 504/red/tiempo limite. Default 1. */
  readonly reintentos?: number;
  readonly esperaMs?: number;
  readonly esperar?: (ms: number) => Promise<void>;
}

export type RespuestaEnvioOrderHub =
  | { readonly tipo: "aceptado"; readonly http: number; readonly logId: string | null; readonly posId: string | null; readonly intentos: number }
  | { readonly tipo: "duplicado"; readonly http: number; readonly estadoOriginal: string | null }
  | {
      readonly tipo: "rechazado";
      readonly http: number | null;
      readonly motivo: MotivoRechazoComanda;
      readonly detalle: string;
      readonly logId: string | null;
      readonly idsFaltantes?: { readonly productos: readonly number[]; readonly adicionales: readonly number[] };
    }
  | { readonly tipo: "no_disponible"; readonly causa: CausaNoDisponible; readonly http: number | null; readonly intentos: number };

export class DestinoOrderHubNoPermitidoError extends Error {
  constructor(motivo: string) {
    super(`destino de OrderHub no permitido (${motivo})`);
    this.name = "DestinoOrderHubNoPermitidoError";
  }
}

const HOSTS_PERMITIDOS: ReadonlySet<string> = new Set([ORDERHUB_HOST_ENVIO, ORDERHUB_HOST_CATALOGO]);

/** https, host exacto de la lista, sin credenciales, sin puerto. */
export function assertDestinoOrderHub(url: URL): void {
  if (url.protocol !== "https:") throw new DestinoOrderHubNoPermitidoError("esquema");
  if (!HOSTS_PERMITIDOS.has(url.hostname)) throw new DestinoOrderHubNoPermitidoError("host");
  if (url.username !== "" || url.password !== "") throw new DestinoOrderHubNoPermitidoError("credenciales");
  if (url.port !== "") throw new DestinoOrderHubNoPermitidoError("puerto");
}

function urlCon(host: string, ruta: string, branchCode: string): URL {
  if (!BRANCH_CODE_RE.test(branchCode)) throw new DestinoOrderHubNoPermitidoError("branch_code");
  const url = new URL(`https://${host}${ruta}`);
  url.searchParams.set("branch_code", branchCode);
  assertDestinoOrderHub(url);
  return url;
}

export function urlEnvioOrderHub(branchCode: string): URL {
  return urlCon(ORDERHUB_HOST_ENVIO, "/api/public/xpedidos/send", branchCode);
}

export function urlCatalogoOrderHub(branchCode: string): URL {
  return urlCon(ORDERHUB_HOST_CATALOGO, "/api/runtime/getItemsCatalog", branchCode);
}

type Intento = { readonly clase: "respuesta"; readonly status: number; readonly json: unknown } | { readonly clase: "fallo"; readonly causa: "timeout" | "red" };

async function leerJsonAcotado(res: Response): Promise<unknown> {
  try {
    const texto = await res.text();
    if (texto.length > RESPUESTA_MAX_BYTES) return null;
    return JSON.parse(texto) as unknown;
  } catch {
    return null;
  }
}

async function unIntento(op: OpcionesClienteOrderHub, url: URL, init: RequestInit): Promise<Intento> {
  assertDestinoOrderHub(url);
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), op.timeoutMs ?? 3000);
  try {
    const res = await op.fetch(url, { ...init, redirect: "error", signal: control.signal });
    return { clase: "respuesta", status: res.status, json: await leerJsonAcotado(res) };
  } catch (err) {
    // Deliberadamente NO se propaga ni se registra el error original: puede citar cabeceras o la URL.
    const nombre = (err as { name?: unknown } | null)?.name;
    return { clase: "fallo", causa: control.signal.aborted || nombre === "AbortError" || nombre === "TimeoutError" ? "timeout" : "red" };
  } finally {
    clearTimeout(timer);
  }
}

async function conReintentos(op: OpcionesClienteOrderHub, url: URL, init: RequestInit): Promise<{ readonly ultimo: Intento; readonly intentos: number }> {
  const maximo = 1 + Math.max(0, Math.trunc(op.reintentos ?? 1));
  const esperar = op.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let intentos = 0;
  let ultimo: Intento = { clase: "fallo", causa: "red" };
  while (intentos < maximo) {
    intentos += 1;
    ultimo = await unIntento(op, url, init);
    const reintentable = ultimo.clase === "fallo" || ultimo.status === 504;
    if (!reintentable || intentos >= maximo) break;
    await esperar(op.esperaMs ?? 400);
  }
  return { ultimo, intentos };
}

function objeto(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
}

function enteros(v: unknown): number[] {
  return Array.isArray(v) ? v.map((x) => Number(x)).filter((n) => Number.isInteger(n)).slice(0, 200) : [];
}

function detalleSeguro(mensaje: unknown, token: string, respaldo: string): string {
  const m = typeof mensaje === "string" ? mensaje : "";
  const sinToken = token ? m.split(token).join("[oculto]") : m;
  const corto = sinToken.replace(/\s+/g, " ").trim().slice(0, DETALLE_MAX);
  return corto === "" ? respaldo : corto;
}

/** Exito real solo si el POS reporta totalOrdersOk > 0 y totalOrdensFaile = 0 (la respuesta del POS llega como texto JSON). */
function leerRespuestaPos(posResponse: unknown): { readonly exito: boolean; readonly posId: string | null } {
  let r: unknown = posResponse;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r) as unknown;
    } catch {
      return { exito: false, posId: null };
    }
  }
  const o = objeto(r);
  const ok = Number(o.totalOrdersOk);
  const fallidas = Number(o.totalOrdensFaile ?? o.totalOrdersFailed ?? Number.NaN);
  const primera = Array.isArray(o.ordersResponse) ? objeto(o.ordersResponse[0]) : {};
  return { exito: Number.isFinite(ok) && ok > 0 && fallidas === 0, posId: texto(primera.id) };
}

export async function enviarPedidoOrderHub(
  op: OpcionesClienteOrderHub,
  entrada: { readonly branchCode: string; readonly token: string; readonly cuerpo: CuerpoXpedidos },
): Promise<RespuestaEnvioOrderHub> {
  let url: URL;
  try {
    url = urlEnvioOrderHub(entrada.branchCode);
  } catch {
    return { tipo: "rechazado", http: null, motivo: "sucursal_invalida", detalle: "branch_code con formato invalido", logId: null };
  }
  const { ultimo, intentos } = await conReintentos(op, url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${entrada.token}` },
    body: JSON.stringify(entrada.cuerpo),
  });
  if (ultimo.clase === "fallo") return { tipo: "no_disponible", causa: ultimo.causa, http: null, intentos };

  const { status } = ultimo;
  const j = objeto(ultimo.json);
  const logId = texto(j.logId);
  const rechazo = (motivo: MotivoRechazoComanda, respaldo: string): RespuestaEnvioOrderHub => ({
    tipo: "rechazado",
    http: status,
    motivo,
    detalle: detalleSeguro(j.message, entrada.token, respaldo),
    logId,
  });

  if (status === 200) {
    const pos = leerRespuestaPos(j.posResponse);
    if (j.success === true && pos.exito) return { tipo: "aceptado", http: status, logId, posId: pos.posId, intentos };
    return { tipo: "rechazado", http: status, motivo: "otro", detalle: "respuesta 200 sin exito confirmado del POS", logId };
  }
  if (status === 409) {
    if (j.duplicate === true) return { tipo: "duplicado", http: status, estadoOriginal: texto(j.originalStatus) };
    return rechazo("sucursal_invalida", "conflicto de configuracion de la sucursal");
  }
  if (status === 422) {
    const productos = enteros(j.missingProductIds);
    const adicionales = enteros(j.missingAdditionalIds);
    if (productos.length > 0 || adicionales.length > 0) {
      return { tipo: "rechazado", http: status, motivo: "producto_inexistente", detalle: "ids que no existen en el catalogo del POS", logId, idsFaltantes: { productos, adicionales } };
    }
    return rechazo("otro", "el POS no pudo procesar el pedido");
  }
  if (status === 400 || status === 413) return rechazo("entrada_invalida", status === 413 ? "cuerpo demasiado grande" : "cuerpo invalido");
  if (status === 401) return { tipo: "rechazado", http: status, motivo: "otro", detalle: "credenciales de la sucursal rechazadas", logId };
  if (status === 404) return rechazo("sucursal_invalida", "integracion no encontrada para la sucursal");
  if (status >= 500 || status === 429 || status === 408) return { tipo: "no_disponible", causa: status >= 500 ? "http_5xx" : "desconocida", http: status, intentos };
  return rechazo("otro", `respuesta inesperada ${status}`);
}

export type RespuestaCatalogoOrderHub = { readonly ok: true; readonly json: unknown } | { readonly ok: false; readonly http: number | null; readonly causa: string };

export async function leerCatalogoOrderHub(op: OpcionesClienteOrderHub, entrada: { readonly branchCode: string; readonly token: string }): Promise<RespuestaCatalogoOrderHub> {
  let url: URL;
  try {
    url = urlCatalogoOrderHub(entrada.branchCode);
  } catch {
    return { ok: false, http: null, causa: "branch_code_invalido" };
  }
  const { ultimo } = await conReintentos({ ...op, timeoutMs: op.timeoutMs ?? 10_000 }, url, {
    method: "GET",
    headers: { accept: "application/json", authorization: `Bearer ${entrada.token}` },
  });
  if (ultimo.clase === "fallo") return { ok: false, http: null, causa: ultimo.causa };
  if (ultimo.status !== 200) return { ok: false, http: ultimo.status, causa: `http_${ultimo.status}` };
  if (ultimo.json === null) return { ok: false, http: 200, causa: "respuesta_ilegible" };
  return { ok: true, json: ultimo.json };
}
