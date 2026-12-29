// Ficha 360 de una organizacion (SA-07), /superadmin/organizaciones/:id. Backend real: GET /superadmin/organizaciones/:id/ficha (uso, costo,
// membresias, ultimos errores, facturacion y contrato; funcion core.get_org_ficha_for_superadmin) y GET /superadmin/organizaciones/margen (zona CFO: step-up y bitacora; se pide aparte).
// Honesto: un dato que no se pudo medir es "—" con su razon. Una organizacion
// inexistente da un 404 honesto (estado vacio con enlace de regreso), no una pantalla en blanco. Un solo <h1> (PageHeader).
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { DoorOpen, KeyRound, type LucideIcon } from "lucide-react";
import { ShoppingBag, MessageSquare, Coins, Percent } from "@atiende/ui/iconos";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Pila, Rejilla, StatusBadge, etiquetasTraducidas, localeActivo, statusTone, traductorActivo, useT } from "@atiende/ui";
import { waMeta } from "@atiende/ui/i18n/waMeta";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminFicha } from "@atiende/ui/i18n/superadmin/ficha";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { fechaCortaEsMx, fechaHoraEsMx } from "../../lib/formato-fecha.ts";
import { fetchJson } from "../lib/fetch-json.ts";
import { fetchConStepUp } from "../lib/stepup.ts";
import { mensajeDeCarga } from "../lib/use-carga.ts";
import { BILLING_ESTADO_TONES, ORG_STATUS_TONES } from "../lib/status-tones.ts";
import { NOMBRE_ESTADO_ORG, entero, mxn, usd } from "../lib/organizaciones.ts";
import type { CampoOrg, FichaNoDisponible, FichaOrganizacion, MargenOrg, RespuestaMargen } from "../lib/organizaciones.ts";
import { CifraConsola, LineaDatos } from "../components/CifraConsola.tsx";
import { useEntrarOrganizacion } from "../components/EntrarOrganizacion.tsx";
import { nombreRolEquipo } from "../lib/equipo.ts";
import { LogosCuenta, useTextoSucursales } from "../components/LogosCuenta.tsx";
import { EquipoOrganizacion } from "../components/EquipoOrganizacion.tsx";
import { SucursalesOrganizacion } from "../components/SucursalesOrganizacion.tsx";

type Carga = { readonly estado: "cargando" } | { readonly estado: "error"; readonly mensaje: string } | { readonly estado: "no_encontrada" } | { readonly estado: "ok"; readonly ficha: FichaOrganizacion | FichaNoDisponible };


// Textos fuera de React (etiquetas de cobro, tarjetas, error de carga): siguen al idioma activo; la pagina usa `useT` y se repinta al cambiarlo.
const tr = traductorActivo(comun, superadminComun, superadminFicha);
const NOMBRE_COBRO: Readonly<Record<string, string>> = etiquetasTraducidas(["activa", "pago_pendiente", "sin_suscripcion", "cancelada"] as const, (k) => `superadmin.ficha.cobro.${k}` as const, superadminFicha);

/** Cifra a partir de un dato medible: la cifra, o "—" con su razon (`sinDato`). */
function datoCard<T>(campo: CampoOrg<T> | undefined, formato: (v: T) => string, cargando = false): { value: string; sinDato?: string } {
  if (!campo) return { value: "—", sinDato: cargando ? tr("comun.cargando") : tr("superadmin.comun.sinDatoPunto") };
  if (campo.valor === null) return { value: "—", sinDato: campo.razon ?? tr("superadmin.comun.sinDatoPunto") };
  return { value: formato(campo.valor) };
}

/** «2026-09» -> «sep 2026», en el idioma activo; un formato inesperado se muestra tal cual. */
function mesLegible(mes: string): string {
  const d = new Date(`${mes}-15T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? mes : d.toLocaleDateString(localeActivo(), { month: "short", year: "numeric", timeZone: "UTC" });
}

/** El servidor manda «owner / staff» (rol de plataforma / rol en el restaurante): el dueño es dueño; los demas, por su rol en el restaurante. */
function nombreAcceso(rol: string): string {
  const [plataforma = rol, enCuenta] = rol.split(" / ");
  if (plataforma === "owner") return nombreRolEquipo("restaurantes", "owner");
  const propio = enCuenta ?? plataforma;
  return propio === "member" ? tr("superadmin.ficha.miembro") : nombreRolEquipo("restaurantes", propio);
}

export function SuperAdminOrganizacionFichaPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(comun, superadminComun, superadminFicha, waMeta, superadminPaginas);
  const { id = "" } = useParams<{ id: string }>();
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  const [margen, setMargen] = useState<{ readonly estado: "cargando" } | { readonly estado: "listo"; readonly campo: CampoOrg<MargenOrg> }>({ estado: "cargando" });
  const { entrar, dialogo } = useEntrarOrganizacion(apiBaseUrl, token);
  const navigate = useNavigate();
  const textoSucursales = useTextoSucursales();

  const cargar = useCallback(async () => {
    setCarga({ estado: "cargando" });
    setMargen({ estado: "cargando" });
    const pedirFicha = (async () => {
      const res = await fetchFichaCrudo(apiBaseUrl, token, id);
      setCarga(res);
    })();
    // El margen es de la zona CFO (step-up): su rechazo solo deja esa tarjeta en "—".
    const pedirMargen = fetchJson<RespuestaMargen>(apiBaseUrl, token, "/superadmin/organizaciones/margen")
      .then((r) => setMargen({ estado: "listo", campo: r.margenes[id] ?? { valor: null, razon: r.mensaje ?? tr("superadmin.comun.sinMargen") } }))
      .catch((err: unknown) => setMargen({ estado: "listo", campo: { valor: null, razon: mensajeDeCarga(err, tr("superadmin.comun.error.margen")) } }));
    await Promise.all([pedirFicha, pedirMargen]);
  }, [apiBaseUrl, token, id]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  if (carga.estado === "cargando") return <EstadoCargando etiqueta={t("superadmin.ficha.cargando")} />;
  if (carga.estado === "error") return <EstadoError mensaje={carga.mensaje} onReintentar={() => void cargar()} />;
  if (carga.estado === "no_encontrada") {
    return (
      <PageContainer padding="none">
        <PageHeader titulo={t("superadmin.ficha.noEncontrada")} atras={{ to: "/superadmin/organizaciones", etiqueta: t("superadmin.paginas.cuentas.titulo") }} />
        <EstadoVacio
          imagen="archivo"
          titulo={t("superadmin.ficha.noEncontradaTitulo")}
          mensaje={t("superadmin.ficha.noEncontradaMensaje")}
          accion={
            <Button asChild>
              <Link to="/superadmin/organizaciones">{t("superadmin.paginas.cuentas.titulo")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const f = carga.ficha;
  const org = f.organizacion;
  const cobro = f.disponible ? f.facturacion.cobro : null;
  const botonEntrar = (
    <Button type="button" size="sm" className="gap-1.5" data-accion="entrar" onClick={() => entrar({ id: org.id, nombre: org.nombre })}>
      <DoorOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      {t("superadmin.paginas.acceso.entrar")}
      <span className="sr-only"> {t("superadmin.comun.srA", { nombre: org.nombre })}</span>
    </Button>
  );
  const cabecera = (
    <PageHeader
      titulo={
        <span className="flex flex-wrap items-center gap-3">
          <span className="contents max-sm:hidden">
          <LogosCuenta nombre={org.nombre} cara={f.disponible ? f.sucursales : undefined} tamano={44} />
          </span>
          <span className="min-w-0">{org.nombre}</span>
        </span>
      }
      descripcion={[f.disponible ? textoSucursales(f.sucursales) : "", org.slug].filter(Boolean).join(" · ")}
      atras={{ to: "/superadmin/organizaciones", etiqueta: t("superadmin.paginas.cuentas.titulo") }}
      meta={
        <>
          <StatusBadge tone={statusTone(ORG_STATUS_TONES, org.estado)}>{NOMBRE_ESTADO_ORG[org.estado] ?? org.estado}</StatusBadge>
          {f.disponible ? <span>{f.facturacion.plan ? f.facturacion.plan.nombre : t("superadmin.ficha.sinPlan")}</span> : null}
          {cobro?.periodoHasta ? <span>{t(cobro.estado === "activa" ? "superadmin.ficha.proximoCobro" : "superadmin.ficha.periodoHastaEl", { fecha: fechaCortaEsMx(new Date(cobro.periodoHasta)) })}</span> : null}
        </>
      }
      acciones={
        <>
          {botonEntrar}
          {/* Credenciales de Meta por organizacion (migracion 0090). */}
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => navigate(`/superadmin/organizaciones/${encodeURIComponent(org.id)}/whatsapp`)}>
            <KeyRound className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            {t("waMeta.boton.ficha")}
          </Button>
        </>
      }
    />
  );

  if (!f.disponible) {
    return (
      <PageContainer padding="none" className="[&>*]:min-w-0">
        {cabecera}
        <Callout tone="warning" role="status">
          {f.mensaje}
        </Callout>
        {/* El equipo tiene su propia fuente: se puede dar de alta aunque las metricas de la ficha no esten disponibles. */}
        <SucursalesOrganizacion apiBaseUrl={apiBaseUrl} token={token} organizacionId={org.id} />
      <EquipoOrganizacion apiBaseUrl={apiBaseUrl} token={token} organizacionId={org.id} />
        {dialogo}
      </PageContainer>
    );
  }

  const margenCampo = margen.estado === "listo" ? margen.campo : undefined;
  const cifra = (icono: LucideIcon, etiqueta: string, dato: { value: string; sinDato?: string }, nota?: string) => <CifraConsola icono={icono} etiqueta={etiqueta} valor={dato.sinDato ? null : dato.value} sinDato={dato.sinDato} nota={nota} />;
  const enLinea = (id: string, etiqueta: string, dato: { value: string; sinDato?: string }, nota?: string) => ({ id, etiqueta, valor: dato.sinDato ? null : dato.value, razon: dato.sinDato, nota });
  // Con algo fallido, los errores abren la ficha; sin nada, van al final.
  const hayErrores = (f.errores.outboxMuerto.valor ?? 0) > 0 || (f.errores.denegaciones30d.valor ?? 0) > 0;

  const accesos = (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{t("superadmin.ficha.membresias")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {f.membresias.porRol.length === 0 ? (
          <p className="text-ui text-muted-foreground">{t("superadmin.ficha.sinPersonasOrg")}</p>
        ) : (
          <ul className="divide-y divide-border" aria-label={t("superadmin.ficha.staffPorRol")}>
            {f.membresias.porRol.map((r) => (
              <li key={r.rol} className="flex items-center justify-between py-1.5 text-ui">
                <span className="text-foreground">{nombreAcceso(r.rol)}</span>
                <span className="tabular-nums text-muted-foreground">{r.cantidad}</span>
              </li>
            ))}
          </ul>
        )}
        <div>
          <p className="text-xs font-semibold text-muted-foreground">{t("superadmin.ficha.ultimosAccesos")}</p>
          {f.membresias.ultimosAccesos.valor === null ? (
            <p className="text-ui text-muted-foreground">— {f.membresias.ultimosAccesos.razon}</p>
          ) : f.membresias.ultimosAccesos.valor.length === 0 ? (
            <p className="text-ui text-muted-foreground">{t("superadmin.ficha.sinPersonas")}</p>
          ) : (
            <ul className="divide-y divide-border" aria-label={t("superadmin.ficha.ultimosAccesos")}>
              {f.membresias.ultimosAccesos.valor.map((a, i) => (
                <li key={`${a.rol}-${i}`} className="flex items-center justify-between py-1.5 text-ui">
                  <span className="text-foreground">{nombreAcceso(a.rol)}</span>
                  <span className="text-muted-foreground">{a.ultimoAcceso ? fechaHoraEsMx(a.ultimoAcceso) : t("superadmin.ficha.sinSesion")}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="border-t border-border pt-3">
          <p className="text-xs text-muted-foreground">{t("superadmin.paginas.acceso.entrarNota")}</p>
          <Link to="/superadmin/organizaciones?tab=entradas" className="toque text-xs text-primary underline-offset-2 hover:underline">
            {t("superadmin.paginas.acceso.verRegistro")}
          </Link>
        </div>
      </CardContent>
    </Card>
  );
  const sinErrores = f.errores.outboxMuerto.valor === 0 && f.errores.denegaciones30d.valor === 0;
  const errores = sinErrores ? (
    <p className="text-ui text-muted-foreground" data-testid="sin-errores">{t("superadmin.ficha.sinErrores")}</p>
  ) : (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{t("superadmin.ficha.ultimosErrores")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="divide-y divide-border text-ui">
          {(
            [
              ["superadmin.ficha.outbox", f.errores.outboxMuerto],
              ["superadmin.ficha.denegados", f.errores.denegaciones30d],
            ] as const
          ).map(([clave, campo]) => {
            const dato = datoCard(campo, entero);
            return (
              <div key={clave} className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-foreground">{t(clave)}</dt>
                <dd className="text-right tabular-nums text-muted-foreground">
                  {dato.value}
                  {dato.sinDato && <span className="block text-xs">{dato.sinDato}</span>}
                </dd>
              </div>
            );
          })}
        </dl>
        {f.errores.denegaciones30d.ultimas.length > 0 && (
          <ul className="divide-y divide-border" aria-label={t("superadmin.ficha.ultimasDenegaciones")}>
            {f.errores.denegaciones30d.ultimas.map((d, i) => (
              <li key={`${d.ruta}-${d.cuando}-${i}`} className="flex items-center justify-between gap-3 py-1.5 text-ui">
                <span className="min-w-0 truncate text-xs text-foreground">{d.ruta}</span>
                <span className="shrink-0 text-muted-foreground">{fechaHoraEsMx(d.cuando)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
  const facturacion = (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{t("superadmin.ficha.facturacion")}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-ui">
          <dt className="text-muted-foreground">{t("superadmin.comun.col.plan")}</dt>
          <dd className="text-foreground">{f.facturacion.plan ? f.facturacion.plan.nombre : t("superadmin.ficha.sinPlan")}</dd>
          <dt className="text-muted-foreground">{t("superadmin.ficha.cobro")}</dt>
          <dd>
            {f.facturacion.cobro ? (
              <StatusBadge tone={statusTone(BILLING_ESTADO_TONES, f.facturacion.cobro.estado)}>{NOMBRE_COBRO[f.facturacion.cobro.estado] ?? f.facturacion.cobro.estado}</StatusBadge>
            ) : (
              <span className="text-muted-foreground">{t("superadmin.ficha.sinCobro")}</span>
            )}
          </dd>
          {f.facturacion.cobro?.periodoHasta && (
            <>
              <dt className="text-muted-foreground">{t("superadmin.ficha.periodoHasta")}</dt>
              <dd className="text-foreground">{fechaHoraEsMx(f.facturacion.cobro.periodoHasta)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">{t("superadmin.ficha.contratoVigente")}</dt>
          <dd className="text-foreground">{f.facturacion.contrato ? t("superadmin.ficha.version", { v: String(f.facturacion.contrato.version ?? "—") }) : t("superadmin.ficha.sinContrato")}</dd>
        </dl>
      </CardContent>
    </Card>
  );

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      {cabecera}
      <section aria-labelledby="ficha-uso" className="grid gap-3">
        <h2 id="ficha-uso" className="text-ui font-semibold text-muted-foreground">
          {t("superadmin.ficha.uso")}
        </h2>
        <div className="kpis">
          {cifra(ShoppingBag, t("superadmin.ficha.operaciones"), datoCard(f.uso.operaciones30d, entero))}
          {cifra(MessageSquare, t("superadmin.ficha.conversaciones"), datoCard(f.uso.conversaciones30d, entero))}
          {cifra(Coins, t("superadmin.ficha.costoIa"), datoCard(f.costo.llm30dUsd, usd))}
          {cifra(
            Percent,
            t("superadmin.ficha.margen", { mes: mesLegible(f.mes) }),
            datoCard(margenCampo, (m) => `${mxn(m.mxn)} (${Math.round(m.pct)} %)`, true),
            margenCampo?.valor ? t("superadmin.ficha.ingresoEsperado", { monto: mxn(margenCampo.valor.ingresoMxn) }) : undefined,
          )}
        </div>
        <LineaDatos
          aria={t("superadmin.ficha.costo")}
          datos={[
            enLinea("voz", t("superadmin.ficha.minutosVoz"), datoCard(f.uso.minutosVoz30d, (v) => entero(Math.round(v)))),
            enLinea("evento", t("superadmin.ficha.costoEvento"), datoCard(f.costo.costoPorEventoUsd, usd), t("superadmin.ficha.costoEventoNota")),
          ]}
        />
      </section>

      <Rejilla cols="g21">
        <Pila>
          {hayErrores ? errores : null}
          <SucursalesOrganizacion apiBaseUrl={apiBaseUrl} token={token} organizacionId={org.id} />
          <EquipoOrganizacion apiBaseUrl={apiBaseUrl} token={token} organizacionId={org.id} />
          {hayErrores ? null : errores}
        </Pila>
        <Pila>
          {facturacion}
          {accesos}
        </Pila>
      </Rejilla>
      {dialogo}
    </PageContainer>
  );
}

/** GET de la ficha distinguiendo el 404 honesto (organizacion inexistente) del resto de fallos. */
async function fetchFichaCrudo(apiBaseUrl: string, token: string, id: string): Promise<Carga> {
  try {
    const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}/superadmin/organizaciones/${encodeURIComponent(id)}/ficha`, { headers: { authorization: `Bearer ${token}` } });
    if (res.status === 404) return { estado: "no_encontrada" };
    if (!res.ok) return { estado: "error", mensaje: tr("superadmin.ficha.error") };
    return { estado: "ok", ficha: (await res.json()) as FichaOrganizacion | FichaNoDisponible };
  } catch {
    return { estado: "error", mensaje: tr("superadmin.ficha.error") };
  }
}
