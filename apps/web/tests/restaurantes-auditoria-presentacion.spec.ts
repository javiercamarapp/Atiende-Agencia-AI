// La bitacora se lee en palabras: codigos de accion, campos, «clave=valor» y el JSON de las reglas de una sucursal.
import { describe, expect, it } from "vitest";
import { textoAccion, textoCambio, textoCampo } from "../src/verticals/restaurantes/lib/auditoria-presentacion.ts";

const CENTRO = "70726f70-0000-4000-8000-000000000001";
const SUCURSALES = new Map([[CENTRO, "Sucursal Centro"]]);

describe("bitacora en palabras", () => {
  it("accion y campo conocidos se traducen; lo desconocido se muestra legible, nunca se oculta", () => {
    expect(textoAccion("configuracion.politica_sucursal_actualizada")).toBe("Reglas de la sucursal actualizadas");
    expect(textoAccion("algo.nuevo_sin_nombre")).toBe("Nuevo sin nombre");
    expect(textoCampo("price,isAvailable")).toBe("Precio, Disponible");
    expect(textoCampo("formato=csv")).toBe("Formato: csv");
    expect(textoCampo(null)).toBeNull();
  });

  it("«clave=valor» con sucursal: pesos, Sí/No y el nombre de la sucursal", () => {
    expect(textoCambio({ campo: "price,isAvailable", antes: `price=90 isAvailable=true (sucursal ${CENTRO})`, despues: `price=95 isAvailable=false (sucursal ${CENTRO})` }, SUCURSALES)).toEqual({
      antes: "Precio: $90.00, Disponible: Sí · Sucursal Centro",
      despues: "Precio: $95.00, Disponible: No · Sucursal Centro",
    });
    expect(textoCambio({ campo: "price,isAvailable", antes: `sin registro previo (sucursal ${CENTRO})`, despues: null }, SUCURSALES).antes).toBe("Sin registro previo · Sucursal Centro");
  });

  it("de unas reglas en JSON solo sale lo que cambió, con el horario en horas", () => {
    const base = { pedidoMinimoRecoger: null, aceptaDomicilio: true };
    const r = textoCambio(
      { campo: "politica", antes: JSON.stringify({ ...base, horario: [{ dias: [0], abre: "12:00", cierra: "01:00" }] }), despues: JSON.stringify({ ...base, horario: [{ dias: [0], abre: "12:00", cierra: "23:00" }] }) },
      SUCURSALES,
    );
    expect(r).toEqual({ antes: "Horario: 12 p.m. – 1 a.m.", despues: "Horario: 12 p.m. – 11 p.m." });
  });

  it("la propina y el rol de una invitación salen con nombre, no con código", () => {
    expect(textoCambio({ campo: "politica", antes: '{"propinaPolitica":"nunca"}', despues: '{"propinaPolitica":"solo_tarjeta"}' }, SUCURSALES)).toEqual({ antes: "Propina: Nunca", despues: "Propina: Solo si paga con tarjeta" });
    expect(textoCambio({ campo: "email,verticalRole", antes: null, despues: "p***@example.test (staff)" }, SUCURSALES).despues).toBe("p***@example.test (Personal)");
    expect(textoCambio({ campo: "email,verticalRole", antes: null, despues: "p***@example.test (otro)" }, SUCURSALES).despues).toBe("p***@example.test (otro)");
  });

  it("un valor suelto o recortado se muestra tal cual", () => {
    expect(textoCambio({ campo: "verticalRole", antes: "staff", despues: "owner" }, SUCURSALES)).toEqual({ antes: "Personal", despues: "Dueño" });
    expect(textoCambio({ campo: "politica", antes: null, despues: '{"horario":[{"ab' }, SUCURSALES)).toEqual({ antes: null, despues: '{"horario":[{"ab' });
  });
});
