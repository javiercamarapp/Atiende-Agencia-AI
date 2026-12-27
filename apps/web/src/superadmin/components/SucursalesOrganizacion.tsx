// Sucursales de una cuenta y alta asistida desde la plataforma: POST /superadmin/organizaciones/:id/propiedades (motivo de 20+ caracteres y código
// de verificación; el servidor lo exige). La sucursal nace inactiva y la activa el dueño. La lista sale de la misma lectura que «Equipo».
import { useCallback, useEffect, useState } from "react";
import { Plus, Store } from "lucide-react";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, EstadoCargando, EstadoError, FormDialogElegante, FormField, Input, NativeSelect, StatusBadge, Textarea, notify, useT } from "@atiende/ui";
import { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminFicha } from "@atiende/ui/i18n/superadmin/ficha";
import { MOTIVO_EQUIPO_MINIMO } from "../lib/equipo.ts";
import type { RespuestaEquipo } from "../lib/equipo.ts";
import { fetchConStepUp } from "../lib/stepup.ts";
import { ZONAS_HORARIAS_MX } from "../../lib/zonas-horarias.ts";

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly organizacionId: string;
}

export function SucursalesOrganizacion({ apiBaseUrl, token, organizacionId }: Props) {
  const t = useT(superadminFicha);
  const [sucursales, setSucursales] = useState<RespuestaEquipo["sucursales"] | "error" | null>(null);
  const [abierto, setAbierto] = useState(false);
  const base = `${apiBaseUrl.replace(/\/$/, "")}/superadmin/organizaciones/${encodeURIComponent(organizacionId)}`;

  const cargar = useCallback(async () => {
    try {
      const res = await fetchConStepUp(apiBaseUrl, token, `${base}/invitaciones`, { headers: { authorization: `Bearer ${token}` } });
      const cuerpo = res.ok ? ((await res.json()) as Partial<RespuestaEquipo>) : null;
      setSucursales(Array.isArray(cuerpo?.sucursales) ? cuerpo.sucursales : "error");
    } catch {
      setSucursales("error");
    }
  }, [apiBaseUrl, token, base]);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  return (
    <Card className="min-w-0" data-seccion="sucursales">
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <Store className="size-4" strokeWidth={1.75} aria-hidden="true" />
          {t("superadmin.ficha.sucursales.titulo")}
        </CardTitle>
        <Button type="button" size="sm" className="gap-1.5" onClick={() => setAbierto(true)}>
          <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          {t("superadmin.ficha.sucursales.agregar")}
        </Button>
      </CardHeader>
      <CardContent>
        {sucursales === null ? (
          <EstadoCargando etiqueta={t("superadmin.ficha.sucursales.cargando")} />
        ) : sucursales === "error" ? (
          <EstadoError compacto mensaje={t("superadmin.ficha.sucursales.error")} onReintentar={() => void cargar()} />
        ) : sucursales.length === 0 ? (
          <p className="text-ui text-muted-foreground">{t("superadmin.ficha.sucursales.vacio")}</p>
        ) : (
          <ul className="filas" aria-label={t("superadmin.ficha.sucursales.titulo")}>
            {sucursales.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-1.5 text-ui">
                <span className="min-w-0 truncate text-foreground">{s.nombre}</span>
                <StatusBadge tone={s.estado === "active" ? "success" : "neutral"}>{t(s.estado === "active" ? "superadmin.ficha.sucursales.activa" : "superadmin.ficha.sucursales.inactiva")}</StatusBadge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {abierto && (
        <AgregarSucursal
          apiBaseUrl={apiBaseUrl}
          token={token}
          url={`${base}/propiedades`}
          onCerrar={() => setAbierto(false)}
          onCreada={(nombre) => {
            setAbierto(false);
            notify.success(t("superadmin.ficha.sucursales.creada", { nombre }));
            void cargar();
          }}
        />
      )}
    </Card>
  );
}

function AgregarSucursal({ apiBaseUrl, token, url, onCerrar, onCreada }: { readonly apiBaseUrl: string; readonly token: string; readonly url: string; readonly onCerrar: () => void; readonly onCreada: (nombre: string) => void }) {
  const t = useT(comun, superadminFicha, restaurantesConfiguracion);
  const [nombre, setNombre] = useState("");
  const [zona, setZona] = useState<string>(ZONAS_HORARIAS_MX[0][0]);
  const [motivo, setMotivo] = useState("");
  const [mal, setMal] = useState<{ readonly nombre?: boolean; readonly motivo?: boolean }>({});
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar() {
    const limpio = nombre.trim();
    const revision = { nombre: limpio.length < 2 || limpio.length > 120, motivo: motivo.trim().length < MOTIVO_EQUIPO_MINIMO };
    setMal(revision);
    if (revision.nombre || revision.motivo) return void document.getElementById(revision.nombre ? "ficha-sucursal-nombre" : "ficha-sucursal-motivo")?.focus();
    setGuardando(true);
    setError(null);
    try {
      const res = await fetchConStepUp(apiBaseUrl, token, url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ nombre: limpio, zonaHoraria: zona, motivo: motivo.trim() }) });
      if (!res.ok) {
        const cuerpo = (await res.json().catch(() => null)) as { message?: string } | null;
        setError(cuerpo?.message ?? t("superadmin.ficha.error"));
        return;
      }
      onCreada(limpio);
    } catch {
      setError(t("superadmin.ficha.error"));
    } finally {
      setGuardando(false);
    }
  }

  const pie = (
    <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
      <Button type="button" variant="outline" onClick={onCerrar} disabled={guardando}>
        {t("comun.cancelar")}
      </Button>
      <Button type="submit" loading={guardando}>
        {t("superadmin.ficha.sucursales.crear")}
      </Button>
    </div>
  );
  return (
    <FormDialogElegante open onOpenChange={onCerrar} icono={Store} titulo={t("superadmin.ficha.sucursales.agregar")} subtitulo={t("superadmin.ficha.sucursales.subtitulo")} bloquearCierre={guardando} guardando={guardando} footer={pie} onGuardar={() => void guardar()}>
      {error && <Callout tone="danger">{error}</Callout>}
      <FormField label={t("superadmin.ficha.sucursales.nombre")} id="ficha-sucursal-nombre" error={mal.nombre ? t("superadmin.ficha.sucursales.nombreError") : undefined}>
        <Input value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} />
      </FormField>
      <FormField label={t("superadmin.ficha.sucursales.zona")} id="ficha-sucursal-zona">
        <NativeSelect value={zona} onChange={(e) => setZona(e.target.value)}>
          {ZONAS_HORARIAS_MX.map(([valor, clave]) => (
            <option key={valor} value={valor}>
              {t(clave)}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label={t("superadmin.ficha.sucursales.motivo")} id="ficha-sucursal-motivo" hint={t("superadmin.ficha.sucursales.motivoNota")} error={mal.motivo ? t("superadmin.ficha.sucursales.motivoError") : undefined}>
        <Textarea rows={3} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      </FormField>
    </FormDialogElegante>
  );
}
