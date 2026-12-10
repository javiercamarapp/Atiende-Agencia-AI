// Nombre del cliente simulado en la medicion de voz (puro, sin red ni reloj).
//
// Por que: todos los guiones decian «Ana Prueba». «Prueba» suena a palabra comun y el agente lo rechazaba como nombre («No tomé "una prueba" como su nombre», E2E r5) o
// escalaba por no entenderlo: un artefacto del arnes que ademas no decia nada de como se manejan los nombres reales. Ahora cada llamada usa un nombre real de cliente de
// Merida, de una lista FIJA que mezcla comunes y dificiles (apellidos mayas cortos), elegido de forma determinista por escenario y repeticion: la misma semilla da el
// mismo nombre (reproducible) y las repeticiones de un escenario recorren nombres distintos.
//
// Como se juzga (regla del check `fallaDeNombre`, sobre el nombre GUARDADO en el pedido; la transcripcion del agente no cuenta: es un segundo STT del arnes):
//   igual        = mismas letras sin acentos, mayusculas ni espacios de mas ............ PASA
//   cercano      = mismas palabras, cada una a distancia de edicion pequeña de la esperada
//                  (0 en palabras de hasta 3 letras, 1 hasta 5 letras, 2 en mas largas):
//                  ortografia distinta de lo mismo oido («Kanché», «Dsul») ............. PASA con nota
//   parcial      = solo el nombre de pila, correcto («Rodrigo») ........................ PASA con nota
//   distinto     = otro nombre u otro apellido («Diana», «Ana Ureña», «María Luz») ..... FALLA
//   sin_capturar = vacio o el comodin «Cliente» cuando el cliente SI dio su nombre ...... FALLA

/** Nombre que traen los guiones y los datos por omision; `conNombre` lo sustituye por el de la llamada. */
export const NOMBRE_DE_GUION = "Ana Prueba";

export const NOMBRES_CLIENTE: readonly string[] = Object.freeze(["Ana Pérez", "Luis Canché", "María Uc", "Jorge Pech", "Guadalupe Chan", "Rodrigo Cámara", "Itzel Dzul", "Fernanda Góngora"]);

function hash(texto: string): number {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i += 1) h = Math.imul(h ^ texto.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Nombre de la llamada. `escenarios` = ids de los escenarios de la corrida, en su orden (asi los de una misma repeticion no repiten nombre mientras quepan en la lista);
 * sin esa lista la posicion sale del id. La repeticion avanza de 3 en 3 (coprimo con 8): cinco repeticiones de un escenario usan cinco nombres distintos.
 */
export function nombreDeLlamada(escenarioId: string, rep: string | number, escenarios?: readonly string[]): string {
  const n = NOMBRES_CLIENTE.length;
  const enLista = escenarios ? escenarios.indexOf(escenarioId) : -1;
  const posicion = enLista >= 0 ? enLista : hash(escenarioId);
  const r = /^\d+$/.test(String(rep)) ? Number(rep) : hash(String(rep));
  return NOMBRES_CLIENTE[(posicion + 3 * r) % n]!;
}

/** Un cliente de verdad corrige su nombre cuando se lo leen mal (E2E r6: el simulado aceptaba «María Uque» o «Jorge Betsch» y la llamada ya no se podia arreglar). */
export const REGLA_CLIENTE_CORRIGE_NOMBRE =
  "Cuando el restaurante diga a nombre de quién va el pedido, compáralo con TU NOMBRE de los DATOS. Si dice otro nombre u otro apellido (otra palabra, o le falta o le cambia el apellido), NO confirmes aunque el resto esté bien: di que está mal y repite tu nombre; si te piden deletrearlo, deletréalo letra por letra. Si es el mismo nombre con otra ortografía (acentos, k por c) confirma normal.";

/** Sustituye el nombre de guion por el de la llamada (mensajes guia y datos del cliente simulado). */
export function conNombre(texto: string, nombre: string): string {
  return texto.split(NOMBRE_DE_GUION).join(nombre);
}

const normalizar = (t: string): string => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();

function distancia(a: string, b: string): number {
  const fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let previo = fila[0]!;
    fila[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const arriba = fila[j]!;
      fila[j] = Math.min(arriba + 1, fila[j - 1]! + 1, previo + (a[i - 1] === b[j - 1] ? 0 : 1));
      previo = arriba;
    }
  }
  return fila[b.length]!;
}

export type ResultadoNombre = "igual" | "cercano" | "parcial" | "distinto" | "sin_capturar";

/** Compara el nombre guardado en el pedido con el que dio el cliente (ver la regla al inicio del archivo). */
export function compararNombre(guardado: string | null | undefined, esperado: string): ResultadoNombre {
  const g = normalizar(guardado ?? "");
  const e = normalizar(esperado);
  if (g === "" || g === "cliente") return "sin_capturar";
  if (g === e) return "igual";
  const pg = g.split(" ");
  const pe = e.split(" ");
  if (pg.length === 1 && pe.length > 1 && pg[0] === pe[0]) return "parcial";
  if (pg.length !== pe.length) return "distinto";
  const tolerancia = (palabra: string): number => (palabra.length <= 3 ? 0 : palabra.length <= 5 ? 1 : 2);
  return pe.every((palabra, i) => distancia(pg[i]!, palabra) <= tolerancia(palabra)) ? "cercano" : "distinto";
}

/** Falla determinista (o nota) del nombre de los pedidos de la llamada. Sin pedidos no hay nada que comparar. El peor resultado entre los pedidos manda. */
export function fallaDeNombre(orders: readonly { readonly customer_name?: string | null }[], esperado: string): { readonly falla: string | null; readonly nota: string | null; readonly resultado: ResultadoNombre | null } {
  if (orders.length === 0) return { falla: null, nota: null, resultado: null };
  const orden: readonly ResultadoNombre[] = ["igual", "cercano", "parcial", "distinto", "sin_capturar"];
  let peor: { r: ResultadoNombre; nombre: string } = { r: "igual", nombre: "" };
  for (const o of orders) {
    const r = compararNombre(o.customer_name, esperado);
    if (orden.indexOf(r) >= orden.indexOf(peor.r)) peor = { r, nombre: String(o.customer_name ?? "") };
  }
  if (peor.r === "distinto") return { falla: `nombre guardado «${peor.nombre}» no es «${esperado}»`, nota: null, resultado: peor.r };
  if (peor.r === "sin_capturar") return { falla: `nombre sin capturar («${peor.nombre}») y el cliente dijo «${esperado}»`, nota: null, resultado: peor.r };
  if (peor.r === "igual") return { falla: null, nota: null, resultado: peor.r };
  return { falla: null, nota: `nombre ${peor.r}: guardado «${peor.nombre}», esperado «${esperado}»`, resultado: peor.r };
}
