// Promociones (Fase 11) — hallazgo de auditoría (severidad ALTA, "Promociones/
// códigos de descuento (Fase 11) sin UI"): admin-promotions.ts ya implementaba
// GET/POST .../admin/promotions y PATCH .../admin/promotions/:promotionId con
// validación completa (código, tipo, vigencia, días/horas, maxUses, isActive)
// desde Fase 11, pero ningún panel los llamaba todavía. Esta página cierra ese
// hueco: crear un código (con tipo/valor, vigencia y tope de usos opcionales),
// listar los existentes con su uso real, editar vigencia/activo. Sin gate de rol
// del lado del cliente — a diferencia de Staff.tsx, MANAGER_ROLES (owner/admin/
// staff) es el mismo trío amplio que ya puede entrar a este panel por
// RestaurantesShell, así que no hay un "reservado a" real que mostrar (el
// servidor sigue siendo el enforcement — 403 si algún día cambia).
//
// Presentación real desde esta ronda: los dos formularios (crear un código nuevo y
// editar la vigencia de uno existente) pasan a <FormDialog> — el shell de
// modal ya existente en apps/web/src/components — y la lista a `Card`/`Badge`/
// `Button` de `@atiende/ui`. Los campos, la validación de cliente, los payloads
// enviados y las llamadas al backend son EXACTAMENTE los mismos que antes: lo único
// que cambia es que los formularios ya no viven siempre abiertos en la página.
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Button, Callout, Checkbox, EstadoCargando, EstadoError, EstadoVacio, FormDialog, FormField, FotoPlatillo, Input, Label, PageContainer, PageHeader, Plegado, Progreso, Selector, StatusBadge, Tarjeta, cn, formatMoney, useT, horaReloj, DialogClose } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { Cupon as DibujoCupon } from "@atiende/ui/plan/Cupon";
import { comun } from "@atiende/ui/i18n/comun";
import { restaurantesPromociones } from "@atiende/ui/i18n/restaurantes/promociones";
import { restaurantesReglas } from "@atiende/ui/i18n/restaurantes/reglas";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { fechaCortaEsMx } from "../../../lib/formato-fecha.ts";
import { NOMBRES_DIAS } from "../lib/modelo-pm-client.ts";
import { CalendarRange } from "lucide-react";
import { Plus } from "@atiende/ui/iconos";
import {
  createPromotion,
  fetchPromotions,
  setPromotionActive,
  updatePromotion,
} from "../lib/promotions-client.ts";
import type { Promotion, PromotionCanal, PromotionType } from "../lib/promotions-client.ts";
import { fetchProducts } from "../lib/catalog-client.ts";
import type { Product } from "../lib/catalog-client.ts";
import { puedeEn } from "../lib/permisos.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

/** Dom..Sáb en el idioma activo (mismas etiquetas que el horario de la sucursal). */
const DAY_LABELS: readonly string[] = NOMBRES_DIAS;

/** Encabezado de un grupo de campos dentro del formulario. */
function GrupoCampos({ titulo }: { readonly titulo: string }) {
  return <h3 className="sec-t sm:col-span-2">{titulo}</h3>;
}

/** Vigencia en palabras: «del 1/12 al 31/12», «hasta el 31/12» o «sin fechas límite». */
function textoVigencia(t: Traductor, inicio: string | null, fin: string | null): string {
  const f = (iso: string): string => fechaCortaEsMx(new Date(iso));
  if (inicio && fin) return t("restaurantes.promociones.vig.entre", { desde: f(inicio), hasta: f(fin) });
  if (inicio) return t("restaurantes.promociones.vig.desde", { desde: f(inicio) });
  return fin ? t("restaurantes.promociones.vig.hasta", { hasta: f(fin) }) : t("restaurantes.promociones.vig.siempre");
}

/** Segun sus fechas: una vencida o que aun no empieza no se aplica aunque este activa. */
function etapaDe(p: Pick<Promotion, "startsAt" | "endsAt">): "vencida" | "futura" | "vigente" {
  const ahora = Date.now();
  if (p.endsAt && Date.parse(p.endsAt) < ahora) return "vencida";
  return p.startsAt && Date.parse(p.startsAt) > ahora ? "futura" : "vigente";
}

function formatValue(t: Traductor, type: PromotionType, value: number): string {
  if (type === "bogo") return t("restaurantes.promociones.valor.bogo");
  if (type === "cortesia") return t("restaurantes.promociones.valor.cortesia");
  return type === "percentage" ? t("restaurantes.promociones.valor.porcentaje", { valor: value }) : t("restaurantes.promociones.valor.fijo", { valor: formatMoney(value) });
}

/** Lo que descuenta, en corto, para el talón: «10 %», «$50.00», «2x1». */
function valorCorto(t: Traductor, type: PromotionType, value: number): string {
  if (type === "bogo") return t("restaurantes.promociones.valor.bogo");
  if (type === "cortesia") return t("restaurantes.promociones.talon.cortesia");
  return type === "percentage" ? `${value} %` : `$${formatMoney(value)}`;
}

// BUG REAL corregido aquí (revisión de PR #170): `dateInputToIso` construye el
// instante con el constructor LOCAL de `Date` (`new Date("YYYY-MM-DDTHH:mm:ss")`,
// sin sufijo de zona) -- el mismo criterio que "medianoche/23:59:59 local" del
// resto del panel. La ida y vuelta con `formatDateInput` DEBE ser simétrica: leer
// el ISO guardado con `.slice(0, 10)` toma el día UTC, no el día local, así que en
// cualquier zona con offset negativo (América completa, incluida
// America/Mexico_City) el modal "Editar vigencia" precargaba el día SIGUIENTE al
// real. Cada "Guardar" sin tocar nada volvía a convertir esa fecha corrida a ISO
// y corría `endsAt` un día más -- el descuento quedaba vigente días extra en cada
// edición. El fix es leer el ISO con los getters LOCALES de `Date` (mismos que usa
// el constructor de `dateInputToIso` al escribir), nunca con `.slice`.
function formatDateInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateInputToIso(value: string, endOfDay: boolean): string | null {
  if (!value) return null;
  return new Date(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}`).toISOString();
}

/** `YYYY-MM-DD` de los dos campos; con uno vacio no hay orden que revisar. */
const fechasAlReves = (desde: string, hasta: string): boolean => desde !== "" && hasta !== "" && hasta < desde;

const GRUPOS = ["vigentes", "programadas", "desactivadas", "terminadas"] as const;
type Grupo = (typeof GRUPOS)[number];

/** Terminada manda sobre todo; una desactivada no corre aunque sus fechas digan que si. */
function grupoDe(p: Promotion): Grupo {
  const etapa = etapaDe(p);
  if (etapa === "vencida") return "terminadas";
  if (!p.isActive) return "desactivadas";
  return etapa === "futura" ? "programadas" : "vigentes";
}

/** De lunes a domingo; el dato usa 0 = domingo (mismo indice que NOMBRES_DIAS). */
const SEMANA = [1, 2, 3, 4, 5, 6, 0] as const;

/** La semana en letras: en tinta los dias en que corre. El lector oye sus nombres completos. */
function Semana({ dias }: { readonly dias: readonly number[] }) {
  return (
    <span className="inline-flex gap-1" data-testid="promocion-semana">
      <span className="sr-only">{SEMANA.filter((d) => dias.includes(d)).map((d) => DAY_LABELS[d]).join(", ")}</span>
      {SEMANA.map((d) => (
        <span key={d} aria-hidden="true" data-corre={dias.includes(d) ? "1" : "0"} className={cn("inline-flex size-7 items-center justify-center rounded-full text-xs", dias.includes(d) ? "bg-primary/10 font-bold text-foreground" : "text-muted-foreground line-through decoration-1")}>
          {DAY_LABELS[d]?.charAt(0)}
        </span>
      ))}
    </span>
  );
}

/** Un cupon: que descuenta, cuando corre, cuanto se ha usado y sus dos acciones. */
function Cupon({ p, products, cambiando, onFechas, onActivar }: { readonly p: Promotion; readonly products: readonly Product[] | null; readonly cambiando: boolean; readonly onFechas: () => void; readonly onActivar: () => void }) {
  const t = useT(restaurantesPromociones);
  const etapa = etapaDe(p);
  // Foto real del catalogo, solo donde la promocion es de un producto (2x1 y cortesia).
  const deProductos = p.type === "bogo" || p.type === "cortesia" ? (products ?? []).filter((x) => p.productIds?.includes(x.id)) : [];
  const conFoto = deProductos.filter((x) => x.imageUrl).slice(0, 3);
  const dias = p.daysOfWeek ?? [];
  const apagado = etapa === "vencida" || !p.isActive;
  return (
    <div data-testid="cupon" data-grupo={grupoDe(p)}>
      <DibujoCupon valor={valorCorto(t, p.type, p.value)} codigo={p.code} apagado={apagado}>
        <div className="flex h-full flex-col gap-3 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-ui font-semibold text-foreground">{p.name}</h3>
              <p className="text-xs text-muted-foreground">
                {formatValue(t, p.type, p.value)}
                {p.minOrderTotal !== null ? t("restaurantes.promociones.pedidoMin", { monto: formatMoney(p.minOrderTotal) }) : ""}
              </p>
              {deProductos.length > 0 && <p className="text-xs text-muted-foreground">{deProductos.map((x) => x.name).join(", ")}</p>}
            </div>
            {conFoto.length > 0 && (
              <span className="flex shrink-0 gap-1.5">
                {conFoto.map((x) => (
                  <FotoPlatillo key={x.id} src={x.imageUrl} tamano={56} />
                ))}
              </span>
            )}
          </div>
          {(p.autoApply || (p.channels && p.channels.length === 1) || !p.isActive || etapa !== "vigente") && (
            <div className="flex flex-wrap gap-1.5">
              {etapa !== "vigente" && (
                <StatusBadge tone={etapa === "vencida" ? "neutral" : "info"} dot={false}>
                  {t(etapa === "vencida" ? "restaurantes.promociones.vencida" : "restaurantes.promociones.porEmpezar")}
                </StatusBadge>
              )}
              {!p.isActive && (
                <StatusBadge tone="neutral" dot={false} className="text-muted-foreground">
                  {t("restaurantes.promociones.inactiva")}
                </StatusBadge>
              )}
              {p.autoApply && <StatusBadge tone="neutral" dot={false}>{t("restaurantes.promociones.automatica")}</StatusBadge>}
              {p.channels && p.channels.length === 1 && <StatusBadge tone="neutral" dot={false}>{p.channels.map((c) => t(c === "recoger" ? "restaurantes.promociones.soloRecoger" : "restaurantes.promociones.soloDomicilio")).join(" / ")}</StatusBadge>}
            </div>
          )}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ui text-foreground">
              {dias.length > 0 && dias.length < 7 ? <Semana dias={dias} /> : <span>{t("restaurantes.promociones.todosLosDias")}</span>}
              {p.startTime && p.endTime ? <span className="tabular-nums">{`${horaReloj(p.startTime)} – ${horaReloj(p.endTime)}`}</span> : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {etapa === "vencida"
                ? t("restaurantes.promociones.vencio", { fecha: fechaCortaEsMx(new Date(p.endsAt!)) })
                : t(etapa === "futura" ? "restaurantes.promociones.vigenciaFutura" : "restaurantes.promociones.vigencia", { rango: textoVigencia(t, p.startsAt, p.endsAt) })}
            </p>
          </div>
          <div className="mt-auto space-y-3">
            {p.maxUses !== null ? (
              <div className="space-y-1" data-testid="promocion-usos">
                <p className="text-xs tabular-nums text-foreground">{t("restaurantes.promociones.usosDe", { usos: p.timesUsed, max: p.maxUses })}</p>
                <Progreso valor={p.maxUses > 0 ? (p.timesUsed / p.maxUses) * 100 : 0} etiqueta={t("restaurantes.promociones.usosDe", { usos: p.timesUsed, max: p.maxUses })} />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground" data-testid="promocion-usos">{t("restaurantes.promociones.usos", { count: p.timesUsed })}</p>
            )}
            {p.maxUsesPerCustomer != null ? <p className="text-xs text-muted-foreground" data-testid="promocion-por-cliente">{t("restaurantes.promociones.porCliente", { count: p.maxUsesPerCustomer })}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onFechas}>
                <CalendarRange />
                {t("restaurantes.promociones.editarVigencia")}
              </Button>
              <Button type="button" variant={p.isActive ? "ghost" : "outline"} size="sm" onClick={onActivar} loading={cambiando}>
                {t(p.isActive ? "restaurantes.promociones.desactivar" : "restaurantes.promociones.activar")}
              </Button>
            </div>
          </div>
        </div>
      </DibujoCupon>
    </div>
  );
}

/** El cupón que se va llenando mientras se escribe la promoción. Solo lo que ya está en el formulario. */
function CuponEnCurso({ form }: { readonly form: FormState }) {
  const t = useT(restaurantesPromociones);
  const valor = Number(form.value);
  const sinValor = form.type !== "bogo" && form.type !== "cortesia" && !(form.value.trim() !== "" && Number.isFinite(valor) && valor > 0);
  const inicio = dateInputToIso(form.startsAt, false);
  const fin = dateInputToIso(form.endsAt, true);
  return (
    <DibujoCupon dePie apagado={sinValor} valor={sinValor ? "—" : valorCorto(t, form.type, valor)} codigo={form.code.trim() || t("restaurantes.promociones.codigo")}>
      <div className="space-y-1.5 p-3 text-xs text-muted-foreground" data-testid="cupon-en-curso">
        <p className="m-0 truncate text-ui font-semibold text-foreground">{form.name.trim() || t("restaurantes.promociones.nombreStaff")}</p>
        <p className="m-0">{form.days.length === 0 || form.days.length === 7 ? t("restaurantes.promociones.todosLosDias") : SEMANA.filter((d) => form.days.includes(d)).map((d) => DAY_LABELS[d]).join(", ")}</p>
        <p className="m-0">{t("restaurantes.promociones.vigencia", { rango: textoVigencia(t, inicio, fin) })}</p>
        {form.maxUses.trim() !== "" ? <p className="m-0">{t("restaurantes.promociones.usosDe", { usos: 0, max: form.maxUses.trim() })}</p> : null}
      </div>
    </DibujoCupon>
  );
}

interface FormState {
  readonly code: string;
  readonly name: string;
  readonly type: PromotionType;
  readonly value: string;
  readonly minOrderTotal: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly maxUses: string;
  readonly maxPorCliente: string;
  /** "" = todos los canales. */
  readonly canal: "" | PromotionCanal;
  readonly autoApply: boolean;
  readonly days: readonly number[];
  readonly productIds: readonly string[];
  readonly courtesyProductIds: readonly string[];
  readonly courtesyQuantity: string;
}

const EMPTY_FORM: FormState = {
  code: "",
  name: "",
  type: "percentage",
  value: "",
  minOrderTotal: "",
  startsAt: "",
  endsAt: "",
  maxUses: "",
  maxPorCliente: "",
  canal: "",
  autoApply: false,
  days: [],
  productIds: [],
  courtesyProductIds: [],
  courtesyQuantity: "2",
};

/** Ids elegidos tras marcar/desmarcar uno: se conserva el orden del catalogo (el mismo que daba una seleccion multiple nativa). */
function alternarProducto(elegidos: readonly string[], id: string, marcado: boolean, catalogo: readonly Product[] | null): string[] {
  const set = new Set(elegidos);
  if (marcado) set.add(id);
  else set.delete(id);
  const ordenados = (catalogo ?? []).filter((p) => set.has(p.id)).map((p) => p.id);
  return ordenados.length === set.size ? ordenados : [...set];
}

/** Error de un dato del formulario, junto al boton y siempre a la vista. Sin «Reintentar»: se corrige y se vuelve a enviar. */
function AvisoFormulario({ titulo, mensaje }: { readonly titulo: string; readonly mensaje: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mensaje) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [mensaje]);
  if (!mensaje) return null;
  return (
    <div ref={ref} className="sm:col-span-2">
      <Callout tone="danger" role="alert" titulo={titulo}>
        {mensaje}
      </Callout>
    </div>
  );
}

/** PL-23: las promociones son de owner/admin. Un staff que llega por URL ve un estado honesto en vez de un 403 del servidor. */
export function PromocionesPage(ctx: RestaurantesShellContext) {
  const t = useT(restaurantesPromociones);
  if (!puedeEn(ctx.role, "promociones.ver")) {
    return (
      <PageContainer padding="none">
        <PageHeader titulo={t("restaurantes.promociones.titulo")} />
        <SinPermiso titulo={t("restaurantes.promociones.sinAcceso")} mensaje={t("restaurantes.promociones.soloDueno")} />
      </PageContainer>
    );
  }
  return <PromocionesContenido {...ctx} />;
}

function PromocionesContenido({ apiBaseUrl, token, propertyId }: RestaurantesShellContext) {
  const t = useT(comun, restaurantesPromociones, restaurantesReglas);
  const [promotions, setPromotions] = useState<readonly Promotion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Los errores de crear/editar se pintan DENTRO de su dialogo (QA-restaurantes-R1-botones-17): el estado de la pagina queda
  // detras del overlay y el boton parecia muerto.
  const [errorCrear, setErrorCrear] = useState<string | null>(null);
  const [errorEdicion, setErrorEdicion] = useState<string | null>(null);

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  // Solo controla si el <FormDialog> de alta está abierto — el formulario
  // y su validación son los mismos de siempre.
  const [modalCrearAbierto, setModalCrearAbierto] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStartsAt, setEditStartsAt] = useState("");
  const [editEndsAt, setEditEndsAt] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Catalogo para elegir productos del 2x1 / combo de cortesia. Si falla, el formulario sigue sirviendo para
  // los demas tipos y avisa por que no hay lista.
  const [products, setProducts] = useState<readonly Product[] | null>(null);
  const [productsError, setProductsError] = useState<string | null>(null);
  useEffect(() => {
    fetchProducts(fetch, apiBaseUrl, token, propertyId).then(setProducts, (err) => setProductsError(err instanceof Error ? err.message : t("restaurantes.promociones.error.catalogo")));
  }, [apiBaseUrl, token, propertyId]);

  async function load() {
    setError(null);
    try {
      setPromotions(await fetchPromotions(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.promociones.error.cargar"));
    }
  }

  useEffect(() => {
    void load();
  }, [apiBaseUrl, token, propertyId]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const sinValor = form.type === "bogo" || form.type === "cortesia";
    const value = sinValor ? 1 : Number(form.value);
    // QA-restaurantes-R2-botones-07: cada rechazo local explica por que no se creo (antes el boton parecia muerto).
    if (!form.code.trim() || !form.name.trim()) {
      setErrorCrear(t("restaurantes.promociones.error.codigoNombre"));
      return;
    }
    if (!Number.isFinite(value) || value <= 0 || (form.type === "percentage" && value > 100)) {
      setErrorCrear(t(form.type === "percentage" ? "restaurantes.promociones.error.valorPct" : "restaurantes.promociones.error.valor"));
      return;
    }
    if (fechasAlReves(form.startsAt, form.endsAt)) {
      setErrorCrear(t("restaurantes.promociones.error.fechas"));
      return;
    }
    // Mismas reglas que el servidor (que re-valida): automatica exige canal; cortesia exige listas y cantidad.
    if (form.autoApply && form.canal === "") {
      setErrorCrear(t("restaurantes.promociones.error.canal"));
      return;
    }
    if (form.type === "cortesia" && (form.productIds.length === 0 || form.courtesyProductIds.length === 0 || !(Number(form.courtesyQuantity) >= 1))) {
      setErrorCrear(t("restaurantes.promociones.error.cortesia"));
      return;
    }
    setCreating(true);
    setErrorCrear(null);
    try {
      const minOrderTotal = form.minOrderTotal.trim() === "" ? undefined : Number(form.minOrderTotal);
      const maxUses = form.maxUses.trim() === "" ? undefined : Number(form.maxUses);
      await createPromotion(fetch, apiBaseUrl, token, propertyId, {
        code: form.code.trim(),
        name: form.name.trim(),
        type: form.type,
        value,
        ...(minOrderTotal !== undefined ? { minOrderTotal } : {}),
        ...(maxUses !== undefined ? { maxUses } : {}),
        ...(!form.autoApply && form.maxPorCliente.trim() !== "" ? { maxUsesPerCustomer: Number(form.maxPorCliente) } : {}),
        startsAt: dateInputToIso(form.startsAt, false),
        endsAt: dateInputToIso(form.endsAt, true),
        ...(form.canal !== "" ? { channels: [form.canal] } : {}),
        ...(form.autoApply ? { autoApply: true } : {}),
        ...(form.days.length > 0 ? { daysOfWeek: form.days } : {}),
        ...((form.type === "bogo" || form.type === "cortesia") && form.productIds.length > 0 ? { productIds: form.productIds } : {}),
        ...(form.type === "cortesia" ? { courtesyProductIds: form.courtesyProductIds, courtesyQuantity: Number(form.courtesyQuantity) } : {}),
      });
      setForm(EMPTY_FORM);
      setModalCrearAbierto(false);
      await load();
    } catch (err) {
      setErrorCrear(err instanceof Error ? err.message : t("restaurantes.promociones.error.crear"));
    } finally {
      setCreating(false);
    }
  }

  function startEdit(p: Promotion) {
    setErrorEdicion(null);
    setEditingId(p.id);
    setEditStartsAt(formatDateInput(p.startsAt));
    setEditEndsAt(formatDateInput(p.endsAt));
  }

  async function handleSaveEdit(promotionId: string) {
    if (fechasAlReves(editStartsAt, editEndsAt)) {
      setErrorEdicion(t("restaurantes.promociones.error.fechas"));
      return;
    }
    setSavingEdit(true);
    setErrorEdicion(null);
    try {
      await updatePromotion(fetch, apiBaseUrl, token, propertyId, promotionId, {
        startsAt: dateInputToIso(editStartsAt, false),
        endsAt: dateInputToIso(editEndsAt, true),
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setErrorEdicion(err instanceof Error ? err.message : t("restaurantes.promociones.error.vigencia"));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleActive(p: Promotion) {
    setTogglingId(p.id);
    setError(null);
    try {
      await setPromotionActive(fetch, apiBaseUrl, token, propertyId, p.id, !p.isActive);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.promociones.error.estado"));
    } finally {
      setTogglingId(null);
    }
  }

  const promocionEnEdicion = promotions?.find((p) => p.id === editingId) ?? null;

  return (
    <PageContainer padding="none">
      <PageHeader
        titulo={t("restaurantes.promociones.titulo")}
        acciones={
          <Button
            type="button"
            onClick={() => {
              setErrorCrear(null);
              setModalCrearAbierto(true);
            }}
          >
            <Plus />
            {t("restaurantes.promociones.crearNuevo")}
          </Button>
        }
      />

      {error && <EstadoError mensaje={error} onReintentar={() => void load()} />}

      {!promotions && !error && <EstadoCargando etiqueta={t("restaurantes.promociones.cargando")} />}
      {promotions && promotions.length === 0 && <EstadoVacio imagen="promocion" titulo={t("restaurantes.promociones.sinPromociones")} mensaje={t("restaurantes.promociones.vacio")} />}
      {promotions &&
        GRUPOS.map((g) => {
          const delGrupo = promotions.filter((p) => grupoDe(p) === g);
          if (delGrupo.length === 0) return null;
          const cupones = (
            <div className={promotions.length === 1 ? "grid g21" : "grid g3"}>
              {delGrupo.map((p) => (
                <Cupon key={p.id} p={p} products={products} cambiando={togglingId === p.id} onFechas={() => startEdit(p)} onActivar={() => void handleToggleActive(p)} />
              ))}
            </div>
          );
          // Lo terminado ya no pide nada: queda a un toque.
          if (g === "terminadas") {
            return (
              <Tarjeta key={g} variante="flush" etiqueta={t("restaurantes.promociones.grupo.terminadas")}>
                <div data-testid="promociones-terminadas">
                  <Plegado titulo={t("restaurantes.promociones.grupo.terminadas")} cuenta={delGrupo.length}>
                    {cupones}
                  </Plegado>
                </div>
              </Tarjeta>
            );
          }
          return (
            <section key={g} aria-labelledby={`promociones-${g}`} className="flex flex-col gap-2" data-testid={`promociones-${g}`}>
              <h2 id={`promociones-${g}`} className="sec-t">
                {t(`restaurantes.promociones.grupo.${g}`)} <span className="font-normal text-muted-foreground">({delGrupo.length})</span>
              </h2>
              {/* Una sola promocion no se queda en un tercio de la pantalla. */}
              {cupones}
            </section>
          );
        })}

      <FormDialog
        open={modalCrearAbierto}
        onOpenChange={setModalCrearAbierto}
        titulo={t("restaurantes.promociones.crearNuevo")}
        subtitulo={t("restaurantes.promociones.crearSub")}
        contexto={<CuponEnCurso form={form} />}
        anchoClase="max-w-3xl"
        footer={
          <>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={creating}>
                {t("comun.cancelar")}
              </Button>
            </DialogClose>
            <Button type="submit" form="restaurantes-promocion-nueva" loading={creating}>
              {t("restaurantes.promociones.crearCodigo")}
            </Button>
          </>
        }
      >
        <form id="restaurantes-promocion-nueva" onSubmit={handleCreate} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <GrupoCampos titulo={t("restaurantes.promociones.grupo.descuento")} />
          <FormField label={t("restaurantes.promociones.codigo")}>
            <Input
              id="promocion-codigo"
              type="text"
              placeholder={t("restaurantes.promociones.codigoPh")}
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              required
            />
          </FormField>
          <FormField label={t("restaurantes.promociones.nombreStaff")}>
            <Input
              id="promocion-nombre"
              type="text"
              placeholder={t("restaurantes.promociones.nombreStaffPh")}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              required
            />
          </FormField>
          <FormField label={t("restaurantes.promociones.tipo")}>
            <Selector
              id="promocion-tipo"
              value={form.type}
              onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as PromotionType }))}
            >
              <option value="percentage">{t("restaurantes.promociones.tipo.porcentaje")}</option>
              <option value="fixed">{t("restaurantes.promociones.tipo.fijo")}</option>
              <option value="bogo">{t("restaurantes.promociones.valor.bogo")}</option>
              <option value="cortesia">{t("restaurantes.promociones.valor.cortesia")}</option>
            </Selector>
          </FormField>
          {form.type !== "bogo" && form.type !== "cortesia" && (
            <FormField label={t("restaurantes.promociones.valor")}>
              <Input
                id="promocion-valor"
                type="number"
                min="0"
                step="0.01"
                placeholder={t(form.type === "percentage" ? "restaurantes.promociones.valorPctPh" : "restaurantes.promociones.valorFijoPh")}
                value={form.value}
                onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))}
                required
              />
            </FormField>
          )}
          <GrupoCampos titulo={t("restaurantes.promociones.grupo.aplica")} />
          <FormField label={t("restaurantes.promociones.canal")}>
            <Selector id="promocion-canal" value={form.canal} onChange={(e) => setForm((f) => ({ ...f, canal: e.target.value as "" | PromotionCanal }))}>
              <option value="">{t("restaurantes.promociones.todosCanales")}</option>
              <option value="recoger">{t("restaurantes.promociones.soloRecoger")}</option>
              <option value="domicilio">{t("restaurantes.promociones.soloDomicilio")}</option>
            </Selector>
          </FormField>
          <Checkbox
            id="promocion-auto"
            checked={form.autoApply}
            onChange={(e) => setForm((f) => ({ ...f, autoApply: e.target.checked }))}
            label={t("restaurantes.promociones.autoAplicar")}
            wrapperClassName="sm:col-span-2"
          />
          <fieldset className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <legend className="text-xs text-muted-foreground">{t("restaurantes.promociones.dias")}</legend>
            {DAY_LABELS.map((label, d) => (
              <Checkbox
                key={d}
                data-testid={`promocion-dia-${d}`}
                label={label}
                wrapperClassName="text-xs"
                checked={form.days.includes(d)}
                onChange={(e) => setForm((f) => ({ ...f, days: e.target.checked ? [...f.days, d].sort() : f.days.filter((x) => x !== d) }))}
              />
            ))}
          </fieldset>
          {(form.type === "bogo" || form.type === "cortesia") && (
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label id="promocion-productos-etiqueta" className="text-xs text-muted-foreground">
                {t(form.type === "bogo" ? "restaurantes.promociones.productosBogo" : "restaurantes.promociones.productosDisparan")}
              </Label>
              <div id="promocion-productos" role="group" aria-labelledby="promocion-productos-etiqueta" className="flex max-h-48 flex-col gap-2 overflow-y-auto rounded-field border border-input p-3">
                {products?.map((pr) => (
                  <Checkbox
                    key={pr.id}
                    label={pr.name}
                    wrapperClassName="text-sm"
                    checked={form.productIds.includes(pr.id)}
                    onChange={(e) => setForm((f) => ({ ...f, productIds: alternarProducto(f.productIds, pr.id, e.target.checked, products) }))}
                  />
                ))}
              </div>
              {productsError && <p className="m-0 text-xs text-destructive">{t("restaurantes.promociones.error.catalogoDetalle", { detalle: productsError })}</p>}
            </div>
          )}
          {form.type === "cortesia" && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label id="promocion-cortesia-etiqueta" className="text-xs text-muted-foreground">
                  {t("restaurantes.promociones.productosCortesia")}
                </Label>
                <div id="promocion-cortesia" role="group" aria-labelledby="promocion-cortesia-etiqueta" className="flex max-h-48 flex-col gap-2 overflow-y-auto rounded-field border border-input p-3">
                  {products?.map((pr) => (
                    <Checkbox
                      key={pr.id}
                      label={pr.name}
                      wrapperClassName="text-sm"
                      checked={form.courtesyProductIds.includes(pr.id)}
                      onChange={(e) => setForm((f) => ({ ...f, courtesyProductIds: alternarProducto(f.courtesyProductIds, pr.id, e.target.checked, products) }))}
                    />
                  ))}
                </div>
              </div>
              <FormField label={t("restaurantes.promociones.piezasCortesia")}>
                <Input id="promocion-cortesia-cantidad" type="number" min="1" max="10" step="1" value={form.courtesyQuantity} onChange={(e) => setForm((f) => ({ ...f, courtesyQuantity: e.target.value }))} />
              </FormField>
            </>
          )}
          <GrupoCampos titulo={t("restaurantes.promociones.grupo.limites")} />
          <FormField label={t("restaurantes.promociones.pedidoMinimo")}>
            <Input
              id="promocion-minimo"
              type="number"
              min="0"
              step="0.01"
              placeholder={t("restaurantes.promociones.sinLimite")}
              value={form.minOrderTotal}
              onChange={(e) => setForm((f) => ({ ...f, minOrderTotal: e.target.value }))}
            />
          </FormField>
          <FormField label={t("restaurantes.promociones.topeUsos")}>
            <Input
              id="promocion-tope"
              type="number"
              min="1"
              step="1"
              placeholder={t("restaurantes.promociones.sinLimite")}
              value={form.maxUses}
              onChange={(e) => setForm((f) => ({ ...f, maxUses: e.target.value }))}
            />
          </FormField>
          {form.autoApply ? null : (
            <FormField label={t("restaurantes.promociones.topePorCliente")}>
              <Input
                id="promocion-tope-cliente"
                type="number"
                min="1"
                max="1000"
                step="1"
                placeholder={t("restaurantes.promociones.sinLimite")}
                value={form.maxPorCliente}
                onChange={(e) => setForm((f) => ({ ...f, maxPorCliente: e.target.value }))}
              />
            </FormField>
          )}
          <FormField label={t("restaurantes.promociones.vigenteDesde")}>
            {(p) => <CampoFecha {...p} id="promocion-desde" etiqueta={t("restaurantes.promociones.vigenteDesde")} valor={form.startsAt || null} borrable alCambiar={(dia) => setForm((f) => ({ ...f, startsAt: dia ?? "" }))} />}
          </FormField>
          <FormField label={t("restaurantes.promociones.vigenteHasta")}>
            {(p) => <CampoFecha {...p} id="promocion-hasta" etiqueta={t("restaurantes.promociones.vigenteHasta")} valor={form.endsAt || null} borrable alCambiar={(dia) => setForm((f) => ({ ...f, endsAt: dia ?? "" }))} />}
          </FormField>
          <AvisoFormulario titulo={t("restaurantes.promociones.error.crearCodigo")} mensaje={errorCrear} />
        </form>
      </FormDialog>

      <FormDialog
        open={editingId !== null}
        onOpenChange={(abierto) => !abierto && setEditingId(null)}
        titulo={t("restaurantes.promociones.editarVigencia")}
        subtitulo={promocionEnEdicion ? `${promocionEnEdicion.code} · ${promocionEnEdicion.name}` : undefined}
        anchoClase="max-w-2xl"
        guardando={savingEdit}
        textoBotonGuardar={t("restaurantes.promociones.guardar")}
        onGuardar={() => {
          if (editingId) void handleSaveEdit(editingId);
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t("restaurantes.promociones.vigenteDesde")}>
            {(p) => <CampoFecha {...p} id="promocion-edit-desde" etiqueta={t("restaurantes.promociones.vigenteDesde")} valor={editStartsAt || null} borrable alCambiar={(dia) => setEditStartsAt(dia ?? "")} />}
          </FormField>
          <FormField label={t("restaurantes.promociones.vigenteHasta")}>
            {(p) => <CampoFecha {...p} id="promocion-edit-hasta" etiqueta={t("restaurantes.promociones.vigenteHasta")} valor={editEndsAt || null} borrable alCambiar={(dia) => setEditEndsAt(dia ?? "")} />}
          </FormField>
          <AvisoFormulario titulo={t("restaurantes.promociones.error.vigenciaTitulo")} mensaje={errorEdicion} />
        </div>
      </FormDialog>
    </PageContainer>
  );
}
