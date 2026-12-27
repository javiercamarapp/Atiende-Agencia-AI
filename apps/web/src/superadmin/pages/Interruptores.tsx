// Interruptores de plataforma (kill switches): detener un agente LLM, un cron o todo el
// LLM / todos los crons, con motivo obligatorio. Backend real:
// apps/api/src/routes/superadmin-interruptores.ts (ver docs/SUPERADMIN_INTERRUPTORES.md).
// Un interruptor puede tardar hasta 10 s en aplicarse en TODAS las instancias del
// servidor (cache del guard); se avisa en pantalla, no se promete "al instante".
import { useEffect, useState, type FormEvent } from "react";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, EstadoCargando, EstadoError, FormDialog, Label, PageContainer, StatusBadge, Textarea, useT } from "@atiende/ui";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { nombreRol, nombreTarea } from "../lib/nombres-plataforma.ts";
import { fetchConStepUp } from "../lib/stepup.ts";

type Scope = "global" | "agente" | "cron";

interface Interruptor {
  readonly scope: Scope;
  readonly target: string;
  readonly bloqueado: boolean;
  readonly motivo: string;
  readonly actualizadoPor: string | null;
  readonly actualizadoEnMs: number;
}

interface Respuesta {
  readonly disponible: boolean;
  readonly catalogo: { readonly globales: readonly string[]; readonly agentes: readonly string[]; readonly crons: readonly string[] };
  readonly interruptores: readonly Interruptor[];
}

interface Cambio {
  readonly scope: Scope;
  readonly target: string;
  readonly bloquear: boolean;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? mensajeAviso("solicitud"));
  }
  return res.json() as Promise<T>;
}

export function SuperAdminInterruptoresPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminOperacion);
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cambio, setCambio] = useState<Cambio | null>(null);
  const [motivo, setMotivo] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function cargar() {
    setError(null);
    try {
      setDatos(await fetchJson<Respuesta>(apiBaseUrl, token, "/superadmin/interruptores"));
    } catch {
      setError(mensajeAviso("interruptores"));
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  function abrir(c: Cambio) {
    setCambio(c);
    setMotivo("");
    setFormError(null);
  }

  async function aplicar(e: FormEvent) {
    e.preventDefault();
    if (!cambio) return;
    if (motivo.trim().length < 20) {
      setFormError("El motivo debe tener al menos 20 caracteres.");
      return;
    }
    setGuardando(true);
    setFormError(null);
    try {
      await fetchJson(apiBaseUrl, token, "/superadmin/interruptores", { method: "PUT", body: JSON.stringify({ scope: cambio.scope, target: cambio.target, bloqueado: cambio.bloquear, motivo }) });
      setCambio(null);
      await cargar();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : mensajeAviso("aplicar"));
    } finally {
      setGuardando(false);
    }
  }

  if (error && !datos) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!datos) return <EstadoCargando />;

  const estadoDe = (scope: Scope, target: string) => datos.interruptores.find((i) => i.scope === scope && i.target === target);

  const nombreDe = (scope: Scope, target: string): string => {
    if (scope === "global") return t(target === "llm" ? "superadmin.operacion.int.todaIa" : "superadmin.operacion.int.todasTareas");
    return scope === "agente" ? nombreRol(t, target) : nombreTarea(t, target);
  };
  const verbo = (bloquear: boolean) => t(bloquear ? "superadmin.operacion.int.detener" : "superadmin.operacion.int.reactivar");

  const fila = (scope: Scope, target: string) => {
    const i = estadoDe(scope, target);
    const bloqueado = i?.bloqueado === true;
    const nombre = nombreDe(scope, target);
    return (
      <li key={`${scope}:${target}`} className="li">
        <div className="sp">
          <p className="li-t" title={target}>{nombre}</p>
          {i?.motivo ? <p className="li-s" title={i.motivo}>{i.motivo}</p> : null}
        </div>
        <StatusBadge tone={bloqueado ? "danger" : "neutral"} className="shrink-0">{t(bloqueado ? "superadmin.operacion.int.detenido" : "superadmin.operacion.int.activo")}</StatusBadge>
        <Button variant={bloqueado ? "default" : "outline"} size="sm" className="shrink-0" aria-label={`${verbo(!bloqueado)}: ${nombre}`} onClick={() => abrir({ scope, target, bloquear: !bloqueado })}>
          {verbo(!bloqueado)}
        </Button>
      </li>
    );
  };

  const grupo = (titulo: string, scope: Scope, claves: readonly string[]) => (
    <Card>
      <CardHeader>
        <CardTitle>{titulo}</CardTitle>
      </CardHeader>
      <CardContent>
        {claves.length === 0 ? <p className="text-sm text-muted-foreground">{t("superadmin.operacion.int.vacio")}</p> : <ul className="lista">{[...claves].sort((a, b) => Number(estadoDe(scope, b)?.bloqueado === true) - Number(estadoDe(scope, a)?.bloqueado === true)).map((clave) => fila(scope, clave))}</ul>}
      </CardContent>
    </Card>
  );

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina incrustada={incrustada} titulo="Interruptores de plataforma" descripcion={t("superadmin.operacion.int.descripcion")} />

      {!datos.disponible && <Callout tone="warning">{t("superadmin.operacion.int.noDisponible")}</Callout>}

      {datos.disponible && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="grid gap-4">
            {grupo(t("superadmin.operacion.int.globales"), "global", datos.catalogo.globales)}
            {grupo(t("superadmin.operacion.int.agentes"), "agente", datos.catalogo.agentes)}
          </div>
          {grupo(t("superadmin.operacion.int.tareas"), "cron", datos.catalogo.crons)}
        </div>
      )}

      <FormDialog
        open={cambio !== null}
        onOpenChange={(open) => !open && setCambio(null)}
        titulo={cambio ? verbo(cambio.bloquear) : ""}
        subtitulo={cambio ? nombreDe(cambio.scope, cambio.target) : undefined}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setCambio(null)} disabled={guardando}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" variant={cambio?.bloquear ? "danger" : "default"} form="form-interruptor" disabled={guardando}>
              {guardando ? "Aplicando…" : cambio ? verbo(cambio.bloquear) : ""}
            </Button>
          </>
        }
      >
        <form id="form-interruptor" onSubmit={aplicar} className="flex flex-col gap-3" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="interruptor-motivo">{t("superadmin.operacion.int.motivo")}</Label>
            <Textarea id="interruptor-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} placeholder={t("superadmin.operacion.int.motivoEjemplo")} required />
          </div>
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
