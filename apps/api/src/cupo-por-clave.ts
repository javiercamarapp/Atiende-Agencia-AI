// Cupo de trabajos simultaneos POR CLAVE (numero de WhatsApp, organizacion...) dentro de este proceso.
//
// El pool de Postgres admite pocas sesiones a la vez y las comparten todas las cuentas de la instancia (ver `admissionLimits` en @atiende/db). Un turno del
// agente ocupa la suya varios segundos: sin este reparto, una sola conversacion o cuenta con muchos mensajes a la vez las ocupa todas. Lo que excede el cupo de SU
// clave hace fila aqui, sin conexion tomada, y las demas claves pasan de largo.
import { ApiError } from "@atiende/core-auth";

/** Nadie de la fila obtuvo lugar a tiempo: condicion transitoria (503; Meta y el navegador reintentan). */
export class CupoOcupadoError extends ApiError {
  constructor() {
    super(503, "service_unavailable", "Hay demasiadas solicitudes a la vez. Inténtalo de nuevo en unos segundos.");
  }
}

interface EnFila {
  readonly clave: string;
  readonly entrar: () => void;
}

export class CupoPorClave {
  private readonly activos = new Map<string, number>();
  private total = 0;
  private readonly fila: EnFila[] = [];
  private readonly porClave: number;
  private readonly totalMax: number;

  constructor(opts: { readonly porClave: number; readonly total?: number }) {
    this.porClave = opts.porClave;
    this.totalMax = opts.total ?? Number.POSITIVE_INFINITY;
  }

  private cabe(clave: string): boolean {
    return this.total < this.totalMax && (this.activos.get(clave) ?? 0) < this.porClave;
  }

  private tomar(clave: string): void {
    this.total += 1;
    this.activos.set(clave, (this.activos.get(clave) ?? 0) + 1);
  }

  private soltar(clave: string): void {
    this.total -= 1;
    const n = (this.activos.get(clave) ?? 1) - 1;
    if (n <= 0) this.activos.delete(clave);
    else this.activos.set(clave, n);
    // El primero de la fila que SI cabe (no se atora detras de una clave llena).
    for (let i = 0; i < this.fila.length; i += 1) {
      const siguiente = this.fila[i]!;
      if (!this.cabe(siguiente.clave)) continue;
      this.fila.splice(i, 1);
      this.tomar(siguiente.clave);
      siguiente.entrar();
      i -= 1;
    }
  }

  /** Corre `fn` cuando haya lugar para `clave`; lanza `CupoOcupadoError` si no lo hay en `esperaMs`. */
  async usar<T>(clave: string, esperaMs: number, fn: () => Promise<T>): Promise<T> {
    if (this.cabe(clave)) this.tomar(clave);
    else {
      await new Promise<void>((ok, mal) => {
        const yo: EnFila = {
          clave,
          entrar: () => {
            clearTimeout(reloj);
            ok();
          },
        };
        const reloj = setTimeout(() => {
          const i = this.fila.indexOf(yo);
          if (i >= 0) this.fila.splice(i, 1);
          mal(new CupoOcupadoError());
        }, esperaMs);
        this.fila.push(yo);
      });
    }
    try {
      return await fn();
    } finally {
      this.soltar(clave);
    }
  }
}
