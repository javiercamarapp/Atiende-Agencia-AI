// Nombre del cliente simulado en la medicion E2E. El nombre unico «Ana Prueba» era adversario sin querer («No tomé "una prueba" como su nombre», r5): se sustituye por una
// lista fija de nombres reales de Merida (comunes y dificiles) que rota de forma determinista por escenario y repeticion. El nombre guardado en el pedido se compara con el
// esperado con una regla explicita (igual / cercano / parcial = pasa; distinto o sin capturar = falla).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NOMBRE_DE_GUION, NOMBRES_CLIENTE, REGLA_CLIENTE_CORRIGE_NOMBRE, compararNombre, conNombre, fallaDeNombre, nombreDeLlamada } from "../../voz-medicion-real/nombres.ts";

describe("rotacion determinista del nombre", () => {
  it("la lista es fija: comunes y apellidos mayas cortos", () => {
    expect(NOMBRES_CLIENTE).toEqual(["Ana Pérez", "Luis Canché", "María Uc", "Jorge Pech", "Guadalupe Chan", "Rodrigo Cámara", "Itzel Dzul", "Fernanda Góngora"]);
  });
  it("misma semilla (escenario y repeticion) = mismo nombre; siempre de la lista", () => {
    for (const id of ["P08", "P14", "VZ01", "VZ02", "VZ04", "VZ05"]) for (const rep of ["1", "2", "3", "4", "5"]) {
      expect(nombreDeLlamada(id, rep)).toBe(nombreDeLlamada(id, rep));
      expect(NOMBRES_CLIENTE).toContain(nombreDeLlamada(id, rep));
    }
  });
  it("las 5 repeticiones de un escenario usan 5 nombres distintos y los 6 escenarios de una repeticion no repiten nombre", () => {
    for (const id of ["P08", "VZ04"]) expect(new Set(["1", "2", "3", "4", "5"].map((r) => nombreDeLlamada(id, r))).size).toBe(5);
    const ids = ["P08", "P14", "VZ01", "VZ02", "VZ04", "VZ05"];
    expect(new Set(ids.map((id) => nombreDeLlamada(id, "1", ids))).size).toBe(6);
  });
  it("conNombre sustituye el nombre de guion en los mensajes guia y en los datos, completo y solo", () => {
    expect(conNombre(`A nombre de ${NOMBRE_DE_GUION}, en efectivo`, "Luis Canché")).toBe("A nombre de Luis Canché, en efectivo");
    expect(conNombre("Nombre: Ana Prueba. Pago: efectivo.", "María Uc")).toBe("Nombre: María Uc. Pago: efectivo.");
    expect(conNombre("Quiero una banana", "María Uc")).toBe("Quiero una banana");
  });
});

describe("compararNombre: nombre guardado en el pedido contra el que dio el cliente", () => {
  it("igual sin importar acentos, mayusculas ni espacios", () => {
    expect(compararNombre("luis canche", "Luis Canché")).toBe("igual");
    expect(compararNombre("  MARÍA  UC ", "María Uc")).toBe("igual");
  });
  it("cercano: distancia de edicion pequeña en el nombre completo (ortografia de lo oido)", () => {
    expect(compararNombre("Luis Canche", "Luis Canché")).toBe("igual");
    expect(compararNombre("Luis Kanché", "Luis Canché")).toBe("cercano");
    expect(compararNombre("Itzel Dsul", "Itzel Dzul")).toBe("cercano");
    expect(compararNombre("Fernanda Gongorra", "Fernanda Góngora")).toBe("cercano");
  });
  it("parcial: solo el nombre de pila correcto", () => {
    expect(compararNombre("Rodrigo", "Rodrigo Cámara")).toBe("parcial");
  });
  it("distinto: otro nombre u otro apellido", () => {
    expect(compararNombre("Diana", "Ana Pérez")).toBe("distinto");
    expect(compararNombre("Ana Ureña", "Ana Pérez")).toBe("distinto");
    expect(compararNombre("María Luz", "María Uc")).toBe("distinto");
    expect(compararNombre("Jorge Pérez", "Jorge Pech")).toBe("distinto");
  });
  it("sin_capturar: vacio o el comodin «Cliente»", () => {
    expect(compararNombre(null, "Ana Pérez")).toBe("sin_capturar");
    expect(compararNombre("Cliente", "Ana Pérez")).toBe("sin_capturar");
  });
});

describe("fallaDeNombre: lo que entra a las fallas deterministas", () => {
  it("igual, cercano y parcial pasan (cercano y parcial dejan nota); distinto y sin capturar fallan", () => {
    expect(fallaDeNombre([{ customer_name: "Luis Canche" }], "Luis Canché")).toEqual({ falla: null, nota: null, resultado: "igual" });
    expect(fallaDeNombre([{ customer_name: "Luis Kanché" }], "Luis Canché")).toMatchObject({ falla: null, resultado: "cercano" });
    expect(fallaDeNombre([{ customer_name: "Luis" }], "Luis Canché").nota).toMatch(/parcial/);
    expect(fallaDeNombre([{ customer_name: "Diana" }], "Ana Pérez").falla).toMatch(/nombre guardado .*Diana.* no es .*Ana Pérez/);
    expect(fallaDeNombre([{ customer_name: "Cliente" }], "Ana Pérez").falla).toMatch(/sin capturar/);
  });
  it("sin pedidos no hay nada que comparar", () => {
    expect(fallaDeNombre([], "Ana Pérez")).toEqual({ falla: null, nota: null, resultado: null });
  });
});

describe("el cliente simulado corrige un nombre mal leido", () => {
  it("la instruccion de voz del cliente simulado le pide no confirmar un nombre distinto y deletrear si se lo piden, sin tocar la de WhatsApp", () => {
    const lib = readFileSync(new URL("../corrida/qa/lib.ts", import.meta.url), "utf8");
    expect(REGLA_CLIENTE_CORRIGE_NOMBRE).toMatch(/NO confirmes/);
    expect(REGLA_CLIENTE_CORRIGE_NOMBRE).toMatch(/deletr/i);
    expect(lib).toMatch(/const SIM_SYS_VOZ = .*\+ `\\n- \$\{REGLA_CLIENTE_CORRIGE_NOMBRE\}`;/);
    expect(lib.slice(lib.indexOf("const SIM_SYS ="), lib.indexOf("const SIM_SYS_VOZ ="))).not.toContain("REGLA_CLIENTE_CORRIGE_NOMBRE");
  });
  it("la regla de comparacion del nombre guardado no se relajo: otro apellido sigue siendo falla", () => {
    expect(compararNombre("Jorge Pérez", "Jorge Pech")).toBe("distinto");
    expect(compararNombre("María Uque", "María Uc")).toBe("distinto");
  });
});
