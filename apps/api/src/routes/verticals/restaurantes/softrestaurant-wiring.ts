// Cableado de SoftRestaurant en apps/api: elige store/puerto/mapeo a partir de `deps`
// (los tests inyectan memoria; produccion usa Postgres y el puerto "no configurado"
// hasta que el distribuidor entregue la API real).
import type { TenantDbSession } from "@atiende/core-tenancy";
import { soltarSesionDelTodo } from "@atiende/db";
import type { RestaurantesRepository } from "@atiende/domain-restaurantes";
import {
  PostgresComandaOutboxStore,
  RESOLVER_SIN_CODIGOS,
  SoftRestaurantNoConfiguradoPort,
  crearAlertaCapturaManual,
  crearResolverSucursalPos,
  type AbrirUnidadComanda,
  type ComandaOutboxStore,
  type ContextoUnidadComanda,
  type DepsComandaPos,
  type SoftRestaurantPort,
} from "@atiende/domain-restaurantes/softrestaurant";
import type { AppDeps } from "../../../deps.ts";

/** Solo lo que necesita el cableado: permite usarlo tambien desde el turn handler de WhatsApp de
 * produccion (que no recibe el `AppDeps` completo) con los valores por omision. */
export type SoftRestaurantDeps = Pick<AppDeps, "softRestaurantStore" | "softRestaurantPort" | "softRestaurantMapeo">;

export function softRestaurantStoreFor(deps: SoftRestaurantDeps, db: TenantDbSession): ComandaOutboxStore {
  return deps.softRestaurantStore ? deps.softRestaurantStore(db) : new PostgresComandaOutboxStore(db);
}

export function softRestaurantPortFor(deps: SoftRestaurantDeps): SoftRestaurantPort {
  return deps.softRestaurantPort ?? new SoftRestaurantNoConfiguradoPort();
}

const contextoDe = (deps: SoftRestaurantDeps, db: TenantDbSession, repo: RestaurantesRepository): ContextoUnidadComanda => ({
  store: softRestaurantStoreFor(deps, db),
  alertar: crearAlertaCapturaManual(repo),
});

/** Tramos del envio con el motor: cada uno es una transaccion de sistema propia y corta. Solo para llamadores que ya NO tienen una transaccion abierta. */
export function unidadesDeComanda(deps: AppDeps): AbrirUnidadComanda {
  return (fn) => deps.engine.withAppSession({ userId: null }, (db) => fn(contextoDe(deps, db, deps.restaurantesRepo(db))));
}

/** Tramos del envio dentro de la sesion por tramos del turno del agente: se confirma lo anterior (el pedido) y, al terminar, se suelta la conexion. Si la sesion no se
 *  puede soltar, lanza: la comanda se queda encolada en vez de llamar al POS con la transaccion abierta. */
export function unidadesDeLaSesion(deps: SoftRestaurantDeps, db: TenantDbSession, repo: RestaurantesRepository): AbrirUnidadComanda {
  const soltar = async (): Promise<void> => {
    if (!(await soltarSesionDelTodo(db))) throw new Error("la sesion del turno sigue con una transaccion abierta: la comanda solo se encola");
  };
  return async (fn) => {
    await soltar();
    const r = await fn(contextoDe(deps, db, repo));
    await soltar();
    return r;
  };
}

/** Para ENCOLAR dentro de la transaccion del llamador. No trae tramos: con esto solo, nada sale al POS. */
export function softRestaurantComandaDeps(deps: SoftRestaurantDeps, db: TenantDbSession): DepsComandaPos {
  return {
    store: softRestaurantStoreFor(deps, db),
    port: softRestaurantPortFor(deps),
    resolverCodigos: deps.softRestaurantMapeo?.resolverCodigos ?? RESOLVER_SIN_CODIGOS,
    resolverSucursal: deps.softRestaurantMapeo?.resolverSucursal ?? crearResolverSucursalPos(),
  };
}
