// Texto por vertical del inicio de sesión: titular y puntos del panel azul, y el inglés del H1 (en español llega de las props de la página).
export interface TextoBilingue {
  readonly es: string;
  readonly en: string;
}

export interface CopiaLogin {
  /** Nombre accesible del panel. */
  readonly kicker: TextoBilingue;
  readonly titulo: TextoBilingue;
  readonly puntos: readonly TextoBilingue[];
  readonly nombreEn: string;
  readonly introEn: string;
  /** Ruta para crear una cuenta nueva, si la vertical la ofrece. */
  readonly registro?: string;
}

export const COPIA_LOGIN: Readonly<Record<string, CopiaLogin>> = {
  restaurantes: {
    kicker: { es: "Atiende · Restaurantes", en: "Atiende · Restaurants" },
    titulo: { es: "Cada pedido. Toda tu operación.", en: "Every order. Your whole operation." },
    puntos: [
      { es: "Pedidos por WhatsApp y llamada en una sola bandeja", en: "WhatsApp and phone orders in a single queue" },
      { es: "Reparto en vivo, de la cocina a la puerta", en: "Live delivery, from the kitchen to the door" },
      { es: "Ventas, cobros y cierre de cada sucursal", en: "Sales, payments and closing for every location" },
    ],
    nombreEn: "restaurants",
    introEn: "Your restaurant’s operations, in one place.",
    registro: "/restaurantes/registro",
  },
};

/** Una vertical sin entrada usa lo que la página le pasa en props, igual en los dos idiomas. */
export function copiaLogin(vertical: string, respaldo: { readonly nombre: string; readonly descripcion: string; readonly kicker: string; readonly texto: string }): CopiaLogin {
  const copia = COPIA_LOGIN[vertical];
  if (copia) return copia;
  const igual = (t: string): TextoBilingue => ({ es: t, en: t });
  return { kicker: igual(`Atiende · ${respaldo.nombre}`), titulo: igual(respaldo.kicker), puntos: respaldo.texto ? [igual(respaldo.texto)] : [], nombreEn: respaldo.nombre, introEn: respaldo.descripcion };
}
