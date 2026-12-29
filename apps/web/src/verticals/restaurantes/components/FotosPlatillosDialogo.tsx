// Subir fotos de platillos: una (la del platillo que se tocó) o muchas a la vez. Cada archivo llega emparejado por su nombre, se ve recortado como quedará y nada
// se guarda hasta confirmar. Lo que falla se queda en la lista con su motivo; lo que ya subió, no se repite.
import { comun } from "@atiende/ui/i18n/comun";
import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { X } from "@atiende/ui/iconos";
import { Button, Callout, EncuadreFoto, FormDialog, FotoPlatillo, Selector, notify, useConfirm, useT } from "@atiende/ui";
import { restaurantesFotos } from "@atiende/ui/i18n/restaurantes/fotos";
import type { Product } from "../lib/catalog-client.ts";
import { emparejarFotos, FotoInvalidaError, MAX_FOTOS_POR_TANDA, quitarFotoPlatillo, recortarFoto, subirFotoPlatillo } from "../lib/fotos-platillo.ts";

export interface FotosPlatillosDialogoProps {
  /** `null` = cerrado; `todas` = varias a la vez; un producto = solo la suya. */
  readonly abierto: Product | "todas" | null;
  readonly productos: readonly Product[];
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly onCerrar: () => void;
  readonly onGuardado: () => void | Promise<void>;
}

interface Fila {
  readonly id: number;
  readonly archivo: File;
  readonly src: string;
  readonly productId: string;
  readonly parecido: boolean;
  readonly posicion: number;
  readonly error: string | null;
}

let siguiente = 0;

export function FotosPlatillosDialogo({ abierto, productos, apiBaseUrl, token, propertyId, onCerrar, onGuardado }: FotosPlatillosDialogoProps) {
  const t = useT(comun, restaurantesFotos);
  const [filas, setFilas] = useState<readonly Fila[]>([]);
  const [guardando, setGuardando] = useState<number | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const { confirmar, dialogo } = useConfirm();
  const fijo = abierto !== null && abierto !== "todas" ? abierto : null;
  const porId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);
  const porNombre = useMemo(() => [...productos].sort((a, b) => a.name.localeCompare(b.name, "es")), [productos]);

  const vivas = useRef(filas);
  vivas.current = filas;
  useEffect(() => {
    if (abierto !== null) return;
    vivas.current.forEach((f) => URL.revokeObjectURL(f.src));
    setFilas([]);
    setAviso(null);
  }, [abierto]);
  useEffect(() => () => vivas.current.forEach((f) => URL.revokeObjectURL(f.src)), []);

  function agregar(lista: FileList | null) {
    const elegidos = [...(lista ?? [])];
    if (entrada.current) entrada.current.value = "";
    if (elegidos.length === 0) return;
    const fila = (archivo: File, productId: string, parecido: boolean): Fila => ({ id: (siguiente += 1), archivo, src: URL.createObjectURL(archivo), productId, parecido, posicion: 50, error: null });
    if (fijo) {
      filas.forEach((f) => URL.revokeObjectURL(f.src));
      setFilas([fila(elegidos[0]!, fijo.id, false)]);
      return;
    }
    const caben = elegidos.slice(0, Math.max(0, MAX_FOTOS_POR_TANDA - filas.length));
    setAviso(caben.length < elegidos.length ? t("restaurantes.fotos.tope", { max: MAX_FOTOS_POR_TANDA }) : null);
    const ocupados = new Set(filas.map((f) => f.productId));
    const pares = emparejarFotos(caben.map((f) => f.name), productos.filter((p) => !ocupados.has(p.id)));
    setFilas([...filas, ...caben.map((f, i) => fila(f, pares[i]!.productId ?? "", pares[i]!.certeza === "parecido"))]);
  }

  const cambiar = (id: number, parche: Partial<Fila>) => setFilas((fs) => fs.map((f) => (f.id === id ? { ...f, ...parche } : f)));
  const sacar = (id: number) =>
    setFilas((fs) => {
      const f = fs.find((x) => x.id === id);
      if (f) URL.revokeObjectURL(f.src);
      return fs.filter((x) => x.id !== id);
    });

  const veces = new Map<string, number>();
  for (const f of filas) if (f.productId) veces.set(f.productId, (veces.get(f.productId) ?? 0) + 1);
  const repetida = (f: Fila) => f.productId !== "" && (veces.get(f.productId) ?? 0) > 1;
  const listas = filas.filter((f) => f.productId !== "");
  const hayRepetidas = filas.some(repetida);

  async function guardar() {
    if (listas.length === 0 || hayRepetidas) return;
    let hechas = 0;
    setGuardando(0);
    for (const f of listas) {
      try {
        await subirFotoPlatillo(fetch, apiBaseUrl, token, propertyId, f.productId, await recortarFoto(f.archivo, f.posicion));
        sacar(f.id);
        hechas += 1;
        setGuardando(hechas);
      } catch (err) {
        cambiar(f.id, { error: err instanceof FotoInvalidaError ? t(`restaurantes.fotos.error.${err.motivo}`) : err instanceof Error ? err.message : t("restaurantes.fotos.error.subir") });
      }
    }
    setGuardando(null);
    if (hechas > 0) {
      notify.success(t("restaurantes.fotos.guardadas", { count: hechas }));
      await onGuardado();
    }
    if (hechas === filas.length) onCerrar();
  }

  async function quitar(p: Product) {
    if (!(await confirmar({ titulo: t("restaurantes.fotos.quitarTitulo", { nombre: p.name }), descripcion: t("restaurantes.fotos.quitarTexto"), confirmar: t("restaurantes.fotos.quitar"), tono: "danger" }))) return;
    try {
      await quitarFotoPlatillo(fetch, apiBaseUrl, token, propertyId, p.id);
      notify.success(t("restaurantes.fotos.quitada"));
      await onGuardado();
      onCerrar();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.fotos.error.subir"));
    }
  }

  const ocupado = guardando !== null;
  const boton = (
    <Button type="button" variant="outline" disabled={ocupado} onClick={() => entrada.current?.click()}>
      <ImagePlus />
      {t(fijo ? "restaurantes.fotos.elegirUna" : filas.length > 0 ? "restaurantes.fotos.agregarMas" : "restaurantes.fotos.elegir")}
    </Button>
  );

  return (
    <>
      <FormDialog
        open={abierto !== null}
        onOpenChange={(si) => (si || ocupado ? undefined : onCerrar())}
        titulo={fijo ? t("restaurantes.fotos.tituloUna", { nombre: fijo.name }) : t("restaurantes.fotos.titulo")}
        subtitulo={t(fijo ? "restaurantes.fotos.subUna" : "restaurantes.fotos.sub")}
        anchoClase="max-w-2xl"
        onGuardar={() => void guardar()}
        guardando={ocupado}
        guardarDeshabilitado={listas.length === 0 || hayRepetidas}
        textoBotonGuardar={ocupado ? t("restaurantes.fotos.guardando", { n: guardando, total: listas.length }) : listas.length === 0 ? t("comun.guardar") : t("restaurantes.fotos.guardar", { count: listas.length })}
        bloquearCierre={ocupado}
      >
        <div className="grid gap-4">
          <input ref={entrada} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple={!fijo} className="sr-only" tabIndex={-1} aria-label={t("restaurantes.fotos.elegir")} data-testid="fotos-entrada" onChange={(e) => agregar(e.target.files)} />
          {aviso ? <Callout tone="warning">{aviso}</Callout> : null}
          {fijo && filas.length === 0 ? (
            <div className="flex flex-wrap items-center gap-4">
              <FotoPlatillo src={fijo.imageUrl} tamano={72} nombre={fijo.name} categoria={fijo.categoryName} />
              <div className="flex flex-wrap gap-2">
                {boton}
                {fijo.imageUrl ? (
                  <Button type="button" variant="ghost" onClick={() => void quitar(fijo)}>
                    {t("restaurantes.fotos.quitar")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <div>{boton}</div>
          )}
          {!fijo && filas.length === 0 ? <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.fotos.consejo")}</p> : null}
          {filas.length > 0 ? (
            <ul className="m-0 grid list-none gap-0 divide-y divide-border p-0" aria-label={t("restaurantes.fotos.lista")}>
              {filas.map((f) => {
                const p = porId.get(f.productId);
                const nota = f.error ?? (repetida(f) ? t("restaurantes.fotos.repetida") : f.productId === "" ? t("restaurantes.fotos.faltaPlatillo") : null);
                return (
                  <li key={f.id} className="flex items-start gap-4 py-3 first:pt-0" data-testid="foto-fila">
                    <EncuadreFoto src={f.src} posicion={f.posicion} onPosicion={(posicion) => cambiar(f.id, { posicion })} etiqueta={t("restaurantes.fotos.encuadre", { archivo: f.archivo.name })} disabled={ocupado} />
                    <div className="grid min-w-0 flex-1 gap-1.5">
                      <p className="m-0 truncate text-xs text-muted-foreground">{f.archivo.name}</p>
                      {fijo ? null : (
                        <Selector value={f.productId} disabled={ocupado} aria-label={t("restaurantes.fotos.platilloDe", { archivo: f.archivo.name })} onChange={(e) => cambiar(f.id, { productId: e.target.value, parecido: false, error: null })}>
                          <option value="">{t("restaurantes.fotos.eligePlatillo")}</option>
                          {porNombre.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name}
                            </option>
                          ))}
                        </Selector>
                      )}
                      {nota ? (
                        <p className={f.error || repetida(f) ? "m-0 text-xs font-medium text-destructive" : "m-0 text-xs font-medium text-warning"} role={f.error ? "alert" : undefined}>
                          {nota}
                        </p>
                      ) : f.parecido ? (
                        <p className="m-0 text-xs font-medium text-warning">{t("restaurantes.fotos.revisa")}</p>
                      ) : p?.imageUrl ? (
                        <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.fotos.reemplaza")}</p>
                      ) : null}
                    </div>
                    <Button type="button" size="icon-sm" variant="ghost" disabled={ocupado} aria-label={t("restaurantes.fotos.sacar", { archivo: f.archivo.name })} onClick={() => sacar(f.id)}>
                      <X />
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </FormDialog>
      {dialogo}
    </>
  );
}
