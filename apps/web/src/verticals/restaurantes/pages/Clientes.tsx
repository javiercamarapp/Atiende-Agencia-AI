// Clientes (Fase 5) — lista + búsqueda + ficha real (tier/direcciones/"lo de
// siempre") sobre exactamente lo que customers.ts ya calcula — ver
// admin-customers.ts. Nunca inventa campos nuevos.
//
// Presentación real desde esta ronda: los `style={{...}}` inline de antes pasan a
// los primitivos que `@atiende/ui` ya exporta (`Card` para cada cliente de la lista
// y para los bloques de la ficha, `Input` para la búsqueda, `Badge` para el tier,
// `Button` para volver) — mismo acabado que RestaurantesShell.tsx. La lógica de
// fetch/estado de abajo es idéntica: solo cambia el JSX.
import { ConLogo } from "../../../components/LogoServicio.tsx";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Button,
  Callout,
  Card,
  Chips,
  CifraKpi,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  Input,
  Label,
  Selector,
  PageContainer,
  PageHeader,
  StatusBadge,
  cn,
  formatMoney,
  statusTone,
  useT,
} from "@atiende/ui";
import { restaurantesClientes } from "@atiende/ui/i18n/restaurantes/clientes";
import { Crown, Repeat } from "lucide-react";
import { Receipt, Search, SlidersHorizontal, Upload, Users } from "@atiende/ui/iconos";
import { telefonoLegible } from "../components/pedidos/formato.ts";
import { fetchBranches } from "../dashboard-client.ts";
import type { BranchOption } from "../dashboard-client.ts";
import { etiquetaProcedencia, fetchCarteraKpis, fetchCustomers, fetchDistribucionTier, fetchProcedencias } from "../lib/customers-client.ts";
import type { CarteraKpisWire, CustomerSummary, DistribucionTierWire, CustomerTier, FrecuenciaCliente, OrdenCartera, ProcedenciasWire, SegmentoCliente } from "../lib/customers-client.ts";
import { ImportarClientesDialog } from "../components/ImportarClientesDialog.tsx";
import { CUSTOMER_TIER_META, CUSTOMER_TIER_TONES, tierBadgeClase } from "../lib/status-tones.ts";
import { BotonExportar } from "../components/BotonExportar.tsx";
import { urlExportarClientes } from "../lib/exportar-client.ts";
import { puedeEn } from "../lib/permisos.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const NIVELES: readonly CustomerTier[] = ["BLACK", "PLATINUM", "GOLD", "BLUE"];
const DIAS_SIN_PEDIR: readonly number[] = [30, 60, 90];
const ADMIN_ROLES: ReadonlySet<string> = new Set(["owner", "admin", "staff"]);

function diasDesde(iso: string | null): number | null {
  return iso === null ? null : Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));
}

export function ClientesListPage({ apiBaseUrl, token, propertyId, orgSlug, role }: RestaurantesShellContext) {
  const t = useT(restaurantesClientes);
  const [search, setSearch] = useState("");
  const [nivel, setNivel] = useState<CustomerTier | "">("");
  const [frecuencia, setFrecuencia] = useState<FrecuenciaCliente | "">("");
  const [inactivoDias, setInactivoDias] = useState<number | "">("");
  const [branchId, setBranchId] = useState("");
  // Migracion 118: procedencia, segmento del gym y ranking. Las opciones de procedencia salen de la cartera real (GET .../procedencias).
  const [procedencia, setProcedencia] = useState("");
  const [segmento, setSegmento] = useState<SegmentoCliente | "">("");
  const [orden, setOrden] = useState<OrdenCartera | "">("");
  const [procedencias, setProcedencias] = useState<ProcedenciasWire | null>(null);
  const [sucursales, setSucursales] = useState<readonly BranchOption[]>([]);
  const [customers, setCustomers] = useState<readonly CustomerSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [filtrosDisponibles, setFiltrosDisponibles] = useState(true);
  const [cargandoMas, setCargandoMas] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kpis, setKpis] = useState<CarteraKpisWire | null | undefined>(undefined);
  const [distribucion, setDistribucion] = useState<DistribucionTierWire | null | "error">(null);
  const [importando, setImportando] = useState(false);
  const [masFiltros, setMasFiltros] = useState(false);
  const [version, setVersion] = useState(0);
  const puedeImportar = ADMIN_ROLES.has(role);
  // Cifras de la cartera y gasto de cada cliente: solo quien ve ventas (el servidor responde 403 a los demas).
  const veVentas = puedeEn(role, "ventas.ver");

  const filtrosActivos = {
    nivel: nivel || undefined,
    frecuencia: frecuencia || undefined,
    inactivoDias: inactivoDias || undefined,
    branchId: branchId || undefined,
    procedencia: procedencia || undefined,
    segmento: segmento || undefined,
    orden: orden || undefined,
  };
  const pidioFiltro118 = procedencia !== "" || segmento !== "" || orden !== "";

  useEffect(() => {
    let cancelado = false;
    fetchBranches(fetch, apiBaseUrl, token, orgSlug)
      .then((b) => !cancelado && setSucursales(Array.isArray(b) ? b : []))
      .catch(() => !cancelado && setSucursales([]));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, orgSlug]);

  // Fuentes de procedencia de la cartera (118). Sin la migracion o si falla, los filtros de procedencia no se muestran (nunca tumba la lista).
  useEffect(() => {
    let cancelado = false;
    fetchProcedencias(fetch, apiBaseUrl, token, propertyId)
      .then((p) => !cancelado && setProcedencias(p && p.disponible === true && Array.isArray(p.procedencias) ? p : { disponible: false }))
      .catch(() => !cancelado && setProcedencias({ disponible: false }));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  // KPIs de cartera (no dependen de los filtros). Sin respuesta no se pintan: nunca tumban la lista.
  useEffect(() => {
    if (!veVentas) return undefined;
    let cancelado = false;
    fetchCarteraKpis(fetch, apiBaseUrl, token, propertyId)
      .then((k) => !cancelado && setKpis(k))
      .catch(() => !cancelado && setKpis(null));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  // Distribucion por nivel (cartera completa de la organizacion). Si falla, se dice «no disponible» sin tumbar la lista.
  useEffect(() => {
    if (!veVentas) return undefined;
    let cancelado = false;
    fetchDistribucionTier(fetch, apiBaseUrl, token, propertyId)
      .then((d) => !cancelado && setDistribucion(d))
      .catch(() => !cancelado && setDistribucion("error"));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  useEffect(() => {
    let cancelado = false;
    setError(null);
    fetchCustomers(fetch, apiBaseUrl, token, propertyId, { search: search || undefined, limit: 50, ...filtrosActivos })
      .then((page) => {
        if (cancelado) return;
        setCustomers(page.customers);
        setNextCursor(page.nextCursor);
        setFiltrosDisponibles(page.filtrosDisponibles !== false);
      })
      .catch((err: unknown) => !cancelado && setError(err instanceof Error ? err.message : t("restaurantes.clientes.errorCargar")));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, search, nivel, frecuencia, inactivoDias, branchId, procedencia, segmento, orden, version]);

  // Una pagina pedida con otros filtros no se agrega a la lista de los actuales.
  const claveLista = JSON.stringify([propertyId, search, filtrosActivos, version]);
  const claveVigente = useRef(claveLista);
  claveVigente.current = claveLista;

  async function verMas() {
    if (!nextCursor) return;
    const pedida = claveLista;
    setCargandoMas(true);
    try {
      const page = await fetchCustomers(fetch, apiBaseUrl, token, propertyId, { search: search || undefined, limit: 50, cursor: nextCursor, ...filtrosActivos });
      if (claveVigente.current !== pedida) return;
      setCustomers((previos) => [...(previos ?? []), ...page.customers]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      if (claveVigente.current === pedida) setError(err instanceof Error ? err.message : t("restaurantes.clientes.errorCargarMas"));
    } finally {
      setCargandoMas(false);
    }
  }

  const hayFiltros = nivel !== "" || frecuencia !== "" || inactivoDias !== "" || branchId !== "" || search !== "" || procedencia !== "" || segmento !== "";
  const quitarFiltros = () => {
    setSearch("");
    setNivel("");
    setFrecuencia("");
    setInactivoDias("");
    setBranchId("");
    setProcedencia("");
    setSegmento("");
  };
  const fuentes = procedencias && procedencias.disponible ? procedencias.procedencias : [];
  const hayGym = fuentes.some((f) => f.valor === "gym");
  const k = kpis && kpis.disponible ? kpis : null;
  /** Quien no ve ventas no recibe cifras ni niveles: no hay nada que esperar. */
  const esperaCifras = veVentas && kpis === undefined;
  const esperaNiveles = veVentas && distribucion === null;
  /** Distribucion que sirve para filtrar; `null` = cargando, sin permiso, con error o sin pedidos que clasificar. */
  const niveles = distribucion !== null && distribucion !== "error" && distribucion.metric !== "sin_datos" ? distribucion : null;
  // Quien no recibe la distribución por nivel conserva su selector, y en teléfono los filtros se reparten en dos renglones.
  const conNivel = !niveles && !esperaNiveles;
  const ocultosActivos = [frecuencia, branchId, procedencia, segmento].filter((x) => x !== "").length;

  return (
    <PageContainer padding="none" className="max-[860px]:[&>[data-testid=ranura-avisos-pagina]]:-order-2">
      <PageHeader
        titulo={t("restaurantes.clientes.titulo")}
        // En el teléfono el buscador sube bajo el título y las cifras van después.
        className="max-[860px]:-order-2"
        acciones={
          <>
            {puedeImportar && (
              <Button type="button" variant="outline" onClick={() => setImportando(true)}>
                <Upload className="mr-1 h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                {t("restaurantes.clientes.importar")}
              </Button>
            )}
            {/* R-17: exporta TODOS los clientes que coinciden con la búsqueda y los filtros vigentes (no solo los 50 en pantalla). Solo owner/admin. */}
            <BotonExportar role={role} token={token} urlPara={(formato) => urlExportarClientes(apiBaseUrl, propertyId, formato, { search: search || undefined, ...filtrosActivos })} />
          </>
        }
      />

      {/* Mientras llegan, guardan su lugar: los filtros y la lista no saltan. */}
      {esperaCifras && (
        <div className="kpis" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="kpi h-[120px]" />
          ))}
        </div>
      )}
      {k && (
        <section aria-label={t("restaurantes.clientes.kpis.aria")} className="kpis" data-testid="cartera-kpis">
          <CifraKpi icono={Users} etiqueta={t("restaurantes.clientes.kpis.clientes")} valor={String(k.total ?? 0)} sub={t("restaurantes.clientes.kpis.carteraTotal")} />
          <CifraKpi icono={Repeat} etiqueta={t("restaurantes.clientes.kpis.recurrentes")} valor={String(k.recurrentes ?? 0)} sub={t("restaurantes.clientes.kpis.recurrentesNota")} />
          <CifraKpi
            icono={Receipt}
            etiqueta={t("restaurantes.clientes.kpis.ticket")}
            valor={k.ticketPromedio === null || k.ticketPromedio === undefined ? "—" : `$${formatMoney(k.ticketPromedio)}`}
            sub={t(k.ticketPromedio === null || k.ticketPromedio === undefined ? "restaurantes.clientes.kpis.sinPedidos" : "restaurantes.clientes.kpis.pedidosVigentes")}
          />
          <CifraKpi
            icono={Crown}
            etiqueta={t("restaurantes.clientes.kpis.masFrecuente")}
            valor={k.masFrecuente ? t("restaurantes.clientes.kpis.nPedidos", { n: k.masFrecuente.pedidos }) : "—"}
            sub={
              k.masFrecuente
                ? `${k.masFrecuente.nombre ?? t("restaurantes.clientes.sinNombre")} (${k.masFrecuente.telefonoEnmascarado})${k.masFrecuente.diasDesdeUltimoPedido === null ? "" : t("restaurantes.clientes.kpis.ultimoPedidoHace", { dias: k.masFrecuente.diasDesdeUltimoPedido })}`
                : t("restaurantes.clientes.kpis.nadie")
            }
          />
        </section>
      )}
      {kpis && !kpis.disponible && (
        <Callout tone="neutral" titulo={t("restaurantes.clientes.kpisNoDisponible")} data-testid="cartera-kpis-sin-migracion">
          {t("restaurantes.clientes.requiereMigracion")}
        </Callout>
      )}

      {veVentas && (
        <section aria-labelledby="clientes-distribucion-titulo" className={cn("space-y-1.5 max-sm:[&_.chips]:flex-nowrap max-sm:[&_.chips]:overflow-x-auto max-sm:[&_.chip]:shrink-0", esperaNiveles && "min-h-[57px]")} data-testid="distribucion-tier">
          <h2 id="clientes-distribucion-titulo" className="sr-only">
            {t("restaurantes.clientes.distribucion.titulo")}
          </h2>
          {niveles ? (
            <>
              {/* Las fichas son el filtro de nivel, con lo que cuenta cada uno en toda la cartera. */}
              <Chips<CustomerTier | "todos">
                etiqueta={t("restaurantes.clientes.filtro.nivel")}
                valor={nivel || "todos"}
                onCambia={(n) => setNivel(n === "todos" ? "" : n)}
                items={[{ id: "todos", texto: t("restaurantes.clientes.filtro.todosNiveles") }, ...NIVELES.map((n) => ({ id: n, texto: CUSTOMER_TIER_META[n].label, n: niveles[n] }))]}
              />
              <p className="text-xs text-muted-foreground">
                {t("restaurantes.clientes.distribucion.todaLaCartera")}
                {niveles.withoutTier > 0 ? ` ${t("restaurantes.clientes.distribucion.sinNivel", { n: niveles.withoutTier })}.` : ""}
                {niveles.metric === "frecuencia" ? <span data-testid="distribucion-tier-nota"> {t("restaurantes.clientes.distribucion.porFrecuencia")}</span> : null}
              </p>
            </>
          ) : (
            <p role="status" className="text-xs text-muted-foreground">
              {t(distribucion === null ? "restaurantes.clientes.distribucion.cargando" : distribucion === "error" ? "restaurantes.clientes.distribucion.noDisponible" : "restaurantes.clientes.distribucion.sinDatos")}
            </p>
          )}
        </section>
      )}

      {/* Filtros en una sola linea de pildoras (Rovaq); las etiquetas quedan para lectores de pantalla. */}
      {/* Movil: buscador a todo el ancho y filtros en dos columnas parejas; desde sm, una fila de pildoras que se envuelve. */}
      <div role="group" aria-label={t("restaurantes.clientes.filtrosAria")} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 max-[860px]:-order-1 sm:flex sm:flex-wrap sm:items-center">
        {/* Quien no recibe la distribucion conserva el selector de nivel. */}
        {conNivel && (
          <Selector id="restaurantes-clientes-nivel" aria-label={t("restaurantes.clientes.filtro.nivel")} size="sm" value={nivel} onChange={(e) => setNivel(e.target.value as CustomerTier | "")} wrapperClassName="w-full min-w-0 sm:w-auto" className="rounded-full">
            <option value="">{t("restaurantes.clientes.filtro.todosNiveles")}</option>
            {NIVELES.map((n) => (
              <option key={n} value={n}>
                {CUSTOMER_TIER_META[n].label}
              </option>
            ))}
          </Selector>
        )}
        <Selector id="restaurantes-clientes-inactivo" aria-label={t("restaurantes.clientes.filtro.sinPedirEn")} size="sm" value={String(inactivoDias)} onChange={(e) => setInactivoDias(e.target.value === "" ? "" : Number(e.target.value))} wrapperClassName={cn("w-full min-w-0 sm:w-auto", conNivel && "max-sm:col-span-2")} className="rounded-full">
          <option value="">{t("restaurantes.clientes.filtro.cualquierMomento")}</option>
          {DIAS_SIN_PEDIR.map((d) => (
            <option key={d} value={d}>
              {t("restaurantes.clientes.filtro.dias", { d })}
            </option>
          ))}
        </Selector>
        {procedencias?.disponible && (
          <Selector id="restaurantes-clientes-orden" aria-label={t("restaurantes.clientes.filtro.orden")} size="sm" value={orden} onChange={(e) => setOrden(e.target.value as OrdenCartera | "")} wrapperClassName={cn("w-full min-w-0 sm:w-auto", conNivel && "max-sm:col-span-2")} className="rounded-full">
            <option value="">{t("restaurantes.clientes.filtro.ordenNormal")}</option>
            {veVentas && <option value="gastado">{t("restaurantes.clientes.filtro.ordenGasto")}</option>}
            <option value="pedidos">{t("restaurantes.clientes.filtro.ordenPedidos")}</option>
          </Selector>
        )}
        <Button type="button" variant="outline" size="sm" className="gap-1.5 rounded-full max-sm:last-of-type:col-start-3" aria-label={`${t("restaurantes.clientes.masFiltros")}${ocultosActivos > 0 ? ` (${ocultosActivos})` : ""}`} aria-expanded={masFiltros} aria-controls="clientes-mas-filtros" onClick={() => setMasFiltros((v) => !v)} data-testid="clientes-mas-filtros-abrir">
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          <span className="max-sm:hidden">{t("restaurantes.clientes.masFiltros")}</span>
          {ocultosActivos > 0 ? ` (${ocultosActivos})` : ""}
        </Button>
        <div className="col-span-3 w-full max-sm:-order-1 sm:ml-auto sm:w-64">
          <Label htmlFor="restaurantes-clientes-buscar" className="sr-only">
            {t("restaurantes.clientes.buscar")}
          </Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
            <Input
              id="restaurantes-clientes-buscar"
              placeholder={t("restaurantes.clientes.buscarPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="rounded-full pl-9"
            />
          </div>
        </div>
        <div id="clientes-mas-filtros" hidden={!masFiltros} className={cn("col-span-3 grid-cols-2 gap-2 sm:w-full sm:flex-wrap", masFiltros && "grid sm:flex")}>
          <Selector id="restaurantes-clientes-frecuencia" aria-label={t("restaurantes.clientes.filtro.frecuencia")} size="sm" value={frecuencia} onChange={(e) => setFrecuencia(e.target.value as FrecuenciaCliente | "")} wrapperClassName="w-full min-w-0 sm:w-auto" className="rounded-full">
          <option value="">{t("restaurantes.clientes.filtro.cualquiera")}</option>
          <option value="una_vez">{t("restaurantes.clientes.filtro.unaVez")}</option>
          <option value="recurrentes">{t("restaurantes.clientes.filtro.recurrentes")}</option>
        </Selector>
        {sucursales.length > 1 && (
          <Selector id="restaurantes-clientes-sucursal" aria-label={t("restaurantes.clientes.filtro.pidioEn")} size="sm" value={branchId} onChange={(e) => setBranchId(e.target.value)} wrapperClassName="w-full min-w-0 sm:w-auto" className="rounded-full">
            <option value="">{t("restaurantes.clientes.filtro.todasMarcas")}</option>
            {sucursales.map((b) => (
              <option key={b.propertyId} value={b.propertyId}>
                {b.name}
              </option>
            ))}
          </Selector>
        )}
        {fuentes.length > 0 && (
          <Selector id="restaurantes-clientes-procedencia" aria-label={t("restaurantes.clientes.filtro.procedencia")} size="sm" value={procedencia} onChange={(e) => setProcedencia(e.target.value)} wrapperClassName="w-full min-w-0 sm:w-auto" className="rounded-full">
            <option value="">{t("restaurantes.clientes.filtro.todasProcedencias")}</option>
            {fuentes.map((f) => (
              <option key={f.valor} value={f.valor}>
                {etiquetaProcedencia(f.valor)} · {f.clientes}
              </option>
            ))}
          </Selector>
        )}
        {hayGym && (
          <Selector id="restaurantes-clientes-segmento" aria-label={t("restaurantes.clientes.filtro.segmento")} size="sm" value={segmento} onChange={(e) => setSegmento(e.target.value as SegmentoCliente | "")} wrapperClassName="w-full min-w-0 sm:w-auto" className="rounded-full">
            <option value="">{t("restaurantes.clientes.filtro.todosSegmentos")}</option>
            <option value="gym">{t("restaurantes.clientes.filtro.soloGym")}</option>
            <option value="sin_gym">{t("restaurantes.clientes.filtro.sinGym")}</option>
          </Selector>
        )}
        </div>
      </div>

      {!filtrosDisponibles && (
        <Callout tone="neutral" titulo={t("restaurantes.clientes.filtrosNoDisponibles")} data-testid="clientes-filtros-sin-migracion">
          {t(pidioFiltro118 ? "restaurantes.clientes.filtrosRequieren118" : "restaurantes.clientes.filtrosRequieren")}
        </Callout>
      )}
      <div className="stack min-w-0">
      {error && <EstadoError mensaje={error} onReintentar={() => setVersion((v) => v + 1)} />}
      {!customers && !error && <EstadoCargando etiqueta={t("restaurantes.clientes.cargando")} />}
      {customers && customers.length === 0 && filtrosDisponibles && (hayFiltros ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-ui text-muted-foreground">
          {t("restaurantes.clientes.vacioFiltros")}
          <Button type="button" variant="outline" size="sm" onClick={quitarFiltros}>
            {t("restaurantes.clientes.quitarFiltros")}
          </Button>
        </p>
      ) : (
        <EstadoVacio imagen="clientes" titulo={t("restaurantes.clientes.sinCartera")} mensaje={t("restaurantes.clientes.vacio")} />
      ))}

      {customers && customers.length > 0 && (
        <section aria-labelledby="clientes-lista-titulo" className="flex flex-col gap-2">
          <h2 id="clientes-lista-titulo" className="sr-only">
            {t("restaurantes.clientes.lista")}
          </h2>
          <p className="muted sm px-1">
            <span data-testid="clientes-total">{t(nextCursor ? "restaurantes.clientes.totalHayMas" : "restaurantes.clientes.totalEnTotal", { count: customers.length })}</span>
          </p>
          <Card className="overflow-hidden p-0">
            <ul className="divide-y divide-border">
              {customers.map((c) => {
                const dias = diasDesde(c.lastOrderAt);
                const resumenPedidos = `${t("restaurantes.clientes.pedidos", { count: c.orderCount })} · ${dias === null ? t("restaurantes.clientes.aunNoPide") : dias === 0 ? t("restaurantes.clientes.pidioHoy") : t("restaurantes.clientes.haceDias", { dias })}`;
                return (
                  <li key={c.id}>
                    <Link
                      to={`/restaurantes/${orgSlug}/clientes/${c.id}`}
                      className="flex items-center gap-3 px-[18px] py-3 no-underline transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold uppercase text-white">
                        {(c.name ?? "").trim() ? (c.name ?? "").trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join("") : <Users className="size-4" strokeWidth={1.75} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate li-t">{c.name ?? c.phone}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {telefonoLegible(c.phone)}
                          <span className="sm:hidden"> · {resumenPedidos}</span>
                        </span>
                        {((c.procedencia?.length ?? 0) > 0 || (c.totalGastado ?? 0) > 0 || (c.marcas?.length ?? 0) > 0) && (
                          <span className="mt-1 flex flex-wrap items-center gap-1 max-sm:hidden" data-testid="cliente-procedencia">
                            {(c.totalGastado ?? 0) > 0 && (
                              <span className="text-xs font-medium text-foreground">{t("restaurantes.clientes.gastado", { monto: `$${formatMoney(c.totalGastado ?? 0)}` })}</span>
                            )}
                            {c.procedencia?.map((p) => (
                              <StatusBadge key={p} dot={false} tone="neutral" className="px-2 py-0.5">
                                <ConLogo nombre={p.startsWith("whatsapp_") ? "WhatsApp" : p === "uber" ? "Uber Eats" : p}>{etiquetaProcedencia(p)}</ConLogo>
                              </StatusBadge>
                            ))}
                            {c.marcas && c.marcas.length > 0 && (
                              <span className="truncate text-xs text-muted-foreground">{t("restaurantes.clientes.pidioEnMarcas", { marcas: c.marcas.map((m) => m.nombre ?? "—").join(", ") })}</span>
                            )}
                          </span>
                        )}
                      </span>
                      <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">{resumenPedidos}</span>
                      {c.tier && (
                        <StatusBadge dot={false} tone={statusTone(CUSTOMER_TIER_TONES, c.tier)} className={`shrink-0 gap-1 px-2 py-0.5 ${tierBadgeClase(c.tier) ?? ""}`}>
                          <span aria-hidden>{CUSTOMER_TIER_META[c.tier].glyph}</span>
                          {CUSTOMER_TIER_META[c.tier].label}
                        </StatusBadge>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>
      )}
      {nextCursor && (
        <div className="flex justify-center">
          <Button type="button" size="sm" variant="outline" onClick={() => void verMas()} loading={cargandoMas}>
            {t("restaurantes.clientes.verMas")}
          </Button>
        </div>
      )}
      </div>

      <ImportarClientesDialog open={importando} onOpenChange={setImportando} apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} onTerminado={() => setVersion((v) => v + 1)} />
    </PageContainer>
  );
}

// La ficha completa (Cliente 360, migracion 049) vive en ClienteFicha.tsx.
export { ClienteFichaPage } from "./ClienteFicha.tsx";
export type { ClienteFichaPageProps } from "./ClienteFicha.tsx";
