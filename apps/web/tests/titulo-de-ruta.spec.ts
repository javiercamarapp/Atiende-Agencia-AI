import { describe, expect, it } from "vitest";
import type { Traductor } from "@atiende/ui";
import { tituloDeRuta } from "../src/verticals/restaurantes/RestaurantesShell.tsx";

const t = ((clave: string) => clave) as Traductor;
describe("título de una ruta fuera del menú del rol", () => {
  it.each([
    ["/operacion/nuevo", "nav.nuevoPedido"],
    ["/clientes/123", "nav.clientes"],
    ["/auditoria", "nav.auditoria"],
    ["/no-existe", undefined],
  ])("%s", (ruta, clave) => expect(tituloDeRuta(t, "demo", `/restaurantes/demo${ruta}`)).toBe(clave));
});
