// Base de conocimiento automatica: los documentos que el agente recibe, generados AHORA de los datos de la cuenta (nada escrito a mano, sin copias que envejezcan).
// Contrato: GET .../admin/agente/conocimiento. Muestra que documentos entran a la instruccion de voz y cuales el agente consulta en vivo, las colonias ambiguas y lo que
// la plataforma decidio NO generar (ventas y personal) con su razon.
import { useCallback, useEffect, useState } from "react";
import { CircleAlert, RefreshCw } from "@atiende/ui/iconos";
import { Link } from "react-router-dom";
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, Plegado, formatMoney, useT } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesConocimiento } from "@atiende/ui/i18n/restaurantes/conocimiento";
import { horaEsMx } from "../../../lib/formato-fecha.ts";
import { VozNoDisponibleError } from "../lib/voz-client.ts";
import { fetchConocimientoAuto } from "../lib/ajustes-agente-client.ts";
import type { ConocimientoAutoVista } from "../lib/ajustes-agente-client.ts";

type Estado =
  | { readonly fase: "cargando" }
  | { readonly fase: "listo"; readonly datos: ConocimientoAutoVista }
  | { readonly fase: "no_disponible" }
  | { readonly fase: "error"; readonly mensaje: string };

const ETIQUETA_OMITIDO: Readonly<Record<string, Clave>> = { ventas: "restaurantes.conocimiento.auto.ventas", personal: "restaurantes.conocimiento.auto.personal" };
/** El motivo se dice con el texto del panel; si el servidor agrega un tipo nuevo, se muestra el suyo. */
const MOTIVO_OMITIDO: Readonly<Record<string, Clave>> = { ventas: "restaurantes.conocimiento.auto.ventas.motivo", personal: "restaurantes.conocimiento.auto.personal.motivo" };

function hora(iso: string): string {
  return Number.isNaN(new Date(iso).getTime()) ? "—" : horaEsMx(iso);
}

export interface ConocimientoAutoProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly orgSlug: string;
}

/** Dónde se corrige cada documento: el agente lee lo que dice tu cuenta, así que se arregla en su pantalla. */
const DONDE: Readonly<Record<string, { readonly ruta: string; readonly clave: Clave }>> = {
  sucursales_horarios: { ruta: "horarios", clave: "restaurantes.conocimiento.auto.corregir.horarios" },
  colonias_sucursal: { ruta: "sucursales", clave: "restaurantes.conocimiento.auto.corregir.sucursales" },
  menu_precios: { ruta: "productos", clave: "restaurantes.conocimiento.auto.corregir.productos" },
  faq: { ruta: "configuracion", clave: "restaurantes.conocimiento.auto.corregir.configuracion" },
};

/** La primera línea que una persona puede leer, sin las marcas del documento (puro: con test). */
export function primeraLinea(contenido: string): string {
  for (const cruda of contenido.split("\n")) {
    const linea = cruda.replace(/^\s*(?:#+|[-*•]|[PR]:)\s*/, "").replaceAll("**", "").trim();
    if (linea !== "" && !/^#/.test(cruda.trim())) return linea;
  }
  return contenido.replace(/^[#\s]+/, "").split("\n")[0]?.trim() ?? "";
}

export function ConocimientoAuto({ apiBaseUrl, token, propertyId, orgSlug }: ConocimientoAutoProps) {
  const t = useT(restaurantesConocimiento);
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelado = false;
    setEstado({ fase: "cargando" });
    (async () => {
      try {
        const datos = await fetchConocimientoAuto(fetch, apiBaseUrl, token, propertyId);
        if (!cancelado) setEstado({ fase: "listo", datos });
      } catch (err) {
        if (cancelado) return;
        setEstado(err instanceof VozNoDisponibleError ? { fase: "no_disponible" } : { fase: "error", mensaje: err instanceof Error ? err.message : t("restaurantes.conocimiento.auto.errorGenerar") });
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  const reintentar = useCallback(() => setVersion((v) => v + 1), []);

  return (
    <Card data-testid="seccion-conocimiento-auto">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>{t("restaurantes.conocimiento.auto.titulo")}</CardTitle>
            <CardDescription>{t("restaurantes.conocimiento.auto.descripcion")}</CardDescription>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={reintentar} disabled={estado.fase === "cargando"}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            {t("restaurantes.conocimiento.auto.regenerar")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {estado.fase === "cargando" ? <EstadoCargando etiqueta={t("restaurantes.conocimiento.auto.generando")} /> : null}
        {estado.fase === "error" ? <EstadoError mensaje={estado.mensaje} onReintentar={reintentar} /> : null}
        {estado.fase === "no_disponible" ? (
          <p role="status" className="nota">
            {t("restaurantes.conocimiento.auto.noDisponible")}
          </p>
        ) : null}
        {estado.fase === "listo" ? (
          <>
            {estado.datos.alertasColonias.items.length > 0 ? (
              <Callout tone="warning" role="status" data-testid="alerta-colonias">
                <p className="font-medium">{t("restaurantes.conocimiento.auto.coloniasTitulo", { km: estado.datos.alertasColonias.umbralKm })}</p>
                <ul className="mt-1 list-disc pl-4">
                  {estado.datos.alertasColonias.items.map((a) => (
                    <li key={a.colonia}>
                      {t("restaurantes.conocimiento.auto.coloniaItem", { colonia: a.colonia, a: a.sucursales[0] ?? "", b: a.sucursales[1] ?? "", km: formatMoney(a.diferenciaKm, 2) })}
                    </li>
                  ))}
                </ul>
              </Callout>
            ) : null}
            {estado.datos.alertasColonias.sinSucursal > 0 ? (
              <Callout tone="info" role="status" data-testid="aviso-colonias-sin-sucursal">
                {t("restaurantes.conocimiento.auto.sinSucursal", { n: estado.datos.alertasColonias.sinSucursal })}
              </Callout>
            ) : null}

            <ul className="m-0 grid list-none gap-x-8 p-0 md:grid-cols-2">
              {[...estado.datos.documentos].sort((a, b) => Number(b.vacio) - Number(a.vacio)).map((d) => (
                <li key={d.tipo} data-documento={d.tipo} className="min-w-0 border-t border-border py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="m-0 text-sm font-semibold text-foreground">{d.titulo}</p>
                    {DONDE[d.tipo] ? (
                      <Link to={`/restaurantes/${orgSlug}/${DONDE[d.tipo]!.ruta}`} className="inline-flex items-center text-sm font-semibold text-primary hover:underline max-[860px]:min-h-11">
                        {t(DONDE[d.tipo]!.clave)}
                      </Link>
                    ) : null}
                  </div>
                  {d.vacio ? (
                    <p className="m-0 mt-0.5 flex items-start gap-1.5 text-sm font-semibold text-warning">
                      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      <span>
                        {t("restaurantes.conocimiento.auto.sinDatos")}. <span className="font-normal">{d.motivoVacio}</span>
                      </span>
                    </p>
                  ) : (
                    <>
                      <p className="m-0 mt-0.5 truncate text-sm text-foreground/80">{primeraLinea(d.contenido)}</p>
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-muted-foreground max-md:py-3">
                          {t(d.enPrompt ? "restaurantes.conocimiento.auto.enPrompt" : "restaurantes.conocimiento.auto.enVivo")} · {t("restaurantes.conocimiento.auto.verTodo")}
                        </summary>
                        <p className="m-0 mt-2 text-xs text-muted-foreground">{t("restaurantes.conocimiento.auto.caracteres", { n: formatMoney(d.caracteres, 0) })}</p>
                        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-2 text-xs text-foreground">{d.contenido}</pre>
                      </details>
                    </>
                  )}
                </li>
              ))}
            </ul>

            <Plegado titulo={t("restaurantes.conocimiento.auto.detalle")}>
            <div className="space-y-3 pb-2">
            <p className="text-xs text-muted-foreground" data-testid="conocimiento-nota">
              {t("restaurantes.conocimiento.auto.generado", { hora: hora(estado.datos.generadoEn) })}
            </p>
            <p className="text-xs text-muted-foreground" data-testid="conocimiento-tope">
              {t("restaurantes.conocimiento.auto.tope", { usados: formatMoney(estado.datos.prompt.caracteresUsados, 0), tope: formatMoney(estado.datos.prompt.topeCaracteres, 0) })}
            </p>

            <div data-testid="documentos-omitidos">
              <p className="text-sm font-medium text-foreground mb-1">{t("restaurantes.conocimiento.auto.noSeGeneran")}</p>
              <ul className="space-y-1.5">
                {estado.datos.documentosOmitidos.map((o) => (
                  <li key={o.tipo} className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{ETIQUETA_OMITIDO[o.tipo] ? t(ETIQUETA_OMITIDO[o.tipo] as Clave) : o.tipo}:</span> {MOTIVO_OMITIDO[o.tipo] ? t(MOTIVO_OMITIDO[o.tipo] as Clave) : o.motivo}
                  </li>
                ))}
              </ul>
            </div>
            </div>
            </Plegado>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
