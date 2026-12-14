// Buscador Ctrl K (rediseño estilo Skipper, 14-dic-2026; spec sistema-visual.md §c.4).
//
// `Modal` md de @atiende/ui con un campo y resultados agrupados en listas de ENLACES (sin role="listbox"): flecha abajo baja del campo
// al primer resultado, flechas mueven el foco real, Enter abre y Esc cierra (Radix devuelve el foco). Pantallas: filtro local sin
// acentos sobre las mismas `sections` del menu. Clientes, pedidos y productos: `buscarRemoto` (endpoint real con RLS) con 250 ms entre
// teclas y cancelacion de la consulta anterior; si el servidor dice que no esta disponible o falla, se dice tal cual y las pantallas
// siguen funcionando.
import * as React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Package, Receipt, User } from "lucide-react";
import { Modal } from "../ui/drawer";
import { Input } from "../ui/input";
import type { SidebarSection } from "../Sidebar";
import { moverFocoConFlechas } from "./BarraGrupos";
import { useT } from "../../i18n/proveedor";
import { shell } from "../../i18n/mensajes/shell.ts";

export interface ResultadoBusqueda {
  readonly id: string;
  readonly titulo: string;
  readonly detalle?: string;
  readonly to: string;
}

export type GrupoRemoto = "clientes" | "pedidos" | "productos";

export type RespuestaBusquedaRemota =
  | { readonly estado: "ok"; readonly grupos: Partial<Record<GrupoRemoto, readonly ResultadoBusqueda[]>> }
  | { readonly estado: "no_disponible" };

export interface BuscadorGlobalProps {
  readonly abierto: boolean;
  readonly onOpenChange: (abierto: boolean) => void;
  readonly sections: readonly SidebarSection[];
  readonly buscarRemoto?: (q: string, senal: AbortSignal) => Promise<RespuestaBusquedaRemota>;
}

export const BUSCAR_ESPERA_MS = 250;
export const BUSCAR_MINIMO = 2;

/** Minusculas sin acentos (NFD) para comparar «menú» con «menu». */
export function sinAcentos(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Pantallas del menu cuyo nombre o grupo contiene la consulta (sin acentos); sin consulta, todas. Sin duplicados por ruta. */
export function filtrarPantallas(sections: readonly SidebarSection[], q: string): ResultadoBusqueda[] {
  const n = sinAcentos(q);
  const vistos = new Set<string>();
  const salida: ResultadoBusqueda[] = [];
  for (const s of sections) {
    for (const it of s.items) {
      if (vistos.has(it.to)) continue;
      if (n && !sinAcentos(it.label).includes(n) && !sinAcentos(s.title).includes(n)) continue;
      vistos.add(it.to);
      salida.push({ id: it.to, titulo: it.label, detalle: s.title, to: it.to });
    }
  }
  return salida;
}

type EstadoRemoto = { fase: "inactivo" } | { fase: "buscando" } | { fase: "listo"; grupos: Partial<Record<GrupoRemoto, readonly ResultadoBusqueda[]>> } | { fase: "no_disponible" } | { fase: "error" };

const ICONO_GRUPO = { clientes: User, pedidos: Receipt, productos: Package } as const;
const TITULO_GRUPO = { clientes: "shell.buscar.clientes", pedidos: "shell.buscar.pedidos", productos: "shell.buscar.productos" } as const;

export function BuscadorGlobal({ abierto, onOpenChange, sections, buscarRemoto }: BuscadorGlobalProps) {
  const t = useT(shell);
  const [q, setQ] = React.useState("");
  const [remoto, setRemoto] = React.useState<EstadoRemoto>({ fase: "inactivo" });
  const campo = React.useRef<HTMLInputElement>(null);
  const lista = React.useRef<HTMLDivElement>(null);
  // La funcion de quien llama puede cambiar en cada render del shell (avisos, sesion): se lee de una ref para no repetir la busqueda.
  const remotoRef = React.useRef(buscarRemoto);
  remotoRef.current = buscarRemoto;
  const hayRemoto = buscarRemoto !== undefined;

  React.useEffect(() => {
    if (!abierto) {
      setQ("");
      setRemoto({ fase: "inactivo" });
    }
  }, [abierto]);

  React.useEffect(() => {
    const consulta = q.trim();
    if (!abierto || !hayRemoto || consulta.length < BUSCAR_MINIMO) {
      setRemoto({ fase: "inactivo" });
      return undefined;
    }
    const control = new AbortController();
    setRemoto({ fase: "buscando" });
    const reloj = setTimeout(() => {
      const buscar = remotoRef.current;
      if (!buscar) return;
      buscar(consulta, control.signal)
        .then((r) => {
          if (control.signal.aborted) return;
          setRemoto(r.estado === "ok" ? { fase: "listo", grupos: r.grupos } : { fase: "no_disponible" });
        })
        .catch(() => {
          if (!control.signal.aborted) setRemoto({ fase: "error" });
        });
    }, BUSCAR_ESPERA_MS);
    return () => {
      clearTimeout(reloj);
      control.abort();
    };
  }, [q, abierto, hayRemoto]);

  const pantallas = filtrarPantallas(sections, q).slice(0, 8);
  const cerrar = () => onOpenChange(false);
  const grupoRemoto = (g: GrupoRemoto) => {
    if (remoto.fase !== "listo") return null;
    const items = remoto.grupos[g] ?? [];
    if (items.length === 0) return null;
    const Icono = ICONO_GRUPO[g];
    return (
      <section key={g} className="ds3-buscador-grupo" aria-label={t(TITULO_GRUPO[g])}>
        <h3 className="ds3-buscador-titulo">{t(TITULO_GRUPO[g])}</h3>
        <ul className="ds3-buscador-lista">
          {items.map((r) => (
            <li key={r.id}>
              <Link to={r.to} className="ds3-buscador-enlace" onClick={cerrar}>
                <Icono aria-hidden="true" strokeWidth={1.75} />
                <span className="min-w-0 truncate">{r.titulo}</span>
                {r.detalle ? <small>{r.detalle}</small> : null}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  const hayRemotos = remoto.fase === "listo" && (["clientes", "pedidos", "productos"] as const).some((g) => (remoto.grupos[g] ?? []).length > 0);
  const sinNada = q.trim().length > 0 && pantallas.length === 0 && !hayRemotos && remoto.fase !== "buscando";

  return (
    <Modal open={abierto} onOpenChange={onOpenChange} titulo={t("shell.buscar.titulo")} tamano="md" notaPie={t("shell.buscar.ayuda")}>
      <Input
        ref={campo}
        type="search"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label={t("shell.buscar.campo")}
        placeholder={t("shell.buscar.campo")}
        data-testid="buscador-campo"
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            const primero = lista.current?.querySelector<HTMLElement>("a[href]");
            if (primero) {
              e.preventDefault();
              primero.focus();
            }
          } else if (e.key === "Enter") {
            const primero = lista.current?.querySelector<HTMLAnchorElement>("a[href]");
            if (primero) {
              e.preventDefault();
              primero.click();
            }
          }
        }}
      />
      <div
        ref={lista}
        className="flex flex-col gap-3"
        data-testid="buscador-resultados"
        onKeyDown={(e) => {
          const enlaces = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("a[href]"));
          if (e.key === "ArrowUp" && enlaces[0] === document.activeElement) {
            e.preventDefault();
            campo.current?.focus();
            return;
          }
          moverFocoConFlechas(e);
        }}
      >
        {pantallas.length > 0 ? (
          <section className="ds3-buscador-grupo" aria-label={t("shell.buscar.pantallas")}>
            <h3 className="ds3-buscador-titulo">{t("shell.buscar.pantallas")}</h3>
            <ul className="ds3-buscador-lista">
              {pantallas.map((p) => (
                <li key={p.id}>
                  <Link to={p.to} className="ds3-buscador-enlace" onClick={cerrar}>
                    <ArrowRight aria-hidden="true" strokeWidth={1.75} />
                    <span className="min-w-0 truncate">{p.titulo}</span>
                    {p.detalle ? <small>{p.detalle}</small> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {(["clientes", "pedidos", "productos"] as const).map(grupoRemoto)}
        <p className="ds3-buscador-nota" role="status" aria-live="polite">
          {sinNada
            ? t("shell.buscar.sinResultados", { q: q.trim() })
            : remoto.fase === "buscando"
              ? t("shell.buscar.buscando")
              : remoto.fase === "no_disponible"
                ? t("shell.buscar.noDisponible")
                : remoto.fase === "error"
                  ? t("shell.buscar.error")
                  : buscarRemoto && q.trim().length < BUSCAR_MINIMO
                    ? t("shell.buscar.minimo")
                    : ""}
        </p>
      </div>
    </Modal>
  );
}
