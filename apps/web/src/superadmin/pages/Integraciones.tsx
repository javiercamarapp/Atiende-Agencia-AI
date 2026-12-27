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
import { CheckCircle2, RefreshCw } from "lucide-react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, EstadoVacio, PageContainer, StatusBadge, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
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

function FilaIntegracion({ integracion }: { readonly integracion: Integracion }) {
  const t = useT(superadminOperacion);
  return (
    <li className="li items-start">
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
      <StatusBadge tone={integracion.configurada ? "neutral" : "warning"} className="shrink-0">{t(integracion.configurada ? "superadmin.operacion.inte.configurada" : "superadmin.operacion.inte.faltan")}</StatusBadge>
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

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina
        incrustada={incrustada}
        titulo="Integraciones"
        descripcion={t("superadmin.operacion.inte.descripcion")}
        acciones={
          <Button type="button" variant="outline" size="sm" onClick={() => void cargar()} disabled={cargando}>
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
          { id: "faltan", etiqueta: t("superadmin.operacion.inte.faltan"), valor: String(faltantes.length) },
          { id: "listas", etiqueta: t("superadmin.operacion.inte.kpi.listas"), valor: t("superadmin.operacion.inte.kpi.valor", { listas: listas.length, total: integraciones.length }) },
        ]}
      />

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.operacion.inte.faltan")}</CardTitle>
            {faltantes.length > 0 && <CardDescription>{t("superadmin.operacion.inte.dondeVan", { doc: "docs/CREDENCIALES.md" })}</CardDescription>}
          </CardHeader>
          <CardContent>
            {faltantes.length === 0 ? (
              <EstadoVacio compacto icon={CheckCircle2} titulo={t("superadmin.operacion.inte.todoListoTitulo")} mensaje={t("superadmin.operacion.inte.todoListo")} />
            ) : (
              <ul className="lista">
                {faltantes.map((i) => (
                  <FilaIntegracion key={i.id} integracion={i} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.operacion.inte.listas")}</CardTitle>
          </CardHeader>
          <CardContent>
            {listas.length === 0 ? (
              <EstadoVacio compacto mensaje={t("superadmin.operacion.inte.sinListas")} />
            ) : (
              <ul className="lista">
                {listas.map((i) => (
                  <FilaIntegracion key={i.id} integracion={i} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
