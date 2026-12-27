// Almacen compartido de contadores para cuando NO hay Redis configurado: sin el, cada instancia del servidor cuenta por su cuenta y un tope de entrada vale
// «N instancias veces». El paquete no conoce ninguna base: el servidor registra uno al arrancar (apps/api/src/production/limites-compartidos.ts).

export interface ConteoCompartido {
  /** Cuantos van en la ventana (incluido este si `sumar`). */
  readonly n: number;
  /** Milisegundos desde el ultimo que sumo. */
  readonly msDesdeUltimo: number;
}

export interface AlmacenCompartido {
  /** `renovar`: la ventana corre desde el ultimo que sumo (bloqueo por fallos) en vez de desde el primero (tope por ventana). `null` = no disponible ahora. */
  contar(llave: string, ventanaMs: number, opciones: { readonly sumar: boolean; readonly renovar: boolean }): Promise<ConteoCompartido | null>;
  borrar(llave: string): Promise<void>;
}

let registrado: AlmacenCompartido | null = null;

export function usarAlmacenCompartido(almacen: AlmacenCompartido | null): void {
  registrado = almacen;
}

/** El almacen registrado, solo para categorias de ENTRADA y cobro: las demas ya tienen otra defensa y no deben costar una consulta por peticion. */
export function almacenPara(categoria: string | undefined): AlmacenCompartido | null {
  return categoria !== undefined && (categoria.startsWith('auth:') || categoria === 'billing:charge') ? registrado : null;
}
