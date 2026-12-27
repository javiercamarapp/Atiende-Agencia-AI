// De donde sale cada tramo de base del turno de WhatsApp: lo comparten el webhook, el barredor de turnos huerfanos y la demo publica.
import type { TramosDeTurno } from "@atiende/domain-restaurantes";
import type { AppDeps } from "../../../deps.ts";

/** Cada tramo es una sesion de SISTEMA propia y corta: se abre, se confirma y se devuelve. Nadie espera a un modelo ni a la red con ella en la mano. */
export function tramosDeSistema(deps: AppDeps): TramosDeTurno {
  return {
    tramo: (fn) =>
      deps.engine.withAppSession({ userId: null }, (db) =>
        fn({
          repo: deps.restaurantesRepo(db),
          // PM PR-9: aviso de privacidad en el primer mensaje + fast-path ARCO (opcional en tests).
          ...(deps.privacidadRepo ? { privacy: deps.privacidadRepo(db) } : {}),
          // R-21: con una toma de handoff abierta el agente calla; sin la migración 028 el gate devuelve null.
          ...(deps.handoffGate ? { handoffGate: deps.handoffGate(db) } : {}),
        }),
      ),
  };
}
