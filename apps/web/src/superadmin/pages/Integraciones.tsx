// Back office de plataforma — estado de integraciones externas, consultable en
// vivo. Backend real: GET /superadmin/integraciones (ya existente en main, ver
// apps/api/src/routes/superadmin-integraciones.ts + apps/api/src/integrations-status.ts).
// Esta pantalla es SOLO lectura -- el backend jamás expone un valor de secreto,
// solo `{ id, nombre, configurada, faltantes: string[], habilita }` por
// integración -- así que el frontend tampoco puede inventar ni mostrar nada más
// que eso. Mismo patrón exacto de sesión/fetch/estados que GastoApi.tsx
// (fetch directo con Bearer, sin cliente separado, EstadoCargando/EstadoError/
// EstadoVacio de @atiende/ui, botón "Actualizar" mismo criterio que
// verticals/restaurantes/pages/Dashboard.tsx).
//
// El backend NO manda ningún campo estructurado que distinga "secreto propio
// obligatorio para arrancar la API" del resto (ver integrations-status.ts:
// STARTUP_REQUIRED_ENV_VARS existe ahí pero nunca viaja en la respuesta HTTP) --
// por disciplina de "nunca inventar dato que el backend no trae", esta pantalla
// NO agrega ese distintivo visual. El texto de `habilita` (que sí describe en
// prosa cuándo algo bloquea el arranque) solo se usa si la integración no tiene su
// frase corta en el catálogo (`superadmin.operacion.inte.uso.<id>`).
import { useEffect, useState } from "react";
import { CheckCircle2, Plug, RefreshCw } from "@atiende/ui/iconos";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, EstadoVacio, PageContainer, Plegado, StatusBadge, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { LogoServicio } from "../../components/LogoServicio.tsx";
import { mensajeAviso } from "../lib/avisos.ts";
import { LineaDatos } from "../components/CifraConsola.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";

interface Integracion {
  readonly id: string;
  readonly nombre: string;
  readonly configurada: boolean;
  readonly faltantes: readonly string[];
  readonly habilita: string;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string): Promise<T> {
  const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}${path}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? mensajeAviso("solicitud"));
  }
  return res.json() as Promise<T>;
}

const PREFIJO_USO = "superadmin.operacion.inte.uso.";
/** Para que sirve, en una frase; una integracion nueva sin frase propia muestra la de la API. */
function usoDe(t: Traductor, i: Integracion): string {
  const clave = `${PREFIJO_USO}${i.id}`;
  return Object.hasOwn(superadminOperacion, clave) ? t(clave as Extract<keyof typeof superadminOperacion, `${typeof PREFIJO_USO}${string}`>) : i.habilita;
}

const GRUPOS = ["contestar", "enviar", "cobrar", "vigilar", "entrar", "otras"] as const;
type Grupo = (typeof GRUPOS)[number] | "opcional";

/** Qué se cae si falta. «Opcional»: el sistema sigue igual sin ella (tiene respaldo o nadie la usa). Una integración nueva cae en «Otras», a la vista. */
const GRUPO_DE: Readonly<Record<string, Grupo>> = {
  "llm-openrouter": "contestar",
  "whatsapp-meta": "contestar",
  database: "contestar",
  "voice-tool-secret": "contestar",
  "voz-elevenlabs": "contestar",
  "resend-correo": "enviar",
  stripe: "cobrar",
  "internal-cron-secret": "vigilar",
  "alertas-correo": "vigilar",
  "auth-jwt-staff": "entrar",
  "google-staff-login": "entrar",
  "whatsapp-credenciales-por-organizacion": "opcional",
  "alertas-webhook": "opcional",
  sentry: "opcional",
  "google-routes": "opcional",
  "voz-gemini-live": "opcional",
  "voz-cascada-v2": "opcional",
  "llm-openai": "opcional",
  "redis-ratelimit": "opcional",
};
const grupoDe = (id: string): Grupo => (Object.hasOwn(GRUPO_DE, id) ? GRUPO_DE[id]! : "otras");
const faltaPrimero = (lista: readonly Integracion[]) => [...lista].sort((a, b) => Number(a.configurada) - Number(b.configurada));

function FilaIntegracion({ integracion, opcional = false }: { readonly integracion: Integracion; readonly opcional?: boolean }) {
  const t = useT(superadminOperacion);
  return (
    <li className="li items-start">
      <LogoServicio nombre={`${integracion.nombre} ${integracion.id.replaceAll("-", " ")}`} respaldo={<span className="placa" aria-hidden="true"><Plug /></span>} />
      <div className="sp">
        <p className="li-t">{integracion.nombre}</p>
        <p className="li-s">{usoDe(t, integracion)}</p>
        {integracion.faltantes.length > 0 && (
          <details className="mt-1 text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer py-1 font-medium text-foreground">{t("superadmin.operacion.inte.variables", { count: integracion.faltantes.length, n: integracion.faltantes.length })}</summary>
            <span className="mt-1 flex flex-wrap gap-1.5">
              {integracion.faltantes.map((nombre) => (
                <code key={nombre} className="break-all">
                  {nombre}
                </code>
              ))}
            </span>
          </details>
        )}
      </div>
      <StatusBadge tone={integracion.configurada ? "success" : opcional ? "neutral" : "warning"} className="shrink-0">{t(integracion.configurada ? "superadmin.operacion.inte.configurada" : "superadmin.operacion.inte.faltan")}</StatusBadge>
    </li>
  );
}

export function SuperAdminIntegracionesPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminOperacion);
  const [integraciones, setIntegraciones] = useState<readonly Integracion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  async function cargar() {
    setError(null);
    setCargando(true);
    try {
      const body = await fetchJson<{ integraciones: Integracion[] }>(apiBaseUrl, token, "/superadmin/integraciones");
      setIntegraciones(body.integraciones);
    } catch (err) {
      setError(err instanceof Error ? err.message : mensajeAviso("integraciones"));
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  if (error && !integraciones) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!integraciones) return <EstadoCargando etiqueta={t("superadmin.operacion.inte.cargando")} />;

  const listas = integraciones.filter((i) => i.configurada);
  const faltantes = integraciones.filter((i) => !i.configurada);
  const opcionales = integraciones.filter((i) => grupoDe(i.id) === "opcional");
  const opcionalesQueFaltan = opcionales.filter((i) => !i.configurada).length;

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina
        incrustada={incrustada}
        titulo="Integraciones"
        descripcion={t("superadmin.operacion.inte.descripcion")}
        acciones={
          <Button type="button" variant="outline" onClick={() => void cargar()} disabled={cargando}>
            <RefreshCw className={cargando ? "animate-spin" : undefined} />
            {t(cargando ? "superadmin.operacion.inte.actualizando" : "superadmin.operacion.inte.actualizar")}
          </Button>
        }
      />

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <LineaDatos
        aria={t("superadmin.operacion.inte.kpi.listas")}
        datos={[
          { id: "faltan", etiqueta: t("superadmin.operacion.inte.faltan"), valor: String(faltantes.length), nota: opcionalesQueFaltan > 0 ? t("superadmin.operacion.inte.opcionales", { count: opcionalesQueFaltan }) : undefined },
          { id: "listas", etiqueta: t("superadmin.operacion.inte.kpi.listas"), valor: t("superadmin.operacion.inte.kpi.valor", { listas: listas.length, total: integraciones.length }) },
        ]}
      />

      {faltantes.length === 0 ? (
        <EstadoVacio compacto icon={CheckCircle2} titulo={t("superadmin.operacion.inte.todoListoTitulo")} mensaje={t("superadmin.operacion.inte.todoListo")} />
      ) : (
        <p className="text-xs text-muted-foreground">
          {listas.length === 0 ? `${t("superadmin.operacion.inte.sinListas")} ` : ""}
          {t("superadmin.operacion.inte.dondeVan", { doc: "docs/CREDENCIALES.md" })}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {GRUPOS.map((g) => {
          const suyas = integraciones.filter((i) => grupoDe(i.id) === g);
          if (suyas.length === 0) return null;
          const falta = suyas.some((i) => !i.configurada);
          return (
            <Card key={g} data-grupo={g} data-falta={falta || undefined}>
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle>{t(`superadmin.operacion.inte.grupo.${g}`)}</CardTitle>
                  {falta && <CardDescription>{t(`superadmin.operacion.inte.seCae.${g}`)}</CardDescription>}
                </div>
                {falta ? null : (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <CheckCircle2 aria-hidden="true" className="size-4" strokeWidth={1.75} />
                    {t("superadmin.operacion.inte.completo")}
                  </span>
                )}
              </CardHeader>
              <CardContent>
                <ul className="lista">
                  {faltaPrimero(suyas).map((i) => (
                    <FilaIntegracion key={i.id} integracion={i} />
                  ))}
                </ul>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {opcionales.length > 0 && (
        <Card>
          <CardContent className="py-1.5">
            <Plegado titulo={t("superadmin.operacion.inte.grupo.opcional")} cuenta={opcionales.length}>
              <ul className="lista">
                {faltaPrimero(opcionales).map((i) => (
                  <FilaIntegracion key={i.id} integracion={i} opcional />
                ))}
              </ul>
            </Plegado>
          </CardContent>
        </Card>
      )}
    </PageContainer>
  );
}
