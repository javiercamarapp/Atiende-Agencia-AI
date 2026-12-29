// Productos/Categorías (Fase 5) — CRUD real: alta/edición de categoría y producto,
// y activar/desactivar+precio de un producto EN esta sucursal (branch_products, la
// fuente real de precio/disponibilidad que ya consulta el flujo de pedido/agente —
// ver admin-catalog.ts).
//
// Presentación real desde esta ronda: los `style={{...}}` inline de antes pasan a los
// primitivos de `@atiende/ui` — `Card`/`CardHeader`/`CardContent` para los dos
// formularios de alta (UNI-C: ahora `FormDialog`/`FormField` abiertos desde los CTA de cabecera), `Input`/`Selector` para sus campos,
// `Checkbox` para las marcas, `Button` para enviar, `Badge` para las
// categorías existentes y para el estado "Disponible / No disponible", y `Table` para
// el catálogo. TODO el CRUD/estado de abajo es el MISMO: solo cambia el JSX.
import { useEffect, useState } from "react";
import {
  Button,
  Callout,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Chips,
  DataTable,
  EstadoError,
  EstadoVacio,
  FormDialog,
  FormField,
  FotoPlatillo,
  Input,
  Selector,
  PageContainer,
  PageHeader,
  Textarea,
  formatMoney,
  notify,
  useT,
} from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesProductos } from "@atiende/ui/i18n/restaurantes/productos";
import { restaurantesFotos } from "@atiende/ui/i18n/restaurantes/fotos";
import { FileUp, FolderPlus, ImagePlus } from "lucide-react";
import { CircleAlert, Pencil, Plus } from "@atiende/ui/iconos";
import {
  createCategory,
  createProduct,
  fetchCategories,
  fetchProducts,
  setBranchAvailability,
  updateProduct, slugDeNombre } from "../lib/catalog-client.ts";
import type { Category, Product } from "../lib/catalog-client.ts";
import { AliasChips } from "../components/AliasChips.tsx";
import { CategoriasCatalogo } from "../components/CategoriasCatalogo.tsx";
import { EditarProductoDialog } from "../components/EditarProductoDialog.tsx";
import { FotosPlatillosDialogo } from "../components/FotosPlatillosDialogo.tsx";
import { ImportarMenuDialog } from "../components/ImportarMenuDialog.tsx";
import { marcarAgotadoHastaManana } from "../lib/autopiloto-client.ts";
import { fetchFotosCatalogo } from "../lib/fotos-platillo.ts";
import { fetchNoDomicilio, setNoDomicilio } from "../lib/modelo-pm-client.ts";
import type { NoDomicilioMarks } from "../lib/modelo-pm-client.ts";
import { puedeEn } from "../lib/permisos.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

/** Lo agotado (se vende aquí, pero hoy no) va arriba; luego lo disponible y al final lo que esta sucursal no vende (puro: con test). */
export const estaAgotado = (p: Pick<Product, "branch">): boolean => p.branch !== null && !p.branch.isAvailable;
export function ordenarCatalogo(productos: readonly Product[]): Product[] {
  const lugar = (p: Product) => (p.branch === null ? 2 : estaAgotado(p) ? 0 : 1);
  return [...productos].sort((a, b) => lugar(a) - lugar(b));
}

/** Filtros propios del catálogo; el resto de los valores es el `id` de una categoría. */
const TODOS = "*";
const AGOTADOS = "!";
const SIN_FOTO = "?";

export function ProductosPage({ apiBaseUrl, token, propertyId, role }: RestaurantesShellContext) {
  // PL-23: el staff (cajero/cocina) ve el menu y marca agotado/disponible; precios y alta/edicion del catalogo son de owner/admin.
  const t = useT(restaurantesProductos, restaurantesFotos);
  const puedeEditarCatalogo = puedeEn(role, "catalogo.precio");
  const formatos = useFormatos();
  /** `YYYY-MM-DD` -> «28 dic» (al mediodia: sin corrimiento de zona). */
  const diaMes = (fecha: string) => formatos.fecha(`${fecha}T12:00:00`, "diaMes");
  const [categories, setCategories] = useState<readonly Category[] | null>(null);
  const [products, setProducts] = useState<readonly Product[] | null>(null);
  const [filtro, setFiltro] = useState(TODOS);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  // Alta autoservicio: importar el menu completo (PDF, foto o CSV) con revision antes de guardar.
  const [dialogoImportar, setDialogoImportar] = useState(false);
  // Fotos: `puedeSubir` lo dice el servidor (base con la migracion 223); sin eso no se ofrece un boton que fallaria.
  const [puedeSubir, setPuedeSubir] = useState(false);
  const [fotos, setFotos] = useState<Product | "todas" | null>(null);
  // Marcas "no se vende a domicilio" (modelo PM, migración 023). `null` = no disponibles (base sin
  // migrar o sin permiso): la UI oculta esos controles en vez de mostrar un estado falso.
  const [marks, setMarks] = useState<NoDomicilioMarks | null>(null);

  const [newCatName, setNewCatName] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  // Alta de categoría y de producto: FormDialog abierto desde el CTA de cabecera. El error del servidor se pinta DENTRO del diálogo
  // (el global `error` quedaría tapado por el modal); los campos vacíos se marcan en su FormField.
  const [dialogoCategoria, setDialogoCategoria] = useState(false);
  const [errorCategoria, setErrorCategoria] = useState<string | null>(null);
  const [erroresCategoria, setErroresCategoria] = useState<{ nombre?: string }>({});

  const [newProdName, setNewProdName] = useState("");
  const [newProdPrice, setNewProdPrice] = useState("");
  const [newProdCategoryId, setNewProdCategoryId] = useState("");
  const [newProdDescription, setNewProdDescription] = useState("");
  const [newProdAlias, setNewProdAlias] = useState<readonly string[]>([]);
  const [newProdBorradorAlias, setNewProdBorradorAlias] = useState("");
  // Producto abierto en el diálogo de edición (nombre, descripción, categoría, alias, disponibilidad).
  const [productoEditando, setProductoEditando] = useState<Product | null>(null);
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [dialogoProducto, setDialogoProducto] = useState(false);
  const [errorProducto, setErrorProducto] = useState<string | null>(null);
  const [erroresProducto, setErroresProducto] = useState<{ nombre?: string; precio?: string }>({});

  async function load() {
    setError(null);
    try {
      const [cats, prods] = await Promise.all([fetchCategories(fetch, apiBaseUrl, token, propertyId), fetchProducts(fetch, apiBaseUrl, token, propertyId)]);
      setCategories(cats);
      setProducts(ordenarCatalogo(prods));
      setMarks(await fetchNoDomicilio(fetch, apiBaseUrl, token, propertyId).catch(() => null));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.productos.error.cargar"));
    }
  }

  useEffect(() => {
    void load();
  }, [apiBaseUrl, token, propertyId]);

  useEffect(() => {
    if (!puedeEditarCatalogo) return undefined;
    let vivo = true;
    void fetchFotosCatalogo(fetch, apiBaseUrl, token, propertyId).then((f) => vivo && setPuedeSubir(f.subida));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, puedeEditarCatalogo]);

  function abrirCategoria() {
    setNewCatName("");
    setErrorCategoria(null);
    setErroresCategoria({});
    setDialogoCategoria(true);
  }

  async function handleCreateCategory() {
    // La clave tecnica sale del nombre: nadie tiene que escribirla.
    const slug = slugDeNombre(newCatName);
    setErroresCategoria(slug ? {} : { nombre: t("restaurantes.productos.error.nombreCategoria") });
    if (!slug) return;
    setCreatingCategory(true);
    setErrorCategoria(null);
    setError(null);
    try {
      await createCategory(fetch, apiBaseUrl, token, propertyId, { name: newCatName.trim(), slug });
      setNewCatName("");
      setDialogoCategoria(false);
      await load();
    } catch (err) {
      setErrorCategoria(err instanceof Error ? err.message : t("restaurantes.productos.error.crearCategoria"));
    } finally {
      setCreatingCategory(false);
    }
  }

  function abrirProducto() {
    setNewProdName("");
    setNewProdPrice("");
    setNewProdCategoryId("");
    setNewProdDescription("");
    setNewProdAlias([]);
    setNewProdBorradorAlias("");
    setErrorProducto(null);
    setErroresProducto({});
    setDialogoProducto(true);
  }

  async function handleCreateProduct() {
    const price = Number(newProdPrice);
    const faltantes = {
      nombre: newProdName.trim() ? undefined : t("restaurantes.productos.error.nombreProducto"),
      precio: newProdPrice.trim() !== "" && Number.isFinite(price) && price >= 0 ? undefined : t("restaurantes.productos.error.precioBase"),
    };
    setErroresProducto(faltantes);
    if (faltantes.nombre || faltantes.precio) return;
    if (newProdBorradorAlias.trim() !== "") {
      setErrorProducto(t("restaurantes.productos.error.aliasSinAgregar", { alias: newProdBorradorAlias.trim() }));
      return;
    }
    setCreatingProduct(true);
    setErrorProducto(null);
    setError(null);
    try {
      await createProduct(fetch, apiBaseUrl, token, propertyId, {
        name: newProdName.trim(),
        price,
        categoryId: newProdCategoryId || null,
        ...(newProdDescription.trim() ? { description: newProdDescription.trim() } : {}),
        ...(newProdAlias.length > 0 ? { searchKeywords: newProdAlias } : {}),
      });
      setNewProdName("");
      setNewProdPrice("");
      setNewProdCategoryId("");
      setNewProdDescription("");
      setNewProdAlias([]);
      setDialogoProducto(false);
      await load();
    } catch (err) {
      setErrorProducto(err instanceof Error ? err.message : t("restaurantes.productos.error.crearProducto"));
    } finally {
      setCreatingProduct(false);
    }
  }

  async function handleToggleAvailability(product: Product) {
    setSavingId(product.id);
    setError(null);
    try {
      const nextAvailable = !(product.branch?.isAvailable ?? false);
      // Solo `isAvailable`: el servidor conserva el precio de la sucursal (o el precio base al dar de alta) y un staff no puede mandar precio.
      await setBranchAvailability(fetch, apiBaseUrl, token, propertyId, product.id, { isAvailable: nextAvailable });
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.productos.error.disponibilidad"));
    } finally {
      setSavingId(null);
    }
  }

  // Autopiloto (migracion 050): "agotado solo por hoy". El servidor lo deja no disponible y lo repone al cambiar el dia de negocio de la sucursal
  // (zona horaria de la sucursal), con bitacora; el agente ya respeta `is_available`.
  async function handleAgotadoHastaManana(product: Product) {
    setSavingId(product.id);
    setError(null);
    try {
      const r = await marcarAgotadoHastaManana(fetch, apiBaseUrl, token, propertyId, product.id);
      notify.success(t("restaurantes.productos.agotadoToast", { producto: product.name, fecha: diaMes(r.agotadoHasta) }));
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.productos.error.agotado"));
    } finally {
      setSavingId(null);
    }
  }

  async function handlePriceChange(product: Product, campo: HTMLInputElement) {
    const anterior = product.branch?.price ?? product.price;
    const texto = campo.value.trim();
    const price = Number(texto);
    // Vacio no es 0: se avisa y se vuelve al precio de antes, sin guardar nada.
    if (texto === "" || !Number.isFinite(price) || price < 0) {
      campo.value = String(anterior);
      notify.error(t("restaurantes.productos.error.precioInvalido", { producto: product.name }));
      return;
    }
    // Solo pasar por el campo no es un cambio.
    if (price === anterior) return;
    setSavingId(product.id);
    try {
      // Solo el precio: mandar tambien la disponibilidad cancelaba la reposicion de lo agotado por hoy. Sin alta en la sucursal se crea apagado,
      // para que ponerle precio no lo ponga a la venta.
      await setBranchAvailability(fetch, apiBaseUrl, token, propertyId, product.id, product.branch === null ? { price, isAvailable: false } : { price });
      notify.success(t("restaurantes.productos.precioGuardado", { producto: product.name, precio: `$${formatMoney(price)}` }));
      await load();
    } catch (err) {
      campo.value = String(anterior);
      notify.error(err instanceof Error ? err.message : t("restaurantes.productos.error.precio"));
    } finally {
      setSavingId(null);
    }
  }

  async function handleToggleNoDomicilio(kind: "productos" | "categorias", id: string, current: boolean) {
    setSavingId(id);
    setError(null);
    try {
      await setNoDomicilio(fetch, apiBaseUrl, token, propertyId, kind, id, !current);
      setMarks(await fetchNoDomicilio(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.productos.error.domicilio"));
    } finally {
      setSavingId(null);
    }
  }

  async function handleTogglePopular(product: Product) {
    setSavingId(product.id);
    setError(null);
    try {
      await updateProduct(fetch, apiBaseUrl, token, propertyId, product.id, { isPopular: !product.isPopular });
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.productos.error.producto"));
    } finally {
      setSavingId(null);
    }
  }

  const todos = products ?? [];
  // Solo categorías con productos: un filtro que no lleva a nada estorba. Agotados se ofrece cuando hay.
  const agotados = todos.filter(estaAgotado).length;
  const sinFoto = todos.filter((p) => !p.imageUrl).length;
  const filtros = [
    { id: TODOS, texto: t("restaurantes.productos.filtro.todos"), n: todos.length },
    ...(agotados > 0 || filtro === AGOTADOS ? [{ id: AGOTADOS, texto: t("restaurantes.productos.filtro.agotados"), n: agotados }] : []),
    ...(puedeSubir && (sinFoto > 0 || filtro === SIN_FOTO) ? [{ id: SIN_FOTO, texto: t("restaurantes.fotos.sinFoto"), n: sinFoto }] : []),
    ...(categories ?? []).map((c) => ({ id: c.id, texto: c.name, n: todos.filter((p) => p.categoryId === c.id).length })).filter((c) => c.n > 0 || c.id === filtro),
  ];
  const visibles = filtro === TODOS ? todos : todos.filter((p) => (filtro === AGOTADOS ? estaAgotado(p) : filtro === SIN_FOTO ? !p.imageUrl : p.categoryId === filtro));

  return (
    <PageContainer padding="none">
      <PageHeader
        titulo={t("restaurantes.productos.titulo")}
        acciones={
          puedeEditarCatalogo ? (
            <>
              {/* Sale al leer el catálogo: va primero para no empujar a los demás. */}
              {puedeSubir && todos.length > 0 ? (
                <Button type="button" variant="outline" onClick={() => setFotos("todas")}>
                  <ImagePlus />
                  {t("restaurantes.fotos.subir")}
                </Button>
              ) : null}
              <Button type="button" variant="outline" onClick={() => setDialogoImportar(true)}>
                <FileUp />
                {t("restaurantes.productos.importarMenu")}
              </Button>
              <Button type="button" variant="outline" onClick={abrirCategoria}>
                <FolderPlus />
                {t("restaurantes.productos.nuevaCategoria")}
              </Button>
              <Button type="button" onClick={abrirProducto}>
                <Plus />
                {t("restaurantes.productos.nuevoProducto")}
              </Button>
            </>
          ) : undefined
        }
      />

      {error && <EstadoError mensaje={error} onReintentar={() => void load()} />}

      {puedeEditarCatalogo ? null : (
        <Callout tone="info">{t("restaurantes.productos.soloStaff")}</Callout>
      )}

      <div className="grid items-start gap-[var(--gap)] min-[1181px]:grid-cols-[minmax(0,1fr)_290px]">
      {(products || !error) &&
        (products?.length === 0 ? (
          <Card>
            <CardContent>
              <EstadoVacio imagen="carta" titulo={t("restaurantes.productos.sinProductos")} mensaje={t("restaurantes.productos.sinProductosMensaje")} />
            </CardContent>
          </Card>
        ) : (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>{t("restaurantes.productos.catalogo")}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {filtros.length > 2 ? (
              <div className="px-[18px] pb-2.5 max-md:overflow-x-auto max-md:[&>.chips]:w-max max-md:[&>.chips]:flex-nowrap">
                <Chips etiqueta={t("restaurantes.productos.filtro.etiqueta")} items={filtros} valor={filtro} onCambia={setFiltro} />
              </div>
            ) : null}
            {products && visibles.length === 0 ? (
              <p role="status" className="m-0 flex flex-wrap items-center gap-3 px-[18px] pb-4 pt-2 text-ui text-muted-foreground">
                {t("restaurantes.productos.filtro.vacio")}
                <Button type="button" size="sm" variant="outline" onClick={() => setFiltro(TODOS)}>
                  {t("restaurantes.productos.filtro.quitar")}
                </Button>
              </p>
            ) : (
            <DataTable<Product>
              key={filtro}
              etiqueta={t("restaurantes.productos.tablaEtiqueta")}
              filas={visibles}
              obtenerId={(p) => p.id}
              estado={products ? "ok" : "loading"}
              paginacion={{ tamano: 25 }}
              columnas={[
                {
                  id: "producto",
                  encabezado: t("restaurantes.productos.col.producto"),
                  principal: true,
                  className: "min-w-52 max-[860px]:min-w-36",
                  valorOrden: (p) => p.name,
                  celda: (p) => (
                    <span className="flex items-center gap-3">
                      {puedeSubir ? (
                        <button type="button" className="foto-boton" aria-label={t(p.imageUrl ? "restaurantes.fotos.cambiarDe" : "restaurantes.fotos.ponerA", { nombre: p.name })} onClick={() => setFotos(p)}>
                          <FotoPlatillo src={p.imageUrl} tamano={56} nombre={p.name} categoria={p.categoryName} />
                          <span className="foto-boton-i" aria-hidden="true">
                            {p.imageUrl ? <Pencil /> : <Plus />}
                          </span>
                        </button>
                      ) : (
                        <FotoPlatillo src={p.imageUrl} tamano={56} nombre={p.name} categoria={p.categoryName} />
                      )}
                      <span className="min-w-0">
                        <span className="block font-medium text-foreground">{p.name}</span>
                        <span className="block text-xs text-muted-foreground">{p.categoryName ?? t("restaurantes.productos.sinCategoriaFila")}</span>
                      </span>
                    </span>
                  ),
                },
                {
                  id: "disponible",
                  encabezado: t("restaurantes.productos.col.estado"),
                  valorOrden: (p) => (p.branch === null ? 2 : estaAgotado(p) ? 0 : 1),
                  celda: (p) => (
                    <span className="inline-flex items-center gap-1 max-md:flex-wrap max-md:justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className={estaAgotado(p) ? "text-warning" : undefined}
                        aria-pressed={p.branch?.isAvailable ?? false}
                        onClick={() => void handleToggleAvailability(p)}
                        disabled={savingId === p.id || (!puedeEditarCatalogo && p.branch === null)}
                        title={!puedeEditarCatalogo && p.branch === null ? t("restaurantes.productos.activarPrimero") : undefined}
                      >
                        {estaAgotado(p) ? <CircleAlert aria-hidden="true" /> : null}
                        {!p.branch?.isAvailable && p.branch?.agotadoHasta
                          ? t("restaurantes.productos.agotadoHastaFecha", { fecha: diaMes(p.branch.agotadoHasta) })
                          : t(p.branch?.isAvailable ? "restaurantes.productos.disponible" : "restaurantes.productos.noDisponible")}
                      </Button>
                      {p.branch?.isAvailable ? (
                        <Button type="button" size="sm" variant="ghost" disabled={savingId === p.id} title={t("restaurantes.productos.seRepone")} onClick={() => void handleAgotadoHastaManana(p)}>
                          {t("restaurantes.productos.agotadoHastaManana")}
                        </Button>
                      ) : null}
                    </span>
                  ),
                },
                {
                  id: "precio",
                  encabezado: t("restaurantes.productos.col.precio"),
                  celda: (p) =>
                    puedeEditarCatalogo ? (
                      <div className="flex max-w-48 flex-col gap-1 max-md:items-end">
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          aria-label={t("restaurantes.productos.precioAria", { nombre: p.name })}
                          defaultValue={p.branch?.price ?? p.price}
                          onBlur={(e) => void handlePriceChange(p, e.currentTarget)}
                          disabled={savingId === p.id}
                          className="w-20 lg:w-[100px]"
                        />
                        {p.branch === null && <span className="text-xs text-muted-foreground">{t("restaurantes.productos.precioBaseNota", { precio: formatMoney(p.price) })}</span>}
                      </div>
                    ) : (
                      <span className="text-foreground">${formatMoney(p.branch?.price ?? p.price)}</span>
                    ),
                },
                {
                  id: "popular",
                  encabezado: t("restaurantes.productos.col.popular"),
                  celda: (p) => <Checkbox aria-label={t("restaurantes.productos.marcarPopular", { nombre: p.name })} checked={p.isPopular} onChange={() => void handleTogglePopular(p)} disabled={savingId === p.id || !puedeEditarCatalogo} />,
                },
                ...(marks
                  ? [
                      {
                        id: "no-domicilio",
                        encabezado: t("restaurantes.productos.col.noDomicilio"),
                        className: "th-doble",
                        celda: (p: Product) => (
                          <Checkbox
                            aria-label={t("restaurantes.productos.noDomicilioAria", { nombre: p.name })}
                            checked={marks.productIds.includes(p.id)}
                            onChange={() => void handleToggleNoDomicilio("productos", p.id, marks.productIds.includes(p.id))}
                            disabled={savingId === p.id || !puedeEditarCatalogo}
                          />
                        ),
                      },
                    ]
                  : []),
                ...(puedeEditarCatalogo
                  ? [
                      {
                        id: "editar",
                        encabezado: "",
                        alinear: "right" as const,
                        className: "col-fija-der",
                        celda: (p: Product) => (
                          <Button type="button" size="icon-sm" variant="ghost" aria-label={t("restaurantes.productos.editarAria", { nombre: p.name })} disabled={savingId === p.id} onClick={() => setProductoEditando(p)}>
                            <Pencil className="h-4 w-4" strokeWidth={1.75} />
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
            )}
          </CardContent>
        </Card>
        ))}

      {categories && (puedeEditarCatalogo || categories.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle>{t("restaurantes.productos.categorias")}</CardTitle>
          </CardHeader>
          <CardContent>
            {categories.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("restaurantes.productos.sinCategorias")}</p>
            ) : (
              <CategoriasCatalogo
                categorias={categories}
                puedeEditar={puedeEditarCatalogo}
                apiBaseUrl={apiBaseUrl}
                token={token}
                propertyId={propertyId}
                onCambio={load}
              />
            )}
            {marks && categories.length > 0 && (
              <fieldset className="mt-3 flex flex-col gap-1.5 border-0 p-0">
                <legend className="mb-1 p-0 text-xs text-muted-foreground">{t("restaurantes.productos.noDomicilioLeyenda")}</legend>
                <div className="flex flex-wrap gap-3">
                  {categories.map((c) => (
                    <Checkbox
                      key={c.id}
                      aria-label={t("restaurantes.productos.noDomicilioAria", { nombre: c.name })}
                      label={c.name}
                      wrapperClassName="text-xs"
                      checked={marks.categoryIds.includes(c.id)}
                      onChange={() => void handleToggleNoDomicilio("categorias", c.id, marks.categoryIds.includes(c.id))}
                      disabled={savingId === c.id || !puedeEditarCatalogo}
                      title={puedeEditarCatalogo ? undefined : t("restaurantes.productos.soloDuenoRegla")}
                    />
                  ))}
                </div>
              </fieldset>
            )}
          </CardContent>
        </Card>
      )}
      </div>

      {puedeEditarCatalogo && (
        <ImportarMenuDialog open={dialogoImportar} onOpenChange={setDialogoImportar} apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} onTerminado={() => void load()} />
      )}

      <FormDialog
        open={dialogoCategoria}
        onOpenChange={setDialogoCategoria}
        titulo={t("restaurantes.productos.nuevaCategoria")}
        subtitulo={t("restaurantes.productos.categoriaSub")}
        anchoClase="max-w-2xl"
        onGuardar={() => void handleCreateCategory()}
        guardando={creatingCategory}
        textoBotonGuardar={t("restaurantes.productos.crearCategoria")}
        bloquearCierre={creatingCategory}
      >
        <div className="grid gap-3">
          {errorCategoria && <Callout tone="danger">{errorCategoria}</Callout>}
          <FormField label={t("restaurantes.productos.nombre")} required error={erroresCategoria.nombre}>
            <Input placeholder={t("restaurantes.productos.nombreCategoriaPh")} value={newCatName} onChange={(e) => setNewCatName(e.target.value)} />
          </FormField>
        </div>
      </FormDialog>

      <FormDialog
        open={dialogoProducto}
        onOpenChange={setDialogoProducto}
        titulo={t("restaurantes.productos.nuevoProducto")}
        subtitulo={t("restaurantes.productos.productoSub")}
        anchoClase="max-w-2xl"
        onGuardar={() => void handleCreateProduct()}
        guardando={creatingProduct}
        textoBotonGuardar={t("restaurantes.productos.crearProducto")}
        bloquearCierre={creatingProduct}
      >
        <div className="grid gap-3">
          {errorProducto && <Callout tone="danger">{errorProducto}</Callout>}
          <FormField label={t("restaurantes.productos.nombre")} required error={erroresProducto.nombre}>
            <Input value={newProdName} onChange={(e) => setNewProdName(e.target.value)} />
          </FormField>
          <FormField label={t("restaurantes.productos.precioBase")} required error={erroresProducto.precio}>
            <Input type="number" min={0} step="0.01" value={newProdPrice} onChange={(e) => setNewProdPrice(e.target.value)} />
          </FormField>
          <FormField label={t("restaurantes.productos.descripcion")} hint={t("restaurantes.productos.descripcionAyuda")}>
            <Textarea rows={3} value={newProdDescription} onChange={(e) => setNewProdDescription(e.target.value)} />
          </FormField>
          <FormField label={t("restaurantes.productos.col.categoria")}>
            <Selector value={newProdCategoryId} onChange={(e) => setNewProdCategoryId(e.target.value)}>
              <option value="">{t("restaurantes.productos.sinCategoria")}</option>
              {categories?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Selector>
          </FormField>
          <AliasChips alias={newProdAlias} onChange={setNewProdAlias} disabled={creatingProduct} onBorradorChange={setNewProdBorradorAlias} />
        </div>
      </FormDialog>

      <FotosPlatillosDialogo abierto={fotos} productos={todos} apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} onCerrar={() => setFotos(null)} onGuardado={load} />

      <EditarProductoDialog
        producto={productoEditando}
        categorias={categories ?? []}
        apiBaseUrl={apiBaseUrl}
        token={token}
        propertyId={propertyId}
        onCerrar={() => setProductoEditando(null)}
        onGuardado={load}
      />
    </PageContainer>
  );
}
