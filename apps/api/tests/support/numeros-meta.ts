// Doble de Meta: que numeros tiene la cuenta de WhatsApp Business de cada organizacion (con la credencial de esa cuenta). Sin red.
import type { AppDeps } from "../../src/deps.ts";
import { BasePlantillasFalsa } from "./base-plantillas-falsa.ts";

/** `cuentas`: numeros por organizacion, o "falla" si Meta no contesta por esa cuenta. */
export function numerosEnMeta(deps: Pick<AppDeps, "engine">, cuentas: Readonly<Record<string, readonly string[] | "falla">>, asignados: Readonly<Record<string, string>> = {}): Pick<AppDeps, "engine" | "whatsappMeta" | "plantillasMeta"> {
  const credenciales = Object.keys(cuentas).map((organizationId) => ({ id: `cred-${organizationId}`, organizationId, wabaId: `waba-${organizationId}`, accessToken: `token-${organizationId}` }));
  return {
    engine: new BasePlantillasFalsa().motor(deps.engine),
    whatsappMeta: {
      resolutor: {
        todas: async () => credenciales,
        credencialDeNumero: async (n: string) => (asignados[n] ? { organizationId: asignados[n] } : null),
      },
    } as unknown as AppDeps["whatsappMeta"],
    plantillasMeta: {
      crear: async () => {
        throw new Error("no se esperaba un alta");
      },
      listar: async () => [],
      numeros: async (token: string, wabaId: string) => {
        const org = wabaId.replace("waba-", "");
        if (token !== `token-${org}`) throw new Error("credencial de otra cuenta");
        const n = cuentas[org];
        if (!n || n === "falla") throw new Error("Meta no contesta");
        return n;
      },
    } as unknown as AppDeps["plantillasMeta"],
  };
}
