// FASE 3 (producto) — Bitácora de auditoría del staff: restaurantes no tenía
// ninguna pantalla que mostrara qué hizo cada miembro del staff (cambios de
// precio/disponibilidad, promociones, cancelación de pedidos, asignación de
// repartidor, invitación/baja/cambio de rol de staff). Ver
// apps/api/src/routes/verticals/restaurantes/auditoria.ts.
//
// Solo lectura, gateada por rol en AMBOS lados -- el servidor SIEMPRE re-valida
// (403 si el rol no es owner/admin), este gate es solo UX. El
// `role` viene del contexto (ver RestaurantesShell.tsx).
//
// Tres estados honestos, además de cargando/error de red:
//  - `disponible: false` (la migración de la bitácora todavía no se aplicó a esta
//    base) -- NUNCA se confunde con una bitácora vacía real.
//  - lista vacía real (`disponible: true, items: []`) -- "todavía no hay ninguna
//    acción registrada", un estado legítimo y distinto del anterior.
//  - lista con datos -- tabla + "cargar más" (paginado por `nextOffset`, nunca
//    trae todo el historial en un solo request).
import { useEffect, useRef, useState } from "react";
import { Button, EstadoCargando, EstadoError, EstadoVacio, Label, ListaPorDia, Selector, PageContainer, PageHeader, Tarjeta, localeActivo, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { restaurantesAuditoria } from "@atiende/ui/i18n/restaurantes/auditoria";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { AUDIT_LOG_ENTITY_TYPE_LABELS, AUDIT_LOG_ENTITY_TYPES, fetchAuditoria } from "../lib/auditoria-client.ts";
import type { AuditLogEntityType, AuditLogEntry } from "../lib/auditoria-client.ts";
import { fetchBranches } from "../dashboard-client.ts";
import { fetchProducts } from "../lib/catalog-client.ts";
import { lineasCambio, productoDe, textoAccion } from "../lib/auditoria-presentacion.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const AUDITORIA_LECTURA_ROLES = new Set(["owner", "admin"]);
const PAGE_SIZE = 25;

const LABEL_CLASES = "flex flex-col gap-1.5 text-sm text-foreground";

/** Día y hora en la zona de quien mira, como el resto de la pantalla. */
function diaLocal(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function tituloDeDia(dia: string): string {
  const d = new Date(`${dia}T12:00:00`);
  return Number.isNaN(d.getTime()) ? dia : d.toLocaleDateString(localeActivo(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
function horaLocal(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(localeActivo(), { timeStyle: "short" });
}

/** Nombre de quien actuó; sin nombre, su correo enmascarado. El identificador completo queda en el título de la celda. */
function quien({ actor }: AuditLogEntry, t: Traductor): { readonly nombre: string; readonly nota?: string } {
  if (!actor) return { nombre: t("restaurantes.auditoria.quien.desconocido") };
  if (actor.relacion === "plataforma") return { nombre: t("restaurantes.auditoria.quien.atiende") };
  return { nombre: actor.nombre ?? actor.correo ?? t("restaurantes.auditoria.quien.desconocido"), ...(actor.relacion === "anterior" ? { nota: t("restaurantes.auditoria.quien.anterior") } : {}) };
}

export function AuditoriaPage({ apiBaseUrl, token, propertyId, orgSlug, role }: RestaurantesShellContext) {
  const t = useT(restaurantesAuditoria);
  const puedeLeer = AUDITORIA_LECTURA_ROLES.has(role);

  const [tipo, setTipo] = useState<AuditLogEntityType | "">("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");

  const [items, setItems] = useState<readonly AuditLogEntry[] | null>(null);
  const [disponible, setDisponible] = useState(true);
  const [total, setTotal] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargandoMas, setCargandoMas] = useState(false);
  // Contador incrementado por "Reintentar" -- entra en las deps del efecto de abajo
  // a propósito, para que reintentar SIEMPRE dispare un fetch nuevo aunque ningún
  // filtro haya cambiado (si solo se
  // limpia `error`, la pantalla se queda en el skeleton de carga para siempre).
  const [reintento, setReintento] = useState(0);
  // Generación de la carga vigente: la incrementa el mismo efecto que dispara la
  // carga inicial (por filtro nuevo o reintento), y `cargarMas` la captura al
  // arrancar. Si los filtros cambian mientras una página de "cargar más" sigue en
  // vuelo, la generación capturada queda vieja y esa respuesta se descarta en vez
  // de anexarse a una lista que ya no corresponde a los filtros actuales.
  const generacionRef = useRef(0);
  // Nombres de las sucursales para leer los cambios; si no se pueden leer, el registro se muestra igual.
  const [sucursales, setSucursales] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!puedeLeer) return;
    let cancelado = false;
    fetchBranches(fetch, apiBaseUrl, token, orgSlug)
      .then((b) => !cancelado && setSucursales(new Map(b.map((x) => [x.propertyId.toLowerCase(), x.name]))))
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, orgSlug, puedeLeer]);

  // Nombre de cada producto, igual que el de las sucursales: del menú que esta persona ya puede leer. Uno borrado se queda en «un producto».
  const [productos, setProductos] = useState<ReadonlyMap<string, string>>(new Map());
  const hayProductos = items?.some((i) => productoDe(i) !== null) ?? false;
  useEffect(() => {
    if (!hayProductos) return;
    let cancelado = false;
    fetchProducts(fetch, apiBaseUrl, token, propertyId)
      .then((ps) => !cancelado && setProductos(new Map(ps.map((p) => [p.id, p.name]))))
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, hayProductos]);

  const conFiltros = tipo !== "" || desde !== "" || hasta !== "";
  const alReves = desde !== "" && hasta !== "" && hasta < desde;

  useEffect(() => {
    // Un rango imposible daria una lista vacia que se lee como «no hubo cambios».
    if (!puedeLeer || alReves) return;
    let cancelado = false;
    generacionRef.current += 1;
    setItems(null);
    setError(null);
    (async () => {
      try {
        const pagina = await fetchAuditoria(fetch, apiBaseUrl, token, propertyId, { tipo: tipo || null, desde: desde || null, hasta: hasta || null, limit: PAGE_SIZE, offset: 0 });
        if (cancelado) return;
        setDisponible(pagina.disponible);
        setItems(pagina.items);
        setTotal(pagina.total);
        setNextOffset(pagina.nextOffset);
      } catch (err) {
        if (!cancelado) setError(err instanceof Error ? err.message : t("restaurantes.auditoria.error.cargar"));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, tipo, desde, hasta, puedeLeer, reintento]);

  async function cargarMas() {
    if (nextOffset === null || cargandoMas) return;
    const generacion = generacionRef.current;
    setCargandoMas(true);
    try {
      const pagina = await fetchAuditoria(fetch, apiBaseUrl, token, propertyId, { tipo: tipo || null, desde: desde || null, hasta: hasta || null, limit: PAGE_SIZE, offset: nextOffset });
      // Los filtros cambiaron (o se disparó un reintento) mientras esta página
      // estaba en vuelo: esta respuesta ya no corresponde a la carga vigente --
      // descartarla en vez de anexarla a la lista actual.
      if (generacion !== generacionRef.current) return;
      setItems((current) => [...(current ?? []), ...pagina.items]);
      setNextOffset(pagina.nextOffset);
    } catch (err) {
      if (generacion === generacionRef.current) {
        setError(err instanceof Error ? err.message : t("restaurantes.auditoria.error.cargarMas"));
      }
    } finally {
      // Incondicional: sin importar si esta respuesta sigue vigente o
      // ya se descartó arriba, el botón "Cargar más" debe volver a quedar
      // disponible para la carga (nueva o vieja) que sí esté vigente.
      setCargandoMas(false);
    }
  }

  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.auditoria.titulo")} descripcion={t("restaurantes.auditoria.descripcion")} />

      {!puedeLeer ? (
        <SinPermiso titulo={t("restaurantes.auditoria.sinAcceso")} mensaje={t("restaurantes.auditoria.soloRoles.inicio")} />
      ) : (
        <>
          <div role="group" aria-label={t("restaurantes.auditoria.filtros")} className="flex flex-wrap items-end gap-3">
              <Label className={`${LABEL_CLASES} min-w-[180px]`}>
                {t("restaurantes.auditoria.tipoAccion")}
                <Selector value={tipo} onChange={(e) => setTipo(e.target.value as AuditLogEntityType | "")}>
                  <option value="">{t("restaurantes.auditoria.todos")}</option>
                  {AUDIT_LOG_ENTITY_TYPES.map((tp) => (
                    <option key={tp} value={tp}>
                      {AUDIT_LOG_ENTITY_TYPE_LABELS[tp]}
                    </option>
                  ))}
                </Selector>
              </Label>
              <Label className={`${LABEL_CLASES} min-w-[160px]`}>
                {t("restaurantes.auditoria.desde")}
                <CampoFecha etiqueta={t("restaurantes.auditoria.desde")} valor={desde || null} max={hasta || undefined} borrable alCambiar={(d) => setDesde(d ?? "")} />
              </Label>
              <Label className={`${LABEL_CLASES} min-w-[160px]`}>
                {t("restaurantes.auditoria.hasta")}
                <CampoFecha etiqueta={t("restaurantes.auditoria.hasta")} valor={hasta || null} min={desde || undefined} borrable alCambiar={(d) => setHasta(d ?? "")} />
              </Label>
          </div>

          {alReves && (
            <p role="alert" className="m-0 text-sm text-destructive">
              {t("restaurantes.auditoria.error.fechas")}
            </p>
          )}

          {error && (
            <EstadoError
              mensaje={error}
              onReintentar={() => {
                setError(null);
                setReintento((n) => n + 1);
              }}
            />
          )}

          {!error && items === null && <EstadoCargando lineas={4} />}

          {!error && items !== null && !disponible && (
            <EstadoVacio
              imagen="archivo"
              titulo={t("restaurantes.auditoria.noDisponible.titulo")}
              mensaje={t("restaurantes.auditoria.noDisponible.mensaje")}
            />
          )}

          {!error && items !== null && disponible && items.length === 0 && (
            conFiltros ? (
              <p role="status" className="m-0 flex flex-wrap items-center gap-3 text-ui text-muted-foreground">
                {t("restaurantes.auditoria.sinResultados")}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setTipo("");
                    setDesde("");
                    setHasta("");
                  }}
                >
                  {t("restaurantes.auditoria.quitarFiltros")}
                </Button>
              </p>
            ) : (
              <EstadoVacio imagen="archivo" titulo={t("restaurantes.auditoria.vacio.titulo")} mensaje={t("restaurantes.auditoria.vacio.mensaje")} />
            )
          )}

          {!error && items !== null && disponible && items.length > 0 && (
            <Tarjeta titulo={t("restaurantes.auditoria.tabla.titulo")}>
              <ListaPorDia<AuditLogEntry>
                aria={t("restaurantes.auditoria.tabla.aria")}
                filas={items}
                idDe={(item) => item.id}
                diaDe={(item) => diaLocal(item.creadoEn)}
                tituloDia={(dia) => (dia === diaLocal(new Date().toISOString()) ? t("restaurantes.auditoria.hoy", { fecha: tituloDeDia(dia) }) : tituloDeDia(dia))}
                fila={(item) => <Cambio item={item} sucursales={sucursales} productos={productos} />}
              />
            </Tarjeta>
          )}

          {!error && items !== null && disponible && items.length > 0 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("restaurantes.auditoria.conteo", { n: String(items.length), total: String(total) })}</span>
              {nextOffset !== null && (
                <Button type="button" variant="outline" size="sm" onClick={cargarMas} loading={cargandoMas}>
                  {t("restaurantes.auditoria.cargarMas")}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </PageContainer>
  );
}

/** «Dueña de Prueba · Precio actualizado» y debajo «Precio de Cochinita pibil: $90.00 → $95.00». Sin colores: un cambio no es bueno ni malo. */
function Cambio({ item, sucursales, productos }: { readonly item: AuditLogEntry; readonly sucursales: ReadonlyMap<string, string>; readonly productos: ReadonlyMap<string, string> }) {
  const t = useT(restaurantesAuditoria);
  const { nombre, nota } = quien(item, t);
  return (
    <div className="flex gap-3 text-ui">
      <time dateTime={item.creadoEn} className="w-20 shrink-0 tabular-nums text-muted-foreground">
        {horaLocal(item.creadoEn)}
      </time>
      <div className="min-w-0 flex-1">
        <p className="m-0">
          <b className="font-semibold text-foreground" title={item.actorUserId}>
            {nombre}
          </b>
          {nota ? <span className="text-muted-foreground"> ({nota})</span> : null} · <span title={item.action}>{textoAccion(item.action)}</span>
          <span className="text-muted-foreground"> · {AUDIT_LOG_ENTITY_TYPE_LABELS[item.entityType as AuditLogEntityType] ?? item.entityType}</span>
        </p>
        {lineasCambio(item, sucursales, productos).map((linea) => (
          <p key={linea} className="m-0 mt-0.5 text-foreground [overflow-wrap:anywhere] first-letter:uppercase">
            {linea}
          </p>
        ))}
      </div>
    </div>
  );
}
