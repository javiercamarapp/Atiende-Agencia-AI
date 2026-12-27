// Inicio del personal de sucursal (encargado y cajero): pedidos por estado, «Toca ahora» (del mas atrasado al menos, y luego lo que espera a alguien) y
// repartidores. Los agregados por validar no se repiten aqui: su aviso ya esta en todas las pantallas. Regla del dueño: el
// personal no ve ventas, asi que esta pantalla no llama ninguna ruta que las devuelva (kpis, chat-datos, resumen/config). Todo sale de las rutas del panel
// del operador; sin ellas (base o despliegue anterior) lo dice y manda a Pedidos.
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ClipboardList, HandHelping, Inbox, Landmark, Package, PlusCircle, Users } from "lucide-react";
import { Button, CifraKpi, EstadoCargando, EstadoVacio, FilaKpi, FilaLista, Lista, PageContainer, PageHeader, Pila, Rejilla, StatusBadge, Tarjeta, useI18n } from "@atiende/ui";
import { nav } from "@atiende/ui/i18n/nav";
import { restaurantesResumen } from "@atiende/ui/i18n/restaurantes/resumen";
import { primerNombreOCorreo } from "../../../lib/greeting.ts";
import { useLecturaViva } from "../components/envivo/useLecturaViva.ts";
import type { EstadoLectura } from "../components/envivo/useLecturaViva.ts";
import { formatInt } from "../dashboard-client.ts";
import { fetchBandeja } from "../lib/conversaciones-client.ts";
import { ErrorOperacion, fetchCola, fetchViajes } from "../lib/operacion-client.ts";
import { conteosPorPestana, ordenarCola } from "../lib/operacion-presentacion.ts";
import { fetchTransferenciasPorVerificar } from "../lib/orders-client.ts";
import { puedeEn } from "../lib/permisos.ts";
import { fechaLarga, saludoEnZona } from "../lib/resumen-formato.ts";
import type { Lectura } from "../mapas-client.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const SONDEO_MS = 20_000;
const FILAS_ATRASADOS = 6;

/** Las rutas del panel que aun no existen en el servidor son «no disponible», no un error que reintentar. */
async function lectura<T>(leer: () => Promise<T>): Promise<Lectura<T>> {
  try {
    return { estado: "ok", datos: await leer() };
  } catch (e) {
    if (e instanceof ErrorOperacion && e.esNoDisponible) return { estado: "no_disponible", motivo: e.message };
    throw e;
  }
}

/** Cada numero falla por separado: `null` = no se pudo leer (no es cero). */
interface Pendientes {
  readonly transferencias: number | null;
  readonly conversaciones: number | null;
}

export function InicioOperativo({ apiBaseUrl, token, propertyId, orgSlug, role, staffFullName, staffEmail, nombreSucursal, capacidades }: RestaurantesShellContext) {
  const { t } = useI18n(restaurantesResumen, nav);
  const base = `/restaurantes/${orgSlug}`;
  const conTransferencias = capacidades?.transferencias !== false;

  const { estado: cola } = useLecturaViva(() => lectura(() => fetchCola(fetch, apiBaseUrl, token, propertyId)), `cola:${propertyId}`, SONDEO_MS);
  const { estado: viajes } = useLecturaViva(() => lectura(() => fetchViajes(fetch, apiBaseUrl, token, propertyId)), `viajes:${propertyId}`, SONDEO_MS);
  const { estado: espera } = useLecturaViva<Pendientes>(
    async () => {
      const [tr, cv] = await Promise.allSettled([
        conTransferencias ? fetchTransferenciasPorVerificar(fetch, apiBaseUrl, token, propertyId) : null,
        fetchBandeja(fetch, apiBaseUrl, token, propertyId, { estado: "pendiente" }),
      ]);
      return {
        estado: "ok",
        datos: {
          transferencias: tr.status === "fulfilled" && tr.value ? tr.value.orders.length : null,
          conversaciones: cv.status === "fulfilled" && cv.value.disponible !== false ? cv.value.total : null,
        },
      };
    },
    `espera:${propertyId}:${conTransferencias}`,
    SONDEO_MS,
  );

  const pedidos = cola.fase === "ok" ? cola.datos.pedidos : null;
  const conteos = pedidos ? conteosPorPestana(pedidos) : null;
  const cifra = (n: number | undefined): string | null => (n === undefined ? null : formatInt(n));
  const nota = cola.fase === "cargando" ? t("restaurantes.resumen.cargandoCorto") : undefined;
  const atrasados = pedidos ? ordenarCola(pedidos.filter((p) => p.semaforo === "rojo" && p.estado !== "problema"), 0, 0) : [];
  const conProblema = pedidos ? pedidos.filter((p) => p.estado === "problema").length : 0;

  const p = espera.fase === "ok" ? espera.datos : null;
  const pendientes = [
    ...(p?.transferencias
      ? [{ id: "transferencias", icono: Landmark, titulo: t("restaurantes.resumen.atencion.transferencia", { count: p.transferencias, n: formatInt(p.transferencias) }), sub: t("restaurantes.resumen.atencion.transferenciaDetalle"), to: `${base}/pedidos?filtro=transferencia` }]
      : []),
    ...(p?.conversaciones ? [{ id: "toma", icono: HandHelping, titulo: t("restaurantes.resumen.tomaHumanaEsperan", { count: p.conversaciones, n: formatInt(p.conversaciones) }), sub: t(capacidades?.voz === false ? "restaurantes.resumen.atencion.tomaHumanaDetalleWa" : "restaurantes.resumen.atencion.tomaHumanaDetalle"), to: `${base}/conversaciones` }] : []),
    ...(conProblema > 0 ? [{ id: "problema", icono: Package, titulo: t("restaurantes.resumen.atencion.problema", { count: conProblema, n: formatInt(conProblema) }), sub: t("restaurantes.resumen.atencion.problemaDetalle"), to: `${base}/en-vivo?filtro=problema` }] : []),
  ];
  /** «Todo en calma» solo se dice con las lecturas completas; una que falló no es «nada». */
  const sabeTodo = pedidos !== null && p !== null && p.conversaciones !== null && (!conTransferencias || p.transferencias !== null);

  /** Cargando, no disponible o error de una lectura; con datos, su contenido. */
  function conLectura<T>(estado: EstadoLectura<T>, pintar: (datos: T) => ReactNode): ReactNode {
    if (estado.fase === "ok") return pintar(estado.datos);
    if (estado.fase === "cargando") return <EstadoCargando lineas={2} etiqueta={t("restaurantes.resumen.cargandoCorto")} />;
    return <p className="muted">{t(estado.fase === "no_disponible" ? "restaurantes.resumen.staff.noDisponible" : "restaurantes.resumen.staff.error")}</p>;
  }

  return (
    <PageContainer>
      <PageHeader
        titulo={`${saludoEnZona(new Date(), null)}, ${primerNombreOCorreo(staffFullName, staffEmail)}`}
        descripcion={[fechaLarga(null), nombreSucursal].filter(Boolean).join(" · ")}
        acciones={
          puedeEn(role, "pedidos.capturar") ? (
            <Button asChild>
              <Link to={`${base}/operacion/nuevo`}>
                <PlusCircle aria-hidden="true" />
                {t("nav.nuevoPedido")}
              </Link>
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link to={`${base}/pedidos`}>
                <ClipboardList aria-hidden="true" />
                {t("restaurantes.resumen.verPedidos")}
              </Link>
            </Button>
          )
        }
      />
      <Rejilla cols="g21">
        <Pila className="max-[1180px]:contents">
          <div className="max-[1180px]:order-1">
            {cola.fase === "no_disponible" || cola.fase === "error" ? (
              <EstadoVacio icon={Package} compacto titulo={t("restaurantes.resumen.enCurso")} mensaje={t(cola.fase === "no_disponible" ? "restaurantes.resumen.staff.noDisponible" : "restaurantes.resumen.staff.error")} />
            ) : (
              <FilaKpi>
                <CifraKpi etiqueta={t("restaurantes.resumen.staff.nuevos")} valor={cifra(conteos?.nuevos)} sub={nota ?? t("restaurantes.resumen.staff.nuevosSub")} to={`${base}/operacion`} />
                <CifraKpi etiqueta={t("restaurantes.resumen.staff.preparacion")} valor={cifra(conteos?.preparacion)} sub={nota} to={`${base}/operacion`} />
                <CifraKpi etiqueta={t("restaurantes.resumen.staff.listos")} valor={cifra(conteos?.listos)} sub={nota ?? t("restaurantes.resumen.staff.listosSub")} to={`${base}/operacion/viajes`} />
                <CifraKpi etiqueta={t("restaurantes.resumen.staff.camino")} valor={cifra(conteos?.camino)} sub={nota} to={`${base}/operacion/viajes`} />
              </FilaKpi>
            )}
          </div>

          <Tarjeta
            className="max-[1180px]:order-2"
            titulo={t("restaurantes.resumen.staff.tocaAhora")}
            accion={
              <Button asChild variant="ghost" size="sm">
                <Link to={`${base}/operacion`}>
                  <Inbox aria-hidden="true" />
                  {t("restaurantes.resumen.staff.tablero")}
                </Link>
              </Button>
            }
          >
            {atrasados.length + pendientes.length > 0 ? (
              <Lista etiqueta={t("restaurantes.resumen.staff.tocaAhora")}>
                {atrasados.slice(0, FILAS_ATRASADOS).map((x) => (
                  <FilaLista key={x.id} to={`${base}/operacion`} icono={Package} titulo={`#${x.numero} · ${x.clienteNombre}`} sub={x.resumenItems} fin={<StatusBadge tone="danger">{t("restaurantes.resumen.staff.llevaMin", { min: x.minutos })}</StatusBadge>} />
                ))}
                {atrasados.length > FILAS_ATRASADOS ? <FilaLista to={`${base}/operacion`} titulo={t("restaurantes.resumen.staff.masAtrasados", { count: atrasados.length - FILAS_ATRASADOS, n: formatInt(atrasados.length - FILAS_ATRASADOS) })} /> : null}
                {pendientes.map((x) => (
                  <FilaLista key={x.id} to={x.to} icono={x.icono} titulo={x.titulo} sub={x.sub} />
                ))}
              </Lista>
            ) : cola.fase === "cargando" || espera.fase === "cargando" ? (
              <EstadoCargando lineas={3} etiqueta={t("restaurantes.resumen.cargandoCorto")} />
            ) : sabeTodo ? (
              <EstadoVacio imagen="campana" titulo={t("restaurantes.resumen.staff.nada")} mensaje={t("restaurantes.resumen.staff.nadaMensaje")} />
            ) : (
              <p className="muted">{t("restaurantes.resumen.atencion.sinDato")}</p>
            )}
          </Tarjeta>
        </Pila>

        <Pila className="max-[1180px]:contents">
          <Tarjeta className="max-[1180px]:order-3" titulo={t("restaurantes.resumen.staff.repartidores")}>
            {conLectura(viajes, (v) =>
              v.repartidores.length === 0 ? (
                <p className="muted">{t("restaurantes.resumen.staff.sinRepartidores")}</p>
              ) : (
                <Lista etiqueta={t("restaurantes.resumen.staff.repartidores")}>
                  {v.repartidores.map((r) => (
                    <FilaLista
                      key={r.id}
                      icono={Users}
                      titulo={r.nombre}
                      sub={r.activos > 0 ? t("restaurantes.resumen.staff.llevando", { count: r.activos, n: formatInt(r.activos) }) : t("restaurantes.resumen.staff.libre")}
                      fin={<span className="muted sm whitespace-nowrap">{t(r.disponible ? "restaurantes.resumen.staff.disponible" : "restaurantes.resumen.staff.fueraDeTurno")}</span>}
                    />
                  ))}
                </Lista>
              ),
            )}
          </Tarjeta>
        </Pila>
      </Rejilla>
    </PageContainer>
  );
}
