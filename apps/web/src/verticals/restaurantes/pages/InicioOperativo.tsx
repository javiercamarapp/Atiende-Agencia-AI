// Inicio del personal de sucursal (encargado y cajero): pedidos por estado, «Toca ahora» (del mas atrasado al menos, y luego lo que espera a alguien) y
// repartidores. Los agregados por validar no se repiten aqui: su aviso ya esta en todas las pantallas. Regla del dueño: el
// personal no ve ventas, asi que esta pantalla no llama ninguna ruta que las devuelva (kpis, chat-datos, resumen/config). Todo sale de las rutas del panel
// del operador; sin ellas (base o despliegue anterior) lo dice y manda a Pedidos.
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { HandHelping, Landmark } from "lucide-react";
import { ClipboardList, Inbox, Package, PlusCircle } from "@atiende/ui/iconos";
import { Button, EstadoCargando, EstadoVacio, FilaLista, Lista, PageContainer, PageHeader, Pila, Plegado, Rejilla, StatusBadge, Tarjeta, useEntradaUnica, useI18n } from "@atiende/ui";
import { nav } from "@atiende/ui/i18n/nav";
import { restaurantesResumen } from "@atiende/ui/i18n/restaurantes/resumen";
import { Comandera } from "@atiende/ui/plan/Comandera";
import { Estaciones, type Estacion } from "@atiende/ui/plan/Estaciones";
import { MotosTurno } from "@atiende/ui/plan/MotosTurno";
import { primerNombreOCorreo } from "../../../lib/greeting.ts";
import { useLecturaViva } from "../components/envivo/useLecturaViva.ts";
import type { EstadoLectura } from "../components/envivo/useLecturaViva.ts";
import { formatInt } from "../dashboard-client.ts";
import { fetchViajes } from "../lib/operacion-client.ts";
import { ordenarCola, pestanaDe } from "../lib/operacion-presentacion.ts";
import type { PestanaCola } from "../lib/operacion-presentacion.ts";
import { fetchTransferenciasPorVerificar } from "../lib/orders-client.ts";
import { puedeEn } from "../lib/permisos.ts";
import { fechaLarga, saludoEnZona } from "../lib/resumen-formato.ts";
import { lecturaOperacion, useEsperaPanel } from "../lib/use-espera-panel.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const SONDEO_MS = 20_000;
const FILAS_ATRASADOS = 6;

/** Las cuatro paradas de un pedido, en orden, con la pantalla donde se atienden. */
const PARADAS = [
  { id: "nuevos", imagen: "comanda", ruta: "/operacion" },
  { id: "preparacion", imagen: "cocina", ruta: "/operacion" },
  { id: "listos", imagen: "bolsa", ruta: "/operacion/viajes" },
  { id: "camino", imagen: "moto", ruta: "/operacion/viajes" },
] as const satisfies readonly { readonly id: PestanaCola; readonly imagen: Estacion["imagen"]; readonly ruta: string }[];

export function InicioOperativo({ apiBaseUrl, token, propertyId, orgSlug, role, staffFullName, staffEmail, nombreSucursal, capacidades, espera: esperaDelMarco, medidor }: RestaurantesShellContext) {
  const { t } = useI18n(restaurantesResumen, nav);
  const base = `/restaurantes/${orgSlug}`;
  const conTransferencias = capacidades?.transferencias !== false;
  const { animar } = useEntradaUnica("inicio:estaciones");

  const esperaPropia = useEsperaPanel(esperaDelMarco ? null : { apiBaseUrl, token, propertyId });
  const { cola, conversaciones } = esperaDelMarco ?? esperaPropia;
  const { estado: viajes } = useLecturaViva(() => lecturaOperacion(() => fetchViajes(fetch, apiBaseUrl, token, propertyId)), `viajes:${propertyId}`, SONDEO_MS);
  const { estado: transferencias } = useLecturaViva<number>(
    async () => (conTransferencias ? { estado: "ok", datos: (await fetchTransferenciasPorVerificar(fetch, apiBaseUrl, token, propertyId)).orders.length } : { estado: "no_disponible", motivo: null }),
    `transferencias:${propertyId}:${conTransferencias}`,
    SONDEO_MS,
  );

  const pedidos = cola.fase === "ok" ? cola.datos.pedidos : null;
  const atrasados = pedidos ? ordenarCola(pedidos.filter((p) => p.semaforo === "rojo" && p.estado !== "problema"), 0, 0) : [];
  const conProblema = pedidos ? pedidos.filter((p) => p.estado === "problema").length : 0;
  const estaciones = PARADAS.map(({ id, imagen, ruta }): Estacion => {
    const suyos = pedidos?.filter((p) => pestanaDe(p) === id) ?? null;
    const tarde = suyos?.filter((p) => p.semaforo === "rojo").length ?? 0;
    const etiqueta = t(`restaurantes.resumen.staff.${id}`);
    const textoTarde = tarde > 0 ? t("restaurantes.resumen.staff.tarde", { count: tarde, n: formatInt(tarde) }) : null;
    return {
      id,
      imagen,
      etiqueta,
      to: `${base}${ruta}`,
      fichas: suyos?.map((p) => ({ id: p.id, tarde: p.semaforo === "rojo" })) ?? null,
      textoTarde,
      aria: suyos === null ? etiqueta : [t("restaurantes.resumen.staff.estacionAria", { count: suyos.length, estacion: etiqueta, n: formatInt(suyos.length) }), textoTarde].filter(Boolean).join(", "),
    };
  });

  const porVerificar = transferencias.fase === "ok" ? transferencias.datos : null;
  const porTomar = conversaciones.fase === "ok" ? conversaciones.datos.total : null;
  const pendientes = [
    ...(porVerificar
      ? [{ id: "transferencias", icono: Landmark, titulo: t("restaurantes.resumen.atencion.transferencia", { count: porVerificar, n: formatInt(porVerificar) }), sub: t("restaurantes.resumen.atencion.transferenciaDetalle"), to: `${base}/pedidos?filtro=transferencia` }]
      : []),
    ...(porTomar ? [{ id: "toma", icono: HandHelping, titulo: t("restaurantes.resumen.tomaHumanaEsperan", { count: porTomar, n: formatInt(porTomar) }), sub: t(capacidades?.voz === false ? "restaurantes.resumen.atencion.tomaHumanaDetalleWa" : "restaurantes.resumen.atencion.tomaHumanaDetalle"), to: `${base}/conversaciones` }] : []),
    ...(conProblema > 0 ? [{ id: "problema", icono: Package, titulo: t("restaurantes.resumen.atencion.problema", { count: conProblema, n: formatInt(conProblema) }), sub: t("restaurantes.resumen.atencion.problemaDetalle"), to: `${base}/en-vivo?filtro=problema` }] : []),
  ];
  /** «Todo en calma» solo se dice con las lecturas completas; una que falló no es «nada». */
  const sabeTodo = pedidos !== null && porTomar !== null && (!conTransferencias || porVerificar !== null);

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
      {cola.fase === "no_disponible" || cola.fase === "error" ? (
        <EstadoVacio icon={Package} compacto titulo={t("restaurantes.resumen.enCurso")} mensaje={t(cola.fase === "no_disponible" ? "restaurantes.resumen.staff.noDisponible" : "restaurantes.resumen.staff.error")} />
      ) : (
        <Estaciones estaciones={estaciones} etiqueta={t("restaurantes.resumen.staff.estaciones")} animar={animar} />
      )}
      {/* En escritorio la carga de la cocina vive en el riel. */}
      {medidor ? (
        <Link to={medidor.to ?? `${base}/pedidos`} aria-label={[medidor.etiqueta, medidor.aviso].filter(Boolean).join(", ")} data-testid="cocina-inicio" className="card flex items-center gap-3 px-3.5 py-2.5 text-foreground min-[861px]:hidden">
          <Comandera abiertos={medidor.abiertos} capacidad={medidor.capacidad} />
          <span className="text-sm font-semibold">
            {medidor.titulo} {medidor.texto}
          </span>
          {medidor.aviso ? <span className="ml-auto text-xs font-semibold text-warning">{medidor.aviso}</span> : null}
        </Link>
      ) : null}
      <Rejilla cols="g21">
        <Pila className="max-[1180px]:contents">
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
            ) : cola.fase === "cargando" || conversaciones.fase === "cargando" || transferencias.fase === "cargando" ? (
              <EstadoCargando lineas={3} etiqueta={t("restaurantes.resumen.cargandoCorto")} />
            ) : sabeTodo ? (
              <EstadoVacio imagen="campana" titulo={t("restaurantes.resumen.staff.nada")} mensaje={t("restaurantes.resumen.staff.nadaMensaje")} />
            ) : (
              <p className="muted">{t("restaurantes.resumen.atencion.sinDato")}</p>
            )}
          </Tarjeta>
        </Pila>

        <Pila className="max-[1180px]:contents">
          <Tarjeta className="max-[1180px]:order-3" titulo={t("restaurantes.resumen.staff.quienSale")}>
            {conLectura(viajes, (v) => {
              if (v.repartidores.length === 0) return <p className="muted">{t("restaurantes.resumen.staff.sinRepartidores")}</p>;
              const motos = v.repartidores.map((r) => ({ id: r.id, nombre: r.nombre, pedidos: r.activos, enTurno: r.disponible, texto: r.activos > 0 ? t("restaurantes.resumen.staff.motoLleva", { count: r.activos, n: formatInt(r.activos) }) : t("restaurantes.resumen.staff.motoLibre") }));
              // Quien salió de turno pero todavía trae pedidos sigue a la vista.
              const aLaVista = motos.filter((m) => m.enTurno || m.pedidos > 0);
              const fuera = motos.filter((m) => !m.enTurno && m.pedidos === 0).map((m) => ({ ...m, texto: t("restaurantes.resumen.staff.fueraDeTurno") }));
              const viajesTo = `${base}/operacion/viajes`;
              return (
                <>
                  {aLaVista.length > 0 ? <MotosTurno motos={aLaVista} to={viajesTo} etiqueta={t("restaurantes.resumen.staff.quienSale")} /> : <p className="muted">{t("restaurantes.resumen.staff.nadieEnTurno")}</p>}
                  {fuera.length > 0 ? (
                    <Plegado titulo={t("restaurantes.resumen.staff.fueraDeTurno")} cuenta={fuera.length}>
                      <MotosTurno motos={fuera} to={viajesTo} etiqueta={t("restaurantes.resumen.staff.fueraDeTurno")} />
                    </Plegado>
                  ) : null}
                </>
              );
            })}
          </Tarjeta>
        </Pila>
      </Rejilla>
    </PageContainer>
  );
}
