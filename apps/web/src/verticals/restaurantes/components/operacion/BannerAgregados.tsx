// Banner persistente de agregados por validar: aparece en CUALQUIER pantalla del panel mientras haya pendientes (no se cierra solo ni se puede silenciar; solo el
// sonido). Con el sonido activado (el mismo toque que en la Cola) repite el aviso de dos tonos cada 60 s. En la propia pantalla de Agregados no se muestra
// (esa pantalla ya tiene su banner y su sonido).
import { useEffect, useMemo } from "react";
import { Link, useLocation } from "react-router-dom";
import { ListPlus } from "lucide-react";
import { AvisoFila, AvisoPagina, Button, useT } from "@atiende/ui";
import { restaurantesAgregados } from "@atiende/ui/i18n/restaurantes/agregados";
import { crearAlertaRepetida, vibrarAviso } from "../../lib/alerta-pedido-nuevo.ts";
import { textoPendientes } from "../../lib/agregados-presentacion.ts";
import { textoMinutos } from "../../lib/semaforo.ts";
import { leerSonido, reproducirAviso } from "../../lib/sondeo-pedidos.ts";
import { useAgregadosPendientes } from "../../lib/use-agregados-pendientes.ts";

export function rutaAgregados(orgSlug: string): string {
  return `/restaurantes/${orgSlug}/operacion/agregados`;
}

export function BannerAgregados({ apiBaseUrl, token, propertyId, orgSlug, activo }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly orgSlug: string; readonly activo: boolean }) {
  const t = useT(restaurantesAgregados);
  const { pathname } = useLocation();
  const destino = rutaAgregados(orgSlug);
  const enLaPantalla = pathname.startsWith(destino);
  const { pendientes, esperaMasAntigua, guardarLugar } = useAgregadosPendientes({ apiBaseUrl, token, propertyId, orgSlug, activo });
  const alerta = useMemo(() => crearAlertaRepetida({ reproducir: reproducirAviso, vibrar: vibrarAviso, intervaloMs: 60_000 }), []);
  const sonido = (() => {
    try {
      return typeof window !== "undefined" && leerSonido(window.localStorage, orgSlug, propertyId);
    } catch {
      return false;
    }
  })();
  const debeSonar = activo && sonido && pendientes > 0 && !enLaPantalla;
  useEffect(() => {
    if (debeSonar) alerta.iniciar();
    else alerta.detener();
    return () => alerta.detener();
  }, [alerta, debeSonar]);

  if (!activo || enLaPantalla) return null;
  if (guardarLugar)
    return (
      <AvisoPagina>
        <div className="aviso h-11 max-[860px]:h-[60px]" aria-hidden="true" />
      </AvisoPagina>
    );
  if (pendientes === 0) return null;
  // Va en la ranura de avisos de la pantalla (debajo de su encabezado), no entre el antetitulo y el contenido (auditoria R2 #5).
  return (
    <AvisoPagina>
      <AvisoFila
        icono={ListPlus}
        aria-live="polite"
        data-testid="banner-agregados-global"
        accion={
          <Button asChild size="sm" className="relative max-[860px]:before:absolute max-[860px]:before:inset-x-0 max-[860px]:before:-inset-y-2 max-[860px]:before:content-['']">
            <Link to={destino}>{t("restaurantes.agregados.validarAhora")}</Link>
          </Button>
        }
      >
        <span className="max-[700px]:block max-[700px]:leading-4">{textoPendientes(pendientes)}</span>
        {esperaMasAntigua !== null && esperaMasAntigua >= 60 ? (
          <span className="font-normal max-[700px]:block max-[700px]:text-xs max-[700px]:leading-4" data-testid="banner-agregados-espera">
            <span className="max-[700px]:hidden"> · </span>
            {t("restaurantes.agregados.masAntiguo", { tiempo: textoMinutos(Math.floor(esperaMasAntigua / 60)) })}
          </span>
        ) : null}
      </AvisoFila>
    </AvisoPagina>
  );
}
