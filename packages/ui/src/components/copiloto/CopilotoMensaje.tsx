import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { AlertTriangle, Info } from "../../iconos.ts";
import { Link } from "react-router-dom";
import { AtiendeMark } from "../AtiendeLogo";
import { Card, CardContent } from "../ui/card";
import { CopilotoAcciones } from "./CopilotoAcciones";
import { CopilotoAccionesBloque } from "./CopilotoAccionesBloque";
import { CopilotoComoSeCalculo } from "./CopilotoComoSeCalculo";
import { CopilotoTraza } from "./CopilotoTraza";
import { CopilotoTarjetaAccion, TOOL_PROPONER_ACCION, propuestaDeBloque } from "./CopilotoTarjetaAccion";
import { GraficaBloque, Sparkline, planGrafica } from "./CopilotoGraficas";
import { formatoCelda, rutaInternaSegura } from "./formato";
import { traductorCopiloto, useIdiomaCopiloto, type TraducirCopiloto } from "./idioma";
import type { CopilotoAccionesCliente, CopilotoBloque, CopilotoCobertura, CopilotoFuente, CopilotoMensaje, CopilotoStatus, CopilotoTransporte } from "./tipos";

const MAX_FILAS = 10;

/** «2 de 3 fuentes con datos» (Rovaq): solo con la cobertura que mando el servidor para ESTA respuesta; sin ella no se pinta nada. */
export function CoberturaFuentes({ cobertura }: { readonly cobertura: CopilotoCobertura | undefined }) {
  const { t } = useIdiomaCopiloto();
  if (!cobertura || cobertura.consultadas <= 0 || cobertura.conDatos < 0 || cobertura.conDatos > cobertura.consultadas) return null;
  const texto = cobertura.consultadas === 1 ? t("coberturaUna", { x: cobertura.conDatos }) : t("coberturaVarias", { x: cobertura.conDatos, y: cobertura.consultadas });
  return (
    <span data-testid="copiloto-cobertura" className="font-medium text-foreground">
      {texto}
      <span aria-hidden="true" className="ml-1.5 text-muted-foreground">·</span>
    </span>
  );
}

/** Texto del aviso por `status`. `null` = el estado no lleva aviso (se muestra el texto de la respuesta). Sin `t`, en espanol. */
export function textoAviso(m: Pick<CopilotoMensaje, "status" | "reintentarEnSeg" | "limiteDiario">, t: TraducirCopiloto = traductorCopiloto("es")): string | null {
  const s: CopilotoStatus | undefined = m.status;
  switch (s) {
    case "no_data":
      return t("avisoSinDatos");
    case "out_of_catalog":
      return t("avisoFueraCatalogo");
    case "rate_limited":
      if (m.limiteDiario !== undefined) return t("avisoLimiteDiario", { n: m.limiteDiario });
      if (m.reintentarEnSeg !== undefined && m.reintentarEnSeg >= 120) return t("avisoEsperaMin", { n: Math.ceil(m.reintentarEnSeg / 60) });
      return m.reintentarEnSeg !== undefined ? t("avisoEspera", { n: m.reintentarEnSeg }) : t("avisoEsperaMomento");
    case "budget_exceeded":
      return t("avisoPresupuesto");
    case "apagado":
      return t("avisoApagado");
    case "unavailable":
      return t("avisoNoDisponible");
    case "forbidden":
      return t("avisoProhibido");
    default:
      return null;
  }
}

/** Filas de la tabla del bloque, con la columna de sparkline si el catalogo mando una serie por fila. */
function TablaDatos({ bloque }: { bloque: CopilotoBloque }) {
  const { t } = useIdiomaCopiloto();
  const filas = bloque.rows.slice(0, MAX_FILAS);
  const recortado = bloque.rows.length > MAX_FILAS || bloque.truncated;
  const [a, b] = bloque.columns;
  const spark = bloque.sparkline;
  const lista = bloque.columns.length === 2 && a && b && !spark;
  return (
    <>
      {lista ? (
        <ul className="space-y-2 text-sm" aria-label={bloque.title}>
          {filas.map((r, i) => (
            <li key={i} className="flex justify-between border-b border-border last:border-0 pb-2">
              <span>{formatoCelda(a.kind, r[a.key] ?? null)}</span>
              <span className="tabular-nums text-muted-foreground">{formatoCelda(b.kind, r[b.key] ?? null)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label={bloque.title}>
            <thead>
              <tr>
                {bloque.columns.map((c) => (
                  <th key={c.key} scope="col" className="text-left text-xs text-muted-foreground pb-2 pr-3 font-normal">
                    {c.label}
                  </th>
                ))}
                {spark ? (
                  <th scope="col" className="text-left text-xs text-muted-foreground pb-2 pr-3 font-normal">
                    {spark.label}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {filas.map((r, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  {bloque.columns.map((c, j) => (
                    <td key={c.key} className={j === 0 ? "py-2 pr-3" : "py-2 pr-3 tabular-nums text-muted-foreground"}>
                      {formatoCelda(c.kind, r[c.key] ?? null)}
                    </td>
                  ))}
                  {spark ? (
                    <td className="py-2 pr-3">
                      <Sparkline valores={spark.series[i] ?? []} etiqueta={t("serieDe", { serie: spark.label, fila: formatoCelda(a?.kind ?? "text", a ? (r[a.key] ?? null) : null) })} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {recortado ? (
        <p className="text-xs text-muted-foreground mt-2">
          {t(bloque.truncated ? "filasMostradasMas" : "filasMostradas", { n: filas.length })}
        </p>
      ) : null}
    </>
  );
}

/** Bloque del servidor: la grafica que eligio el catalogo si hay con que dibujarla; si no, la tabla. */
export function BloqueDatos({ bloque, fuente }: { bloque: CopilotoBloque; fuente?: ReactNode }) {
  if (planGrafica(bloque)) return <GraficaBloque bloque={bloque} tabla={<TablaDatos bloque={bloque} />} fuente={fuente} />;
  return <TarjetaTabla bloque={bloque} fuente={fuente} />;
}

/** El dinero y los porcentajes del texto, en negrita: la cifra es lo primero que se busca. No cambia una letra. */
function ConCifras({ texto }: { readonly texto: string }) {
  return (
    <>
      {texto.split(/(-?\$\d[\d,]*(?:\.\d+)?|\d+(?:[.,]\d+)?\s?%)/).map((x, i) => (i % 2 === 1 ? <b key={i} className="font-semibold tabular-nums">{x}</b> : x))}
    </>
  );
}

function PastillaFuente({ fuente, ruta }: { readonly fuente: CopilotoFuente; readonly ruta: string | null }) {
  const etiqueta = [fuente.source, fuente.periodLabel, fuente.scopeLabel].filter(Boolean).join(" · ");
  const clases = "inline-flex items-center gap-1 text-xs rounded-full border border-border px-2 py-0.5 text-muted-foreground";
  if (!ruta) return <span className={clases}>{etiqueta}</span>;
  return (
    <Link to={ruta} className={`${clases} relative after:absolute after:-inset-y-2.5 after:inset-x-0 hover:text-foreground hover:bg-muted transition-colors`}>
      {etiqueta}
      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden />
    </Link>
  );
}

function TarjetaTabla({ bloque, fuente }: { bloque: CopilotoBloque; fuente?: ReactNode }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <p className=" text-xs text-muted-foreground mb-2">{bloque.title}</p>
        <TablaDatos bloque={bloque} />
        {fuente ? <div className="mt-3">{fuente}</div> : null}
      </CardContent>
    </Card>
  );
}

export function CopilotoMensajeVista({
  mensaje,
  esUltima,
  conversacionId,
  transporte,
  rutasFuente,
  sugerenciasAlternas,
  ocupado,
  onRegenerar,
  onPreguntar,
  vertical,
  acciones,
  etiquetasHerramienta,
}: {
  mensaje: CopilotoMensaje;
  esUltima: boolean;
  conversacionId: string | undefined;
  transporte: CopilotoTransporte;
  rutasFuente: Readonly<Record<string, string>> | undefined;
  sugerenciasAlternas: readonly string[];
  ocupado: boolean;
  onRegenerar: () => void;
  onPreguntar: (pregunta: string) => void;
  vertical?: string;
  /** Solo Copiloto de superadmin: dibuja los bloques `proponer_accion` como tarjeta de accion. */
  acciones?: CopilotoAccionesCliente;
  /** Etiquetas legibles de las herramientas del catalogo (para «Cómo se calculó» en ). */
  etiquetasHerramienta?: Readonly<Record<string, string>>;
}) {
  const { t } = useIdiomaCopiloto();
  if (mensaje.role === "user") {
    return (
      <div data-cop="usuario" className="flex justify-end copiloto-categorias-entra">
        <div data-cop="burbuja" className="max-w-[80%] bg-card border border-border rounded-2xl px-4 py-2 text-sm text-foreground shadow-sm whitespace-pre-wrap break-words">
          {mensaje.text}
        </div>
      </div>
    );
  }

  if (mensaje.cancelado) {
    return <p className="ml-6 text-sm text-faint copiloto-categorias-entra">{t("cancelado")}</p>;
  }

  const aviso = textoAviso(mensaje, t);
  const esError = mensaje.status === "unavailable" || mensaje.status === "apagado" || mensaje.status === "forbidden" || mensaje.status === "budget_exceeded" || mensaje.status === "rate_limited";
  const alternas = mensaje.sugerencias && mensaje.sugerencias.length > 0 ? mensaje.sugerencias : sugerenciasAlternas;
  const exito = !aviso;
  // La fuente de cada consulta va dentro de su tarjeta; fuera quedan solo las que no traen bloque.
  const fuentes = mensaje.sources ?? [];
  const primerBloque = new Map<string, number>();
  (mensaje.blocks ?? []).forEach((b, i) => {
    if (b.tool !== TOOL_PROPONER_ACCION && !primerBloque.has(b.tool)) primerBloque.set(b.tool, i);
  });
  const usadas = new Set<string>();
  const sueltas = fuentes.filter((s) => {
    if (!primerBloque.has(s.tool) || usadas.has(s.tool)) return true;
    usadas.add(s.tool);
    return false;
  });

  return (
    <div data-cop="respuesta" className="space-y-3 copiloto-categorias-entra">
      <div className="flex items-start gap-2">
        <AtiendeMark className="h-4 w-auto shrink-0 mt-0.5" />
        {aviso ? (
          <p className={esError ? "flex w-full items-start gap-2 rounded-field border border-border bg-warning-tint px-3 py-2.5 text-sm text-foreground" : "flex items-start gap-2 text-sm text-muted-foreground"} role={esError ? "alert" : undefined}>
            {esError ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /> : <Info className="mt-0.5 size-4 shrink-0" aria-hidden />}
            <span>{aviso}</span>
          </p>
        ) : (
          <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap break-words"><ConCifras texto={mensaje.text} /></p>
        )}
      </div>

      {mensaje.status === "out_of_catalog" && alternas.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 ml-6">
          {alternas.slice(0, 3).map((q) => (
            <button
              key={q}
              type="button"
              disabled={ocupado}
              onClick={() => onPreguntar(q)}
              className="text-xs rounded-full px-3 py-1 bg-copiloto/10 text-copiloto border border-copiloto/20 hover:bg-copiloto/20 transition-colors disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      ) : null}

      {exito
        ? (mensaje.blocks ?? []).map((b, i) => {
            // Una propuesta de accion NUNCA se dibuja como tabla (lleva el identificador de la propuesta): o es tarjeta, o no se muestra.
            if (b.tool === TOOL_PROPONER_ACCION) {
              const propuesta = acciones ? propuestaDeBloque(b) : null;
              return propuesta && acciones ? (
                <div key={`${b.tool}-${i}`} className="ml-6">
                  <CopilotoTarjetaAccion propuesta={propuesta} cliente={acciones} />
                </div>
              ) : null;
            }
            const suya = primerBloque.get(b.tool) === i ? fuentes.find((s) => s.tool === b.tool) : undefined;
            return (
              <div key={`${b.tool}-${i}`} data-cop="bloque" className="ml-6">
                <BloqueDatos bloque={b} {...(suya ? { fuente: <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{t("fuente")} <PastillaFuente fuente={suya} ruta={rutaInternaSegura(rutasFuente?.[suya.tool]) ?? null} /></span> } : {})} />
                <CopilotoAccionesBloque bloque={b} transporte={transporte} />
              </div>
            );
          })
        : null}

      {exito && (sueltas.length > 0 || mensaje.cobertura) ? (
        <div data-cop="fuentes" className="ml-6 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground empty:hidden">
          <CoberturaFuentes cobertura={mensaje.cobertura} />
          {sueltas.length > 0 ? <span>{t("fuentes")}</span> : null}
          {sueltas.map((s, i) => (
            <PastillaFuente key={`${s.tool}-${i}`} fuente={s} ruta={rutaInternaSegura(rutasFuente?.[s.tool]) ?? null} />
          ))}
        </div>
      ) : null}

      {exito && ((mensaje.traza?.length ?? 0) > 0 || (mensaje.sources?.length ?? 0) > 0 || (mensaje.blocks ?? []).some((b) => b.tool !== TOOL_PROPONER_ACCION)) ? (
        <div className="cop-evidencia ml-6 !flex-row flex-wrap">
          {mensaje.traza && mensaje.traza.length > 0 ? <CopilotoTraza traza={mensaje.traza} duracionMs={mensaje.duracionMs} etiquetas={etiquetasHerramienta} /> : null}
          <CopilotoComoSeCalculo
            bloques={(mensaje.blocks ?? []).filter((b) => b.tool !== TOOL_PROPONER_ACCION)}
            fuentes={mensaje.sources ?? []}
            etiquetasHerramienta={etiquetasHerramienta}
          />
        </div>
      ) : null}

      {exito && mensaje.text.trim() ? (
        <CopilotoAcciones mensaje={{ ...mensaje, blocks: (mensaje.blocks ?? []).filter((b) => b.tool !== TOOL_PROPONER_ACCION) }} conversacionId={conversacionId} transporte={transporte} esUltima={esUltima} ocupado={ocupado} onRegenerar={onRegenerar} vertical={vertical} />
      ) : null}
      {mensaje.status === "unavailable" && esUltima ? (
        <div className="ml-6">
          <button
            type="button"
            onClick={onRegenerar}
            disabled={ocupado}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 underline underline-offset-2"
          >
            {t("reintentar")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
