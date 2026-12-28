// Interruptores de plataforma (kill switches): detener un agente LLM, un cron o todo el
// LLM / todos los crons, con motivo obligatorio. Backend real:
// apps/api/src/routes/superadmin-interruptores.ts (ver docs/SUPERADMIN_INTERRUPTORES.md).
// Un interruptor puede tardar hasta 10 s en aplicarse en TODAS las instancias del
// servidor (cache del guard); se avisa en pantalla, no se promete "al instante".
import { useEffect, useState, type FormEvent } from "react";
import { Button, Callout, EstadoCargando, EstadoError, FormDialog, Label, PageContainer, Textarea, useT } from "@atiende/ui";
import { ArbolInterruptores } from "@atiende/ui/plan/ArbolInterruptores";
import type { NodoInterruptor } from "@atiende/ui/plan/ArbolInterruptores";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { efectoDeDetener, nombreRol, nombreTarea } from "../lib/nombres-plataforma.ts";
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
      setFormError(t("superadmin.operacion.int.motivoCorto"));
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

  const nodo = (scope: Scope, target: string): NodoInterruptor => {
    const i = estadoDe(scope, target);
    return { id: `${scope} ${target}`, nombre: nombreDe(scope, target), detenido: i?.bloqueado === true, motivo: i?.motivo ?? null, clave: target };
  };
  const generalDetenido = cambio ? estadoDe("global", cambio.scope === "agente" ? "llm" : "crons")?.bloqueado === true && cambio.scope !== "global" : false;
  const textos = {
    activo: t("superadmin.operacion.int.activo"),
    detenido: t("superadmin.operacion.int.detenido"),
    porElGeneral: t("superadmin.operacion.int.porElGeneral"),
    detener: verbo(true),
    reactivar: verbo(false),
  };
  /** El general y lo que cuelga de él; lo detenido va primero. */
  const arbol = (general: "llm" | "crons", scope: Scope, claves: readonly string[]) => (
    <ArbolInterruptores
      general={nodo("global", general)}
      hijos={claves.map((c) => nodo(scope, c)).sort((x, y) => Number(y.detenido) - Number(x.detenido))}
      textos={textos}
      alcance={t(general === "llm" ? "superadmin.operacion.int.alcanceIa" : "superadmin.operacion.int.alcanceTareas", { count: claves.length })}
      alCambiar={(id, bloquear) => {
        const corte = id.indexOf(" ");
        abrir({ scope: id.slice(0, corte) as Scope, target: id.slice(corte + 1), bloquear });
      }}
    />
  );
  const efecto = cambio ? (cambio.bloquear ? efectoDeDetener(t, cambio.target) : t(generalDetenido ? "superadmin.operacion.int.dlg.sigueGeneral" : "superadmin.operacion.int.dlg.vuelve")) : null;
  const alcanza = cambio?.scope === "global" && cambio.bloquear ? (cambio.target === "llm" ? datos.catalogo.agentes.map((a) => nombreRol(t, a)) : datos.catalogo.crons.map((c) => nombreTarea(t, c))) : [];
  const tituloDialogo = cambio ? t(cambio.bloquear ? "superadmin.operacion.int.dlg.detener" : "superadmin.operacion.int.dlg.reactivar", { nombre: nombreDe(cambio.scope, cambio.target) }) : "";

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina incrustada={incrustada} titulo="Interruptores de plataforma" descripcion={t("superadmin.operacion.int.descripcion")} />

      {!datos.disponible && <Callout tone="warning">{t("superadmin.operacion.int.noDisponible")}</Callout>}

      {datos.disponible && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {arbol("llm", "agente", datos.catalogo.agentes)}
          {arbol("crons", "cron", datos.catalogo.crons)}
        </div>
      )}

      <FormDialog
        open={cambio !== null}
        onOpenChange={(open) => !open && setCambio(null)}
        titulo={tituloDialogo}
        subtitulo={efecto ?? undefined}
        contexto={
          alcanza.length > 0 ? (
            <div>
              <p className="m-0 text-xs text-muted-foreground">{t("superadmin.operacion.int.dlg.alcance")} ({alcanza.length})</p>
              <ul className="m-0 mt-1 grid list-none grid-cols-2 gap-x-3 gap-y-1 p-0 text-xs">
                {alcanza.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          ) : undefined
        }
        contextoCompleto
        anchoClase="max-w-2xl"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setCambio(null)} disabled={guardando}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" variant={cambio?.bloquear ? "danger" : "default"} form="form-interruptor" disabled={guardando}>
              {guardando ? t("superadmin.operacion.int.aplicando") : cambio ? verbo(cambio.bloquear) : ""}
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
