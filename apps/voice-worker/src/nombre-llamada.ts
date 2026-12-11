// El `customer_name` que escribe el modelo pasa por la memoria del nombre de la llamada (lo deletreado, o la ortografia del historial del telefono) antes de ir al servidor.
import type { EjecutorTools, MemoriaNombreVoz } from "@atiende/domain-restaurantes";

const CON_NOMBRE: ReadonlySet<string> = new Set(["cotizar_pedido", "crear_pedido"]);
const MARCA_CONFIRMAR_NOMBRE = "Confirmar nombre por WhatsApp";

const objeto = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function conNombreDeLaLlamada(ejecutor: EjecutorTools, memoria: MemoriaNombreVoz, opciones: { readonly confirmarPorWhatsapp: boolean }): EjecutorTools {
  return {
    definiciones: () => ejecutor.definiciones(),
    async ejecutar(nombre, args, contexto) {
      const recibido = CON_NOMBRE.has(nombre) ? objeto(args) : null;
      let enviado = args;
      if (recibido && typeof recibido.customer_name === "string" && recibido.customer_name.trim() !== "") {
        const nuevo: Record<string, unknown> = { ...recibido, customer_name: memoria.corregir(recibido.customer_name) };
        if (opciones.confirmarPorWhatsapp && memoria.correcciones() >= 2) {
          const notas = typeof recibido.notes === "string" ? recibido.notes.trim() : "";
          nuevo.notes = notas === "" ? MARCA_CONFIRMAR_NOMBRE : `${notas}. ${MARCA_CONFIRMAR_NOMBRE}`;
        }
        enviado = nuevo;
      }
      const r = await ejecutor.ejecutar(nombre, enviado, contexto);
      if (nombre === "buscar_cliente") {
        const conocido = objeto(r.resultado)?.["name"];
        if (typeof conocido === "string") memoria.historial(conocido);
      }
      return r;
    },
  };
}
