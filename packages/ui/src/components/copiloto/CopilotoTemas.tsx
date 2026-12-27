import { useState } from "react";
import type { CopilotoCategoria } from "./tipos";
import { useIdiomaCopiloto } from "./idioma";

/**
 * Sugerencias de la portada (las «temas rapidos» de la referencia): una fila de temas
 * (en el telefono, una linea que se desliza) y, debajo, hasta 3 preguntas del tema elegido.
 * Sale de las MISMAS categorias de la vertical (las del boton «Consulta» del diseno actual): no hay preguntas nuevas inventadas.
 */
export function CopilotoTemas({ categorias, onElegir, ocupado = false }: { categorias: readonly CopilotoCategoria[]; onElegir: (pregunta: string) => void; ocupado?: boolean }) {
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
      <div className="cop-temas-fila" role="group" aria-label={tema.titulo} key={tema.titulo}>
        {tema.preguntas.slice(0, 3).map((q) => (
          <button key={q} type="button" className="cop-ctl cop-pregunta" title={q} disabled={ocupado} onClick={() => onElegir(q)}>
            {q}
          </button>
        ))}
      </div>
    </section>
  );
}
