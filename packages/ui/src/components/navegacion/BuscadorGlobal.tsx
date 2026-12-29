// Buscador Ctrl K (rediseño estilo Skipper, 14-dic-2026; spec sistema-visual.md §c.4).
//
// `Modal` md de @atiende/ui con un campo y resultados agrupados en listas de ENLACES (sin role="listbox"): flecha abajo baja del campo
// al primer resultado, flechas mueven el foco real, Enter abre y Esc cierra (Radix devuelve el foco). Pantallas: filtro local sin
// acentos sobre las mismas `sections` del menu. Clientes, pedidos y productos: `buscarRemoto` (endpoint real con RLS) con 250 ms entre
// teclas y cancelacion de la consulta anterior; si el servidor dice que no esta disponible o falla, se dice tal cual y las pantallas
// siguen funcionando.
import * as React from "react";
import { Link } from "react-router-dom";
import { History } from "lucide-react";
import { ArrowRight, Package, Receipt, User } from "../../iconos.ts";
import { Modal } from "../ui/drawer";
import { Input } from "../ui/input";
import type { SidebarSection } from "./tipos";
import { moverFocoConFlechas } from "./foco";
import { useT } from "../../i18n/proveedor";
import { shell } from "../../i18n/mensajes/shell.ts";
import { sinAcentos } from "../../lib/sin-acentos";

export interface ResultadoBusqueda {
  readonly id: string;
  readonly titulo: string;
  readonly detalle?: string;
  readonly to: string;
}

/** Pantalla fuera del menu que tambien se puede buscar. */
export interface DestinoBusqueda {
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
  /** Destinos que no son del menu (cuenta, pestañas de una consola): solo aparecen al escribir. */
  readonly destinos?: readonly DestinoBusqueda[];
  readonly buscarRemoto?: (q: string, senal: AbortSignal) => Promise<RespuestaBusquedaRemota>;
  /** Los últimos pedidos o clientes que abrió esta persona, ya con su nombre. Se piden al abrir, sin nada escrito. */
  readonly recientes?: () => Promise<readonly ResultadoBusqueda[]>;
}

export const BUSCAR_ESPERA_MS = 250;
export const BUSCAR_MINIMO = 2;

export { sinAcentos };

/** Pantallas del menu cuyo nombre o grupo contiene la consulta (sin acentos); sin consulta, todas las del menu. Sin duplicados por ruta. */
export function filtrarPantallas(sections: readonly SidebarSection[], q: string, destinos: readonly DestinoBusqueda[] = []): ResultadoBusqueda[] {
  const n = sinAcentos(q);
  const vistos = new Set<string>();
  const salida: ResultadoBusqueda[] = [];
  for (const s of sections) {
    for (const it of s.items) {
      // Las pestañas tambien se buscan: «Productos · Disponibilidad».
      const destinos = it.pestanas?.length ? it.pestanas.map((p) => ({ to: p.to, label: p.to === it.to ? it.label : `${it.label} · ${p.label}` })) : [it];
      for (const d of destinos) {
        if (vistos.has(d.to)) continue;
        if (n && !sinAcentos(d.label).includes(n) && !sinAcentos(s.title).includes(n)) continue;
        vistos.add(d.to);
        salida.push({ id: d.to, titulo: d.label, detalle: s.title, to: d.to });
      }
    }
  }
  if (n) {
    for (const d of destinos) {
      if (vistos.has(d.to) || !sinAcentos(`${d.titulo} ${d.detalle ?? ""}`).includes(n)) continue;
      vistos.add(d.to);
      salida.push({ id: d.to, titulo: d.titulo, detalle: d.detalle, to: d.to });
    }
  }
  return salida;
}

type EstadoRemoto = { fase: "inactivo" } | { fase: "buscando" } | { fase: "listo"; grupos: Partial<Record<GrupoRemoto, readonly ResultadoBusqueda[]>> } | { fase: "no_disponible" } | { fase: "error" };

const ICONO_GRUPO = { clientes: User, pedidos: Receipt, productos: Package } as const;
const TITULO_GRUPO = { clientes: "shell.buscar.clientes", pedidos: "shell.buscar.pedidos", productos: "shell.buscar.productos" } as const;

export function BuscadorGlobal({ abierto, onOpenChange, sections, destinos, buscarRemoto, recientes }: BuscadorGlobalProps) {
  const t = useT(shell);
  const [q, setQ] = React.useState("");
  const [remoto, setRemoto] = React.useState<EstadoRemoto>({ fase: "inactivo" });
  const campo = React.useRef<HTMLInputElement>(null);
  const lista = React.useRef<HTMLDivElement>(null);
  // La funcion de quien llama puede cambiar en cada render del shell (avisos, sesion): se lee de una ref para no repetir la busqueda.
  const remotoRef = React.useRef(buscarRemoto);
  remotoRef.current = buscarRemoto;
  const hayRemoto = buscarRemoto !== undefined;
  const recientesRef = React.useRef(recientes);
  recientesRef.current = recientes;
  const [ultimos, setUltimos] = React.useState<readonly ResultadoBusqueda[]>([]);
  React.useEffect(() => {
    if (!abierto) return undefined;
    let vivo = true;
    setUltimos([]);
    // Es una comodidad: si falla, el buscador sigue igual.
    recientesRef.current?.().then((r) => vivo && setUltimos(r.slice(0, 5)), () => undefined);
    return () => {
      vivo = false;
    };
  }, [abierto]);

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

  const pantallas = filtrarPantallas(sections, q, destinos).slice(0, 8);
  const cerrar = () => onOpenChange(false);
  const grupoRemoto = (g: GrupoRemoto) => {
    if (remoto.fase !== "listo") return null;
    const items = remoto.grupos[g] ?? [];
    if (items.length === 0) return null;
    const Icono = ICONO_GRUPO[g];
    return (
      <section key={g} className="sk-res-g" aria-label={t(TITULO_GRUPO[g])}>
        <h3 className="sk-r-t">{t(TITULO_GRUPO[g])}</h3>
        <ul className="grid">
          {items.map((r) => (
            <li key={r.id}>
              <Link to={r.to} className="sk-r" onClick={cerrar}>
                <Icono aria-hidden="true" className="size-4 text-primary" strokeWidth={1.8} />
                <span className="min-w-0 truncate">{r.titulo}</span>
                {r.detalle ? <em>{r.detalle}</em> : null}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  // Solo números es un folio o un teléfono: eso va primero, no el nombre de una pantalla.
  const soloNumeros = /^[\d\s+()-]+$/.test(q.trim()) && q.trim() !== "";
  const hayRemotos = remoto.fase === "listo" && (["clientes", "pedidos", "productos"] as const).some((g) => (remoto.grupos[g] ?? []).length > 0);
  const sinNada = q.trim().length > 0 && pantallas.length === 0 && !hayRemotos && (remoto.fase === "listo" || remoto.fase === "inactivo");

  return (
    <Modal open={abierto} onOpenChange={onOpenChange} titulo={t("shell.buscar.titulo")} tamano="md" notaPie={t("shell.buscar.ayuda")}>
      <Input
        ref={campo}
        className="shrink-0"
        type="search"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label={t(buscarRemoto ? "shell.buscar.campo" : "shell.buscar.campoPantallas")}
        placeholder={t(buscarRemoto ? "shell.buscar.campo" : "shell.buscar.campoPantallas")}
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
        {q.trim() === "" && ultimos.length > 0 ? (
          <section className="sk-res-g" aria-label={t("shell.buscar.recientes")} data-testid="buscador-recientes">
            <h3 className="sk-r-t">{t("shell.buscar.recientes")}</h3>
            <ul className="grid">
              {ultimos.map((r) => (
                <li key={r.id}>
                  <Link to={r.to} className="sk-r" onClick={cerrar}>
                    <History aria-hidden="true" className="size-4 text-primary" strokeWidth={1.8} />
                    <span className="min-w-0 truncate">{r.titulo}</span>
                    {r.detalle ? <em>{r.detalle}</em> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {soloNumeros ? (["pedidos", "clientes"] as const).map(grupoRemoto) : null}
        {pantallas.length > 0 ? (
          <section className="sk-res-g" aria-label={t("shell.buscar.pantallas")}>
            <h3 className="sk-r-t">{t("shell.buscar.pantallas")}</h3>
            <ul className="grid">
              {pantallas.map((p) => (
                <li key={p.id}>
                  <Link to={p.to} className="sk-r" onClick={cerrar}>
                    <ArrowRight aria-hidden="true" className="size-4 text-primary" strokeWidth={1.8} />
                    <span className="min-w-0 truncate">{p.titulo}</span>
                    {p.detalle ? <em>{p.detalle}</em> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {(soloNumeros ? (["productos"] as const) : (["clientes", "pedidos", "productos"] as const)).map(grupoRemoto)}
        <p className="muted sm empty:hidden" role="status" aria-live="polite">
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
