import { useState } from "react";
import type { CopilotoCategoria, CopilotoDirecta } from "./tipos";
import { useIdiomaCopiloto } from "./idioma";
import { TrazoPregunta, formaDe } from "./TrazoPregunta";

/**
 * Sugerencias de la portada (las «temas rapidos» de la referencia): una fila de temas
 * (en el telefono, una linea que se desliza) y, debajo, hasta 3 preguntas del tema elegido.
 * Sale de las MISMAS categorias de la vertical (las del boton «Consulta» del diseno actual): no hay preguntas nuevas inventadas.
 */
export function CopilotoTemas({ categorias, onElegir, ocupado = false, directas }: { categorias: readonly CopilotoCategoria[]; /** Consulta directa de cada pregunta: dice qué forma tendrá su respuesta. */ directas?: Readonly<Record<string, CopilotoDirecta>> | undefined; onElegir: (pregunta: string) => void; ocupado?: boolean }) {
  const { t } = useIdiomaCopiloto();
  const [i, setI] = useState(0);
  const temas = categorias.filter((c) => c.preguntas.length > 0).slice(0, 5);
  const tema = temas[Math.min(i, temas.length - 1)];
  if (!tema) return null;
  return (
    <section className="cop-temas" aria-label={t("temasAria")} data-testid="copiloto-temas">
      <div className="cop-temas-fila cop-temas-linea" role="group" aria-label={t("temasAria")}>
        {temas.map((x, k) => (
          <button
            key={x.titulo}
            type="button"
            className="cop-ctl cop-tema"
            aria-pressed={k === i}
            onClick={() => setI(k)}
          >
            {x.titulo}
          </button>
        ))}
      </div>
      <div className="grid w-full gap-2 sm:grid-cols-3" role="group" aria-label={tema.titulo} key={tema.titulo}>
        {tema.preguntas.slice(0, 3).map((q) => {
          const forma = formaDe(directas?.[q.trim()]);
          return (
            <button
              key={q}
              type="button"
              className="flex min-h-14 items-center gap-3 rounded-card border border-border-strong bg-card p-3 text-left text-sm font-medium leading-snug text-foreground hover:border-primary hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 sm:flex-col sm:items-start sm:justify-between"
              title={q}
              disabled={ocupado}
              onClick={() => onElegir(q)}
            >
              {forma ? <TrazoPregunta forma={forma} /> : null}
              <span className="min-w-0">{q}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
