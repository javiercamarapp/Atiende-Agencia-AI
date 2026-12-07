// POS Xetux por «OrderHub · Xpedidos»: cableado de la API. Junta el store (migracion 108), el cifrado del token por sucursal y el
// cliente HTTP en el puerto enrutado que se inyecta como `softRestaurantPort`.
//
// APAGADO POR OMISION, en tres capas:
//   1. Sin POS_CREDENTIALS_KEY no existe nada de esto: el puerto del POS es el de siempre y las rutas responden 503.
//   2. Cada sucursal nace sin configuracion; guardada, `activa` es false hasta que un owner/admin la prende.
//   3. La bandera por organizacion de la salida de comandas (`softrestaurant_config.modo`) sigue en `apagado` por omision.
//
// El token: lo cifra la API (AES-256-GCM, mismo sobre que las credenciales de Meta por organizacion) antes de guardarlo; la base solo
// ve el sobre. Se descifra en memoria justo antes de enviar. La AAD lo ata a (sucursal, organizacion): un sobre copiado a otra
// sucursal no descifra. Nunca se registra ni se devuelve.
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import {
  PosPortEnrutado,
  PostgresPosOrderHubStore,
  ProveedorOrderHub,
  SoftRestaurantNoConfiguradoPort,
  leerCatalogoOrderHub,
  llaveMapaOrderHub,
  parsearCatalogoPos,
  type ConfigOrderHubSucursal,
  type ItemCatalogoOrderHub,
  type PosOrderHubStore,
  type SoftRestaurantPort,
} from "@atiende/domain-restaurantes/softrestaurant";
import type { ApiEnv } from "../env.ts";
import { crearCifradorCredencialesMeta, parsearLlaveCredencialesMeta, type CifradorCredencialesMeta } from "../whatsapp-credenciales/cifrado.ts";

export type ResultadoCatalogoSucursal =
  | { readonly ok: true; readonly items: readonly ItemCatalogoOrderHub[] }
  | { readonly ok: false; readonly motivo: "sin_configuracion" }
  | { readonly ok: false; readonly motivo: "no_disponible"; readonly causa: string }
  | { readonly ok: false; readonly motivo: "formato_desconocido"; readonly llaves: readonly string[] };

export interface PosOrderHubDeps {
  /** Sobre cifrado del token para guardarlo en la sucursal. */
  cifrarToken(token: string, organizationId: string, propertyId: string): string;
  storeFor(db: TenantDbSession): PosOrderHubStore;
  /** Lee el catalogo de items del POS con el token guardado de la sucursal (sesion de sistema; el token no sale de aqui). */
  leerCatalogo(propertyId: string): Promise<ResultadoCatalogoSucursal>;
}

export interface OpcionesPosOrderHub {
  /** 32 bytes. */
  readonly llave: Buffer;
  readonly keyVersion?: number;
  readonly engine: Pick<TenancyEngine, "withAppSession">;
  readonly fetch: typeof fetch;
  /** Puerto para las sucursales SIN OrderHub activo. Default: «no configurado» (lo de hoy). */
  readonly base?: SoftRestaurantPort;
  readonly storeFor?: (db: TenantDbSession) => PosOrderHubStore;
}

function aadToken(propertyId: string, organizationId: string): string {
  return `pos-orderhub|${propertyId}|${organizationId}|token`;
}

export function construirPosOrderHub(op: OpcionesPosOrderHub): { readonly deps: PosOrderHubDeps; readonly port: SoftRestaurantPort } {
  const cifrador: CifradorCredencialesMeta = crearCifradorCredencialesMeta(op.llave, op.keyVersion ?? 1);
  const storeFor = op.storeFor ?? ((db: TenantDbSession) => new PostgresPosOrderHubStore(db));
  const comoSistema = <T>(fn: (store: PosOrderHubStore) => Promise<T>): Promise<T> => op.engine.withAppSession({ userId: null }, (db) => fn(storeFor(db)));

  /** Configuracion descifrada, o null si falta algo para poder hablar con OrderHub. Un sobre que no descifra (llave rotada) = null. */
  async function leerConfig(propertyId: string): Promise<ConfigOrderHubSucursal | null> {
    const fila = await comoSistema((s) => s.leerSucursalParaSistema(propertyId));
    if (!fila || !fila.tokenCifrado || !fila.branchCode || !fila.keyXpedidos) return null;
    let token: string;
    try {
      token = cifrador.descifrar(fila.tokenCifrado, aadToken(fila.propertyId, fila.organizationId));
    } catch {
      console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", evento: "pos_orderhub_token_ilegible", propertyId: fila.propertyId }));
      return null;
    }
    return {
      organizationId: fila.organizationId,
      propertyId: fila.propertyId,
      branchCode: fila.branchCode,
      keyXpedidos: fila.keyXpedidos,
      token,
      payformIds: { efectivo: fila.payformEfectivo, tarjeta: fila.payformTarjeta },
      activa: fila.activa,
    };
  }

  const proveedor = new ProveedorOrderHub({
    leerConfig,
    leerMapa: async (propertyId) => {
      const filas = await comoSistema((s) => s.leerMapaParaSistema(propertyId));
      return new Map(filas.map((f) => [llaveMapaOrderHub(f.productId, f.variante), f.posItemId]));
    },
    cliente: { fetch: op.fetch },
    registrar: async (evento) => {
      await comoSistema((s) => s.registrarEnvio(evento));
    },
  });

  return {
    port: new PosPortEnrutado(op.base ?? new SoftRestaurantNoConfiguradoPort(), proveedor),
    deps: {
      cifrarToken: (token, organizationId, propertyId) => cifrador.cifrar(token, aadToken(propertyId, organizationId)),
      storeFor,
      leerCatalogo: async (propertyId) => {
        const cfg = await leerConfig(propertyId);
        if (!cfg) return { ok: false, motivo: "sin_configuracion" };
        const r = await leerCatalogoOrderHub({ fetch: op.fetch }, { branchCode: cfg.branchCode, token: cfg.token });
        if (!r.ok) return { ok: false, motivo: "no_disponible", causa: r.causa };
        const parseado = parsearCatalogoPos(r.json);
        return parseado.ok ? { ok: true, items: parseado.items } : { ok: false, motivo: "formato_desconocido", llaves: parseado.llaves };
      },
    },
  };
}

/** Produccion: `undefined` sin POS_CREDENTIALS_KEY (todo queda como antes). Una llave mal formada no tumba el arranque: se registra (sin el valor) y queda apagado. */
export function construirPosOrderHubProduccion(
  env: Pick<ApiEnv, "posCredentialsKey" | "posCredentialsKeyVersion">,
  engine: Pick<TenancyEngine, "withAppSession">,
  base?: SoftRestaurantPort,
): { readonly deps: PosOrderHubDeps; readonly port: SoftRestaurantPort } | undefined {
  let llave: Buffer | null;
  try {
    llave = parsearLlaveCredencialesMeta(env.posCredentialsKey);
  } catch {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", evento: "pos_orderhub_llave_invalida", detalle: "POS_CREDENTIALS_KEY no son 32 bytes en base64; OrderHub queda apagado" }));
    return undefined;
  }
  if (!llave) return undefined;
  return construirPosOrderHub({ llave, keyVersion: env.posCredentialsKeyVersion ?? 1, engine, fetch: (input, init) => fetch(input, init), ...(base ? { base } : {}) });
}
