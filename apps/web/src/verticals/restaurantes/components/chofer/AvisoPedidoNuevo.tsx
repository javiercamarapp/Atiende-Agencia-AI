// Aviso de pedido nuevo del repartidor: banner, sonido corto y vibración cuando el sondeo trae un pedido que no estaba. La primera lista no avisa. El sonido
// viene encendido y se apaga aquí (queda guardado en este celular); con la pantalla oculta no hay sondeo, así que avisa al volver.
import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing } from "lucide-react";
import { AvisoFila, Button, Switch, useT } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import { vibrarAviso } from "../../lib/alerta-pedido-nuevo.ts";
import { idsNuevos, reproducirAviso } from "../../lib/sondeo-pedidos.ts";

const CLAVE_SONIDO = "restaurantes:repartidor:sonido";

function sonidoGuardado(): boolean {
  try {
    return window.localStorage.getItem(CLAVE_SONIDO) !== "0";
  } catch {
    return true;
  }
}

export interface AvisoPedidos {
  readonly nuevos: ReadonlySet<string>;
  readonly entendido: () => void;
  readonly sonido: boolean;
  readonly cambiarSonido: (activo: boolean) => void;
}

/** `ids` = pedidos por entregar de la última lista (`null` mientras no cargó ninguna). */
export function useAvisoPedidos(ids: readonly string[] | null): AvisoPedidos {
  const vistos = useRef<ReadonlySet<string> | null>(null);
  const [nuevos, setNuevos] = useState<ReadonlySet<string>>(new Set());
  const [sonido, setSonido] = useState(sonidoGuardado);
  const sonidoRef = useRef(sonido);
  sonidoRef.current = sonido;
  const firma = ids === null ? null : ids.join(",");

  useEffect(() => {
    if (firma === null) return;
    const actuales = firma === "" ? [] : firma.split(",");
    const llegaron = idsNuevos(vistos.current, actuales);
    vistos.current = new Set([...(vistos.current ?? []), ...actuales]);
    setNuevos((previos) => new Set([...previos, ...llegaron].filter((id) => actuales.includes(id))));
    if (llegaron.length === 0) return;
    if (sonidoRef.current) reproducirAviso();
    vibrarAviso();
  }, [firma]);

  const entendido = useCallback(() => setNuevos(new Set()), []);
  const cambiarSonido = useCallback((activo: boolean) => {
    setSonido(activo);
    try {
      window.localStorage.setItem(CLAVE_SONIDO, activo ? "1" : "0");
    } catch {
      // Sin almacenamiento: la preferencia dura lo que dure la pantalla.
    }
    if (activo) reproducirAviso(); // El toque también habilita el audio del navegador y deja oír cómo suena.
  }, []);
  return { nuevos, entendido, sonido, cambiarSonido };
}

export function AvisoPedidoNuevo({ aviso }: { readonly aviso: AvisoPedidos }) {
  const t = useT(restaurantesChofer);
  if (aviso.nuevos.size === 0) return null;
  return (
    <AvisoFila
      icono={BellRing}
      data-testid="aviso-pedido-nuevo"
      accion={
        <Button type="button" className="h-12" onClick={aviso.entendido}>
          {t("restaurantes.chofer.nuevo.entendido")}
        </Button>
      }
    >
      {t("restaurantes.chofer.nuevo.aviso", { count: aviso.nuevos.size })}
    </AvisoFila>
  );
}

/** Interruptor del sonido; va al final de la lista para no quitarle lugar a las entregas. */
export function SonidoPedidos({ aviso }: { readonly aviso: AvisoPedidos }) {
  const t = useT(restaurantesChofer);
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="m-0 text-sm font-semibold text-foreground">{t("restaurantes.chofer.nuevo.sonido")}</p>
        <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.chofer.nuevo.sonidoNota")}</p>
      </div>
      <Switch aria-label={t("restaurantes.chofer.nuevo.sonido")} checked={aviso.sonido} onCheckedChange={aviso.cambiarSonido} />
    </div>
  );
}
