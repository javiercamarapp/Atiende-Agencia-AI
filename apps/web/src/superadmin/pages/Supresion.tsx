// Lista de supresion de plataforma (SA-L-46): conteos por motivo y origen (SIN valores ni hashes) y
// "Agregar no contactar" (step-up MFA). Backend real: apps/api/src/routes/superadmin-supresion.ts
// (ver docs/SUPRESION.md). Base sin migrar: aviso honesto y sin controles que no funcionarian.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BellOff, UserX } from "lucide-react";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, EstadoCargando, EstadoError, EstadoVacio, FormDialog, FormField, Input, NativeSelect, PageContainer, localeActivo, useT } from "@atiende/ui";
import type { DataTableColumna, Traductor } from "@atiende/ui";
import { superadminSeguridad } from "@atiende/ui/i18n/superadmin/seguridad";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { paginacionSi } from "../lib/nombres-plataforma.ts";
import { CifraConsola } from "../components/CifraConsola.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { fetchConStepUp } from "../lib/stepup.ts";

interface Conteo {
  readonly clave: string;
  readonly total: number;
}

interface Grupo {
  readonly tipo: "telefono" | "correo";
  readonly motivo: string;
  readonly origen: string;
  readonly total: number;
  readonly ultimoEnMs: number | null;
}

interface Respuesta {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly total: number;
  readonly porMotivo: readonly Conteo[];
  readonly porOrigen: readonly Conteo[];
  readonly grupos: readonly Grupo[];
}

/** Texto de una clave de la API (`motivo` u `origen`); una sin texto propio se muestra tal cual. */
function texto(t: Traductor, grupo: "motivo" | "origen", valor: string): string {
  if (grupo === "origen" && valor.split(".")[0] === "whatsapp") return "WhatsApp";
  const clave = `superadmin.seguridad.sup.${grupo}.${valor}`;
  return Object.hasOwn(superadminSeguridad, clave) ? t(clave as keyof typeof superadminSeguridad) : valor;
}

async function llamar<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "No se pudo completar la solicitud.");
  }
  return res.json() as Promise<T>;
}

function fecha(ms: number | null): string {
  return ms === null ? "—" : new Date(ms).toLocaleString(localeActivo(), { dateStyle: "medium", timeStyle: "short" });
}

export function SuperAdminSupresionPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminSeguridad);
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [tipo, setTipo] = useState<"telefono" | "correo">("telefono");
  const [valor, setValor] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      setDatos(await llamar<Respuesta>(apiBaseUrl, token, "/superadmin/supresion"));
    } catch {
      setError("No se pudo cargar la lista de supresión.");
    }
  }, [apiBaseUrl, token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  function abrirDialogo() {
    setTipo("telefono");
    setValor("");
    setFormError(null);
    setAbierto(true);
  }

  async function agregar(e: FormEvent) {
    e.preventDefault();
    if (valor.trim() === "") {
      setFormError("Escribe el teléfono o el correo.");
      return;
    }
    setGuardando(true);
    setFormError(null);
    try {
      const r = await llamar<{ registrada: boolean; yaExistia: boolean }>(apiBaseUrl, token, "/superadmin/supresion/no-contactar", { method: "POST", body: JSON.stringify({ tipo, valor }) });
      setAbierto(false);
      setValor("");
      setAviso(r.registrada ? t("superadmin.seguridad.sup.agregado") : t("superadmin.seguridad.sup.yaEstaba"));
      await cargar();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No se pudo agregar el contacto.");
    } finally {
      setGuardando(false);
    }
  }

  if (error && !datos) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!datos) return <EstadoCargando />;

  const columnas: readonly DataTableColumna<Grupo>[] = [
    { id: "motivo", encabezado: t("superadmin.seguridad.deneg.col.motivo"), principal: true, celda: (g) => <span className="font-medium text-foreground">{texto(t, "motivo", g.motivo)}</span> },
    { id: "tipo", encabezado: t("superadmin.seguridad.sup.col.tipo"), celda: (g) => t(g.tipo === "telefono" ? "superadmin.seguridad.sup.telefono" : "superadmin.seguridad.sup.correo") },
    { id: "origen", encabezado: t("superadmin.seguridad.sup.col.origen"), celda: (g) => <span title={g.origen}>{texto(t, "origen", g.origen)}</span> },
    { id: "total", encabezado: t("superadmin.seguridad.sup.col.contactos"), alinear: "right", celda: (g) => g.total },
    { id: "ultimo", encabezado: t("superadmin.seguridad.sup.col.ultimo"), alinear: "right", celda: (g) => fecha(g.ultimoEnMs) },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina
        incrustada={incrustada}
        titulo="No contactar"
        descripcion={t("superadmin.seguridad.sup.descripcion")}
        acciones={
          datos.disponible ? (
            <Button onClick={abrirDialogo}>
              {t("superadmin.seguridad.sup.agregar")}
            </Button>
          ) : undefined
        }
      />

      {!datos.disponible && (
        <Callout tone="warning" titulo={t("superadmin.seguridad.priv.noDisponibleTitulo")}>
          {t("superadmin.seguridad.sup.noDisponible")}
        </Callout>
      )}
      {aviso && (
        <Callout tone="success" onDismiss={() => setAviso(null)}>
          {aviso}
        </Callout>
      )}

      {datos.disponible &&
        (datos.grupos.length === 0 ? (
          <EstadoVacio icon={BellOff} titulo={t("superadmin.seguridad.sup.vacioTitulo")} mensaje={t("superadmin.seguridad.sup.vacio")} />
        ) : (
          <>
            <div className="kpis">
              <CifraConsola icono={BellOff} etiqueta={t("superadmin.seguridad.sup.total")} valor={String(datos.total)} />
              {datos.porMotivo.slice(0, 3).map((m) => (
                <CifraConsola key={m.clave} icono={UserX} etiqueta={texto(t, "motivo", m.clave)} valor={String(m.total)} />
              ))}
            </div>
            <Card>
              <CardHeader>
                <CardTitle>{t("superadmin.seguridad.sup.detalle")}</CardTitle>
              </CardHeader>
              <CardContent>
                <TablaConsola telefono={(g) => ({ titulo: texto(t, "motivo", g.motivo), sub: `${t(g.tipo === "telefono" ? "superadmin.seguridad.sup.telefono" : "superadmin.seguridad.sup.correo")} · ${texto(t, "origen", g.origen)} · ${fecha(g.ultimoEnMs)}`, fin: g.total })} etiqueta={t("superadmin.seguridad.sup.detalle")} columnas={columnas} filas={datos.grupos} obtenerId={(g) => `${g.tipo}:${g.motivo}:${g.origen}`} paginacion={paginacionSi(datos.grupos, 20)} />
              </CardContent>
            </Card>
          </>
        ))}

      <FormDialog
        open={abierto}
        onOpenChange={(open) => !open && setAbierto(false)}
        titulo={t("superadmin.seguridad.sup.agregar")}
        subtitulo={t("superadmin.seguridad.sup.dialogoNota")}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setAbierto(false)} disabled={guardando}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" form="form-no-contactar" disabled={guardando}>
              {guardando ? "Agregando…" : "Agregar"}
            </Button>
          </>
        }
      >
        <form id="form-no-contactar" onSubmit={agregar} className="flex flex-col gap-3">
          <FormField label="Tipo">
            <NativeSelect id="no-contactar-tipo" value={tipo} onChange={(e) => setTipo(e.target.value as "telefono" | "correo")}>
              <option value="telefono">Teléfono</option>
              <option value="correo">Correo</option>
            </NativeSelect>
          </FormField>
          <FormField label={tipo === "telefono" ? "Teléfono (10 dígitos o internacional)" : "Correo"} required>
            <Input id="no-contactar-valor" value={valor} onChange={(e) => setValor(e.target.value)} inputMode={tipo === "telefono" ? "tel" : "email"} autoComplete="off" placeholder={tipo === "telefono" ? "55 1234 5678" : "persona@ejemplo.com"} />
          </FormField>
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
        </form>
      </FormDialog>
    </PageContainer>
  );
}
