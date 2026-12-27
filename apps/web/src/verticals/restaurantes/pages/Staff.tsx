// Staff (Fase 14) — hallazgo de auditoría (severidad ALTA, "Invitaciones de staff
// (Fase 10) sin ninguna UI: imposible dar de alta staff o repartidores desde el
// producto"): admin-staff.ts ya exponía POST/GET/DELETE .../admin/staff/invitaciones
// desde Fase 10, y GET .../admin/staff/repartidores desde Fase 12 (ver el comentario
// de cabecera de ese archivo), pero ningún panel los llamaba todavía. Esta página
// cierra ese hueco: crear una invitación, ver las pendientes y reenviarlas (el enlace
// viaja solo en el correo a la persona, nunca vuelve a quien invita), revocar una pendiente, y ver a los
// repartidores YA aceptados (reusa `fetchRepartidores`, Fase 12 — no se duplica ese
// listado). Gateada por `STAFF_INVITE_ROLES` (owner/admin) del lado del CLIENTE
// (cosmético, ver `RestaurantesShellContext.role`) — el servidor (admin-staff.ts) es
// SIEMPRE el enforcement real, con la jerarquía fina de `canInviteStaff` encima.
//
// Presentación (DS v2, PR-5): primitivos de `@atiende/ui` — `Card` para cada bloque y
// cada fila, `FormDialog`/`FormField`/`Input`/`Selector` para el alta (abierta desde el CTA de cabecera) y el rol
// de cada miembro, `Button` para invitar/revocar, `Badge` para el rol y `StatusBadge`
// para el estado de cada invitación, `useConfirm` para la baja y `PageContainer` como
// contenedor. Todos los gates de rol, fetches y payloads de abajo son los MISMOS.
import { useEffect, useState } from "react";
import { notify, Avatar, AvatarFallback, Button, Callout, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EstadoCargando, EstadoError, EstadoVacio, FormDialog, FormField, Input, Selector, PageContainer, PageHeader, Plegado, StatusBadge, statusTone, etiquetasTraducidas, useConfirm, useT } from "@atiende/ui";
import type { StatusTone } from "@atiende/ui";
import { restaurantesStaff } from "@atiende/ui/i18n/restaurantes/staff";
import { MoreHorizontal, Smartphone, UserMinus, UserPlus, UserRoundCog } from "lucide-react";
import {
  createStaffInvite,
  fetchOrgMembers,
  fetchRepartidores,
  fetchStaffInvites,
  guardarPerfilOperativo,
  removeStaffMember,
  resendStaffInvite,
  revokeStaffInvite,
  updateStaffRole,
} from "../lib/staff-client.ts";
import { fechaCortaHoraEsMx } from "../../../lib/formato-fecha.ts";
import type { SentStaffInvite, OrgMember, PerfilOperativo, RepartidorMember, StaffInvite, StaffVerticalRole } from "../lib/staff-client.ts";
import { PerfilRepartidorDialogo } from "../components/PerfilRepartidorDialogo.tsx";
import { TelefonoAccesoDialogo } from "../components/TelefonoAccesoDialogo.tsx";
import { fetchTelefonosAcceso } from "../lib/login-telefono-client.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const STAFF_INVITE_ROLES: ReadonlySet<string> = new Set(["owner", "admin"]);

// Etiquetas en el idioma activo (i18n): cada lectura traduce; en espanol, los textos de siempre.
const ROLE_LABELS: Readonly<Record<StaffVerticalRole, string>> = etiquetasTraducidas<StaffVerticalRole>(
  ["owner", "admin", "staff", "repartidor"],
  (r) => `restaurantes.staff.rol.${r}` as const,
  restaurantesStaff,
);
const ESTADO_INVITACION = etiquetasTraducidas<"pending" | "accepted" | "revoked" | "expired">(
  ["pending", "accepted", "revoked", "expired"],
  (s) => `restaurantes.staff.estado.${s}` as const,
  restaurantesStaff,
);

const ROLE_OPTIONS: readonly StaffVerticalRole[] = ["admin", "staff", "repartidor", "owner"];

/** Orden del directorio: de quien más puede a quien menos. */
const GRUPOS = ["owner", "admin", "staff", "repartidor"] as const;

/** «Lucía Xool» -> «LX»; un solo nombre, su primera letra. */
export function iniciales(nombre: string): string {
  const partes = nombre.trim().split(/\s+/).filter(Boolean);
  return `${partes[0]?.[0] ?? ""}${partes.length > 1 ? partes[partes.length - 1]![0] : ""}`.toUpperCase();
}

const INVITE_STATUS_TONE: Readonly<Record<string, StatusTone>> = {
  pending: "warning",
  accepted: "success",
  revoked: "danger",
  expired: "neutral",
};

function statusLabel(status: string): string {
  if (status === "pending" || status === "accepted" || status === "revoked" || status === "expired") return ESTADO_INVITACION[status];
  return status;
}

interface Persona {
  readonly id: string;
  readonly nombre: string;
  readonly correo: string;
  readonly rol: StaffVerticalRole;
  /** `null` = quien mira no administra al equipo (solo ve repartidores). */
  readonly miembro: OrgMember | null;
  readonly repartidor: RepartidorMember | null;
}

export function StaffPage({ apiBaseUrl, token, propertyId, role, staffEmail }: RestaurantesShellContext) {
  const t = useT(restaurantesStaff);
  const canManage = STAFF_INVITE_ROLES.has(role);
  const { confirmar, dialogo } = useConfirm();

  const [invites, setInvites] = useState<readonly StaffInvite[] | null>(null);
  const [repartidores, setRepartidores] = useState<readonly RepartidorMember[] | null>(null);
  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
  // restaurantes permite gestionar roles desde el producto"): verificado contra el
  // código real que ni siquiera restaurantes podía cambiar el rol de un staff YA
  // ACEPTADO — todo lo de arriba (invites/repartidores) solo cubre alta o lectura.
  const [members, setMembers] = useState<readonly OrgMember[] | null>(null);
  const [savingRoleId, setSavingRoleId] = useState<string | null>(null);
  // FASE 3 (producto) -- baja de un staff YA aceptado (ver removeStaffMember en
  // lib/staff-client.ts).
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [verticalRole, setVerticalRole] = useState<StaffVerticalRole>("staff");
  const [creating, setCreating] = useState(false);
  // El alta de staff vive en un FormDialog que abre el CTA de cabecera (UNI-C); su error se muestra DENTRO del diálogo
  // (el global `error` quedaría tapado por el modal) y el correo vacío se marca en el campo.
  const [dialogoInvitar, setDialogoInvitar] = useState(false);
  const [errorInvitar, setErrorInvitar] = useState<string | null>(null);
  const [errorCorreo, setErrorCorreo] = useState<string | null>(null);
  const [lastSent, setLastSent] = useState<{ readonly invite: SentStaffInvite; readonly reenvio: boolean } | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  // R-15: perfil operativo del repartidor (solo owner/admin; FormDialog con su propia carga y guardado).
  const [perfilDe, setPerfilDe] = useState<RepartidorMember | null>(null);
  // Celular de acceso (login del repartidor por WhatsApp): null = la base aun no lo soporta -> el control se oculta (nada de maquetas).
  const [telefonos, setTelefonos] = useState<ReadonlyMap<string, string> | null>(null);
  const [enPausa, setEnPausa] = useState<ReadonlySet<string>>(new Set());
  const [telefonoDe, setTelefonoDe] = useState<RepartidorMember | null>(null);

  async function cargarTelefonos() {
    if (!STAFF_INVITE_ROLES.has(role)) return; // el servidor lo rechaza (403)
    try {
      const filas = await fetchTelefonosAcceso(fetch, apiBaseUrl, token, propertyId);
      setTelefonos(new Map(filas.map((f) => [f.userId, f.telefonoEnmascarado])));
      setEnPausa(new Set(filas.filter((f) => f.enPausa === true).map((f) => f.userId)));
    } catch {
      setTelefonos(null);
    }
  }

  async function load() {
    setError(null);
    try {
      // `fetchRepartidores` está gateado por MANAGER_ROLES (owner/admin/staff, más
      // amplio) en el servidor -- se pide siempre. `fetchStaffInvites`/
      // `fetchOrgMembers` están gateados por STAFF_INVITE_ROLES (owner/admin, más
      // angosto) -- solo se piden cuando `canManage` ya lo anticipa, para no
      // disparar un 403 esperado en cada carga.
      setRepartidores(await fetchRepartidores(fetch, apiBaseUrl, token, propertyId));
      void cargarTelefonos();
      if (canManage) {
        setInvites(await fetchStaffInvites(fetch, apiBaseUrl, token, propertyId));
        setMembers(await fetchOrgMembers(fetch, apiBaseUrl, token, propertyId));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.staff.errorCargar"));
    }
  }

  async function handleRoleChange(member: OrgMember, nextRole: StaffVerticalRole) {
    const memberId = member.id;
    // Dar o quitar el control de la cuenta no se decide con un clic de mas en la lista.
    const deGestion = (r: string) => r === "owner" || r === "admin";
    if (deGestion(nextRole) || deGestion(member.verticalRole)) {
      const ok = await confirmar({
        titulo: t("restaurantes.staff.rolTitulo", { nombre: member.fullName, rol: ROLE_LABELS[nextRole] }),
        descripcion: t(nextRole === "owner" ? "restaurantes.staff.rolDescDueno" : nextRole === "admin" ? "restaurantes.staff.rolDescAdmin" : "restaurantes.staff.rolDescPierde"),
        tono: nextRole === "admin" ? "default" : "danger",
        confirmar: t("restaurantes.staff.rolConfirmar"),
      });
      if (!ok) return;
    }
    setSavingRoleId(memberId);
    try {
      const updated = await updateStaffRole(fetch, apiBaseUrl, token, propertyId, memberId, nextRole);
      setMembers((prev) => (prev ? prev.map((m) => (m.id === memberId ? updated : m)) : prev));
      // Quien pasa a personal de sucursal trae su propio perfil (encargado o cajero): se vuelve a pedir la lista.
      if (updated.verticalRole === "staff") setMembers(await fetchOrgMembers(fetch, apiBaseUrl, token, propertyId));
      notify.success(t("restaurantes.staff.rolOk", { nombre: member.fullName, rol: ROLE_LABELS[nextRole] }));
      // Entrar o salir de repartidor cambia tambien la lista de abajo.
      if (nextRole === "repartidor" || member.verticalRole === "repartidor") setRepartidores(await fetchRepartidores(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.staff.errorRol"));
    } finally {
      setSavingRoleId(null);
    }
  }

  // Encargado o cajero: la lista cambia solo cuando el servidor lo confirma.
  async function handlePerfil(member: OrgMember, perfil: PerfilOperativo) {
    setSavingRoleId(member.id);
    setError(null);
    try {
      await guardarPerfilOperativo(fetch, apiBaseUrl, token, propertyId, member.id, perfil);
      setMembers((prev) => (prev ? prev.map((m) => (m.id === member.id ? { ...m, perfilOperativo: perfil } : m)) : prev));
      notify.success(t("restaurantes.staff.perfil.ok", { nombre: member.fullName, perfil: t(`restaurantes.staff.perfil.${perfil}`) }));
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.staff.perfil.error"));
    } finally {
      setSavingRoleId(null);
    }
  }

  useEffect(() => {
    void load();
  }, [apiBaseUrl, token, propertyId, canManage]);

  // FASE 3 (producto) -- el servidor (admin-staff.ts::DELETE miembroItemPath) es
  // SIEMPRE el enforcement real (auto-baja/jerarquía/último owner) -- este
  // diálogo de confirmación es solo para evitar un clic accidental, nunca la única
  // barrera.
  async function handleRemove(member: OrgMember) {
    const ok = await confirmar({
      titulo: t("restaurantes.staff.bajaTitulo", { nombre: member.fullName }),
      descripcion: t("restaurantes.staff.bajaDesc"),
      tono: "danger",
      confirmar: t("restaurantes.staff.darDeBaja"),
    });
    if (!ok) return;
    setRemovingId(member.id);
    setError(null);
    try {
      await removeStaffMember(fetch, apiBaseUrl, token, propertyId, member.id);
      setMembers((prev) => (prev ? prev.filter((m) => m.id !== member.id) : prev));
      setRepartidores((prev) => (prev ? prev.filter((r) => r.id !== member.id) : prev));
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.staff.errorBaja"));
    } finally {
      setRemovingId(null);
    }
  }

  async function handleResend(invite: StaffInvite) {
    setResendingId(invite.id);
    try {
      setLastSent({ invite: await resendStaffInvite(fetch, apiBaseUrl, token, propertyId, invite.id), reenvio: true });
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.staff.errorReenviar"));
    } finally {
      setResendingId(null);
    }
  }

  function abrirInvitar() {
    setEmail("");
    setVerticalRole("staff");
    setErrorInvitar(null);
    setErrorCorreo(null);
    setDialogoInvitar(true);
  }

  async function handleCreate() {
    if (!email.trim()) {
      setErrorCorreo(t("restaurantes.staff.errorCorreo"));
      return;
    }
    setErrorCorreo(null);
    setCreating(true);
    setErrorInvitar(null);
    setError(null);
    setLastSent(null);
    try {
      const created = await createStaffInvite(fetch, apiBaseUrl, token, propertyId, { email: email.trim().toLowerCase(), verticalRole });
      setLastSent({ invite: created, reenvio: false });
      setEmail("");
      setDialogoInvitar(false);
      await load();
    } catch (err) {
      setErrorInvitar(err instanceof Error ? err.message : t("restaurantes.staff.errorInvitacion"));
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(invite: StaffInvite) {
    const ok = await confirmar({
      titulo: t("restaurantes.staff.revocarTitulo", { correo: invite.email }),
      descripcion: t("restaurantes.staff.revocarDesc"),
      tono: "danger",
      confirmar: t("restaurantes.staff.revocar"),
    });
    if (!ok) return;
    const inviteId = invite.id;
    setRevokingId(inviteId);
    setError(null);
    try {
      await revokeStaffInvite(fetch, apiBaseUrl, token, propertyId, inviteId);
      if (lastSent?.invite.id === inviteId) setLastSent(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.staff.errorRevocar"));
    } finally {
      setRevokingId(null);
    }
  }

  // Cada persona una sola vez: quien reparte trae en su mismo renglón el celular de acceso y su perfil.
  const deReparto = new Map((repartidores ?? []).map((r) => [r.id, r]));
  const listas = canManage ? members !== null && repartidores !== null : repartidores !== null;
  const personas: readonly Persona[] | null = listas
    ? [
        ...(members ?? []).map((m) => ({ id: m.id, nombre: m.fullName, correo: m.email, rol: m.verticalRole, miembro: m, repartidor: deReparto.get(m.id) ?? null })),
        ...(repartidores ?? []).filter((r) => !members?.some((m) => m.id === r.id)).map((r) => ({ id: r.id, nombre: r.fullName, correo: r.email, rol: "repartidor" as const, miembro: null, repartidor: r })),
      ]
    : null;

  function filaPersona({ id, nombre, correo, miembro: m, repartidor }: Persona) {
    const esUnoMismo = correo === staffEmail;
    return (
      <div key={id} className="fila">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9 shrink-0" aria-hidden="true">
            <AvatarFallback className="text-xs font-semibold">{iniciales(nombre || correo)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="li-t">{nombre}</p>
            <p className="mt-0.5 break-all text-xs text-muted-foreground">
              {correo}
              {esUnoMismo ? ` · ${t("restaurantes.staff.tu")}` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {repartidor && telefonos && (
            <Button type="button" variant="outline" size="sm" onClick={() => setTelefonoDe(repartidor)}>
              <Smartphone />
              {telefonos.has(id) ? t("restaurantes.staff.celularValor", { telefono: telefonos.get(id) ?? "" }) : t("restaurantes.staff.celularAcceso")}
            </Button>
          )}
          {repartidor && canManage && (
            <Button type="button" variant="outline" size="sm" onClick={() => setPerfilDe(repartidor)}>
              <UserRoundCog />
              {t("restaurantes.staff.perfil")}
            </Button>
          )}
          {m?.perfilOperativo && (
            <Selector
              aria-label={t("restaurantes.staff.perfil.de", { nombre })}
              value={m.perfilOperativo}
              disabled={savingRoleId === m.id}
              onChange={(e) => void handlePerfil(m, e.target.value as PerfilOperativo)}
              wrapperClassName="w-auto min-w-36"
            >
              <option value="encargado">{t("restaurantes.staff.perfil.encargado")}</option>
              <option value="cajero">{t("restaurantes.staff.perfil.cajero")}</option>
            </Selector>
          )}
          {m && (
            <Selector
              aria-label={t("restaurantes.staff.rolDe", { nombre })}
              value={m.verticalRole}
              disabled={savingRoleId === m.id}
              onChange={(e) => void handleRoleChange(m, e.target.value as StaffVerticalRole)}
              wrapperClassName="w-auto min-w-40"
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Selector>
          )}
          {/* Nadie se da de baja a sí mismo: en la fila propia no se ofrece (el hueco conserva la alineación). */}
          {m && esUnoMismo ? <span className="hidden w-7 md:block" aria-hidden="true" /> : null}
          {m && !esUnoMismo ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" loading={removingId === m.id} aria-label={t("restaurantes.staff.masDe", { nombre })}>
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void handleRemove(m)}>
                  <UserMinus aria-hidden="true" />
                  {t("restaurantes.staff.darDeBaja")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <PageContainer padding="none">
      <PageHeader
        titulo={t("restaurantes.staff.titulo")}
        acciones={
          canManage ? (
            <Button type="button" onClick={abrirInvitar}>
              <UserPlus />
              {t("restaurantes.staff.invitar")}
            </Button>
          ) : undefined
        }
      />

      {error && <EstadoError mensaje={error} onReintentar={() => void load()} />}

      {!canManage && (
        <Callout tone="info">{t("restaurantes.staff.soloLectura")}</Callout>
      )}

      {canManage && lastSent && (
        <Callout
          tone={lastSent.invite.correoEncolado ? "success" : "warning"}
          titulo={t(!lastSent.invite.correoEncolado ? "restaurantes.staff.correoNoEnviadoTitulo" : lastSent.reenvio ? "restaurantes.staff.invitacionReenviada" : "restaurantes.staff.invitacionCreada", { correo: lastSent.invite.email, rol: ROLE_LABELS[lastSent.invite.verticalRole] })}
        >
          {t(lastSent.invite.correoEncolado ? "restaurantes.staff.correoEnviado" : "restaurantes.staff.correoNoEnviado")}
        </Callout>
      )}

      {canManage && invites && invites.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="staff-pendientes">
          <h2 id="staff-pendientes" className="sec-t">{t("restaurantes.staff.pendientes")}</h2>
          <div className="card filas">
            {invites.map((inv) => (
              <div key={inv.id} className="fila">
                <div>
                  <p className="li-t">{inv.email}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>{ROLE_LABELS[inv.verticalRole]}</span>
                    <StatusBadge tone={statusTone(INVITE_STATUS_TONE, inv.status)}>{statusLabel(inv.status)}</StatusBadge>
                    <span>{t("restaurantes.staff.expira", { fecha: fechaCortaHoraEsMx(inv.expiresAt) })}</span>
                  </div>
                </div>
                {inv.puedeGestionar !== false && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" size="sm" aria-label={t("restaurantes.staff.reenviarA", { correo: inv.email })} onClick={() => void handleResend(inv)} loading={resendingId === inv.id}>
                      {t("restaurantes.staff.reenviar")}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleRevoke(inv)} loading={revokingId === inv.id}>
                      {t("restaurantes.staff.revocar")}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2" aria-labelledby="staff-directorio">
        <h2 id="staff-directorio" className="sec-t">{t(canManage ? "restaurantes.staff.activo" : "restaurantes.staff.repartidoresActivos")}</h2>
        {canManage && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.staff.activoAyuda")}</p>}
        {!personas && !error && <EstadoCargando etiqueta={t("restaurantes.staff.cargandoStaff")} />}
        {personas && personas.length === 0 && <EstadoVacio imagen="equipo" titulo={t("restaurantes.staff.titulo")} mensaje={t(canManage ? "restaurantes.staff.sinStaff" : "restaurantes.staff.sinRepartidores")} />}
        {personas && personas.length > 0 && (
          <div className="card overflow-hidden">
            {GRUPOS.map((g) => {
              const suyas = personas.filter((p) => p.rol === g);
              return suyas.length === 0 ? null : (
                <section key={g} aria-labelledby={`staff-grupo-${g}`} className="border-t border-border first:border-t-0">
                  {canManage && (
                    <h3 id={`staff-grupo-${g}`} className="bg-canvas px-[18px] py-2 text-xs font-semibold text-muted-foreground">
                      {t(g === "repartidor" ? "restaurantes.staff.repartidoresActivos" : `restaurantes.staff.grupo.${g}`)} · {suyas.length}
                    </h3>
                  )}
                  <div className="filas">{suyas.map(filaPersona)}</div>
                </section>
              );
            })}
          </div>
        )}
        {members?.some((m) => m.perfilOperativo) && (
          <div className="card px-[18px] py-1" data-testid="explica-perfiles">
            <Plegado titulo={t("restaurantes.staff.perfil.titulo")}>
              <div className="pb-2 text-sm text-muted-foreground">
                <p className="m-0">
                  <b className="text-foreground">{t("restaurantes.staff.perfil.encargado")}:</b> {t("restaurantes.staff.perfil.encargadoPuede")}
                </p>
                <p className="m-0 mt-1">
                  <b className="text-foreground">{t("restaurantes.staff.perfil.cajero")}:</b> {t("restaurantes.staff.perfil.cajeroPuede")}
                </p>
              </div>
            </Plegado>
          </div>
        )}
      </section>
      <FormDialog
        open={dialogoInvitar}
        onOpenChange={setDialogoInvitar}
        titulo={t("restaurantes.staff.invitarNuevo")}
        subtitulo={t("restaurantes.staff.invitarSub")}
        anchoClase="max-w-2xl"
        onGuardar={() => void handleCreate()}
        guardando={creating}
        textoBotonGuardar={t("restaurantes.staff.invitarBoton")}
        bloquearCierre={creating}
      >
        <div className="grid gap-3">
          {errorInvitar && <Callout tone="danger">{errorInvitar}</Callout>}
          <FormField label={t("restaurantes.staff.correo")} required error={errorCorreo}>
            <Input type="email" placeholder={t("restaurantes.staff.correoEjemplo")} value={email} onChange={(e) => setEmail(e.target.value)} />
          </FormField>
          <FormField label={t("restaurantes.staff.rol")} hint={t("restaurantes.staff.rolAyuda")}>

            <Selector value={verticalRole} onChange={(e) => setVerticalRole(e.target.value as StaffVerticalRole)}>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Selector>
          </FormField>
        </div>
      </FormDialog>
      {canManage && (
        <PerfilRepartidorDialogo
          open={perfilDe !== null}
          onOpenChange={(abierto) => {
            if (!abierto) setPerfilDe(null);
          }}
          repartidor={perfilDe}
          apiBaseUrl={apiBaseUrl}
          token={token}
          propertyId={propertyId}
          confirmar={confirmar}
        />
      )}
      {telefonos && (
        <TelefonoAccesoDialogo
          open={telefonoDe !== null}
          onOpenChange={(abierto) => {
            if (!abierto) setTelefonoDe(null);
          }}
          repartidor={telefonoDe}
          telefonoEnmascarado={telefonoDe ? (telefonos.get(telefonoDe.id) ?? null) : null}
          enPausa={telefonoDe !== null && enPausa.has(telefonoDe.id)}
          apiBaseUrl={apiBaseUrl}
          token={token}
          propertyId={propertyId}
          onCambio={() => void cargarTelefonos()}
        />
      )}
      {dialogo}
    </PageContainer>
  );
}
