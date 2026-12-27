// Los repartidores sobre el mapa. Cada moto es un elemento propio encima del lienzo: moverla solo cambia su `transform`, así que con la cámara
// quieta el mapa no se vuelve a dibujar y treinta motos no cuestan más que una. El ciclo de cuadros corre solo mientras algo se mueve y se
// detiene con la pestaña oculta. Con «reducir movimiento» cada aviso del GPS es un cambio directo.
import type { Map as MapaML } from "maplibre-gl";
import { metrosEntre, type LngLat, type Trazo } from "./calles.ts";
import { HOJA, hojaMoto } from "./imagenes.ts";
import { celdaDeRumbo, duracionTramo, esVibracion, giro, medir, normal, puntoEn, rebanar, rumboEn, suavizar, type Trayecto } from "./movimiento.ts";
import { PEGAR_A_CALLE_M, type RutaViva } from "./rutas.ts";

export interface PuntoMoto {
  readonly id: string;
  readonly lat: number;
  readonly lng: number;
  readonly titulo: string;
  readonly detalle?: string;
  readonly nota?: string;
  readonly pedidos?: number;
  readonly desactualizado?: boolean;
  readonly atMs?: number | null;
  readonly rumbo?: number | null;
  readonly velocidadMps?: number | null;
  readonly precisionM?: number | null;
  readonly ping: string;
}

interface Tramo { readonly trayecto: Trayecto; readonly inicio: number; readonly dura: number; metros: number }
interface Moto {
  dato: PuntoMoto;
  /** Última posición real aceptada (sin la vibración del GPS). */
  real: LngLat;
  realMs: number | null;
  ruta: RutaViva | null;
  pos: LngLat;
  rumbo: number;
  tramo: Tramo | null;
  rastro: LngLat[];
  pedido: number;
  celda: number;
  fino: string;
  hoja: number;
  x: number;
  y: number;
  readonly el: HTMLButtonElement;
  readonly cuerpo: HTMLSpanElement;
  readonly cuenta: HTMLElement;
  readonly nota: HTMLSpanElement;
}

export interface OpcionesFlota {
  readonly color: (token: string, alfa?: number) => string;
  readonly trazar: (puntos: readonly LngLat[]) => Promise<Trazo>;
  readonly alTocar: (id: string) => void;
  readonly alSenalar: (id: string | null) => void;
  /** Cambió lo recorrido: hay que redibujar las líneas (como mucho cuatro veces por segundo). */
  readonly alAvanzar: () => void;
  /** Un gesto de la persona soltó el seguimiento. */
  readonly alSoltar: () => void;
}

const MAX_RASTRO = 500;
const CADA_LINEA_MS = 250;
export const INCLINACION_SEGUIR = 52;
export const ACERCAMIENTO_SEGUIR = 16.2;

const quieto = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/** Tamaño de la moto según el acercamiento: 160 px de hoja se ven a la mitad o menos (nítidos en pantallas de doble densidad). */
export const escalaMoto = (zoom: number) => Math.max(0.36, Math.min(0.8, 0.36 + ((zoom - 11.5) / 5) * 0.44));

export class Flota {
  private readonly capa: HTMLDivElement;
  private readonly motos = new Map<string, Moto>();
  private cuadro = 0;
  private antes = 0;
  private lineaMs = 0;
  private escala = 0;
  private seguida: string | null = null;
  private entrada = 0;
  private zoomMeta = ACERCAMIENTO_SEGUIR;
  /** Alto de la ficha abierta: la moto seguida queda en el hueco visible. */
  private abajo = 0;
  private readonly quitar: (() => void)[] = [];

  constructor(private readonly map: MapaML, private readonly o: OpcionesFlota) {
    this.capa = document.createElement("div");
    this.capa.className = "at-motos";
    map.getCanvasContainer().appendChild(this.capa);
    const mover = () => this.colocarTodas();
    map.on("move", mover);
    map.on("resize", mover);
    const soltar = (e: { originalEvent?: unknown }) => {
      if (!e.originalEvent || this.seguida === null) return;
      this.seguida = null;
      this.o.alSoltar();
    };
    for (const ev of ["dragstart", "zoomstart", "rotatestart", "pitchstart"] as const) map.on(ev, soltar as never);
    const visibilidad = () => (document.visibilityState === "hidden" ? this.detener() : this.arrancar());
    document.addEventListener("visibilitychange", visibilidad);
    this.quitar.push(() => document.removeEventListener("visibilitychange", visibilidad));
    this.colocarTodas();
  }

  destruir(): void {
    this.detener();
    for (const q of this.quitar) q();
    this.capa.remove();
    this.motos.clear();
  }

  /** Lo que la moto dejó atrás y lo que le falta hasta la última posición real. */
  linea(id: string): { readonly rastro: readonly LngLat[]; readonly porCubrir: readonly LngLat[]; readonly pos: LngLat } | null {
    const m = this.motos.get(id);
    if (!m) return null;
    return { rastro: [...m.rastro, m.pos], porCubrir: m.tramo ? rebanar(m.tramo.trayecto, m.tramo.metros, m.tramo.trayecto.metros) : [], pos: m.pos };
  }

  posicion(id: string): LngLat | null {
    return this.motos.get(id)?.pos ?? null;
  }

  seguir(id: string | null): void {
    if (this.seguida === id) return;
    this.seguida = id;
    const m = id ? this.motos.get(id) : null;
    if (!m) return;
    if (quieto()) {
      this.map.jumpTo({ center: m.pos, zoom: Math.max(this.map.getZoom(), ACERCAMIENTO_SEGUIR - 0.7) });
      return;
    }
    this.entrada = performance.now();
    this.zoomMeta = ACERCAMIENTO_SEGUIR;
    this.arrancar();
  }

  margenAbajo(px: number): void {
    this.abajo = px;
    if (this.seguida) this.arrancar();
  }

  /** Los botones de acercar no sueltan el seguimiento: cambian a qué distancia se sigue. false = no se está siguiendo a nadie. */
  acercar(pasos: number): boolean {
    if (this.seguida === null || quieto()) return false;
    this.zoomMeta = Math.max(12, Math.min(18.5, this.zoomMeta + pasos));
    this.arrancar();
    return true;
  }

  resaltar(seleccion: string | null, senalada: string | null): void {
    for (const [id, m] of this.motos) {
      m.el.toggleAttribute("data-seleccion", id === seleccion);
      m.el.toggleAttribute("data-senalada", id === senalada);
    }
  }

  actualizar(puntos: readonly PuntoMoto[], rutaDe: (id: string) => RutaViva | undefined): void {
    const vistos = new Set(puntos.map((p) => p.id));
    for (const [id, m] of this.motos) {
      if (vistos.has(id)) continue;
      m.el.remove();
      this.motos.delete(id);
    }
    // Con muchas en pantalla, el nombre aparece solo en la que se señala o se toca.
    this.capa.toggleAttribute("data-muchas", puntos.length > 6);
    for (const p of puntos) {
      const ruta = rutaDe(p.id) ?? null;
      const m = this.motos.get(p.id);
      if (!m) this.nueva(p, ruta);
      else this.aviso(m, p, ruta);
    }
    this.colocarTodas();
    this.arrancar();
  }

  private nueva(p: PuntoMoto, ruta: RutaViva | null): void {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "at-moto";
    // La lista de al lado ofrece lo mismo con teclado: aquí no se agregan treinta paradas del tabulador.
    el.tabIndex = -1;
    el.dataset.id = p.id;
    const cuerpo = document.createElement("span");
    cuerpo.className = "at-moto-cuerpo";
    const cuenta = document.createElement("b");
    cuenta.className = "at-moto-cuenta";
    const nota = document.createElement("span");
    nota.className = "at-moto-nota";
    el.append(cuerpo, cuenta, nota);
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      this.o.alTocar(p.id);
    });
    el.addEventListener("pointerenter", (e) => e.pointerType === "mouse" && this.o.alSenalar(p.id));
    el.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && this.o.alSenalar(null));
    const real: LngLat = [p.lng, p.lat];
    const m: Moto = { dato: p, real, realMs: p.atMs ?? null, ruta, pos: real, rumbo: 90, tramo: null, rastro: [], pedido: 0, celda: -1, fino: "", hoja: -1, x: NaN, y: NaN, el, cuerpo, cuenta, nota };
    this.pegar(m, ruta);
    m.rumbo = typeof p.rumbo === "number" && (p.velocidadMps ?? 0) > 1 ? p.rumbo : (ruta && rumboEn(ruta.trayecto, ruta.avance)) ?? p.rumbo ?? 90;
    this.motos.set(p.id, m);
    this.capa.appendChild(el);
    this.vestir(m);
  }

  /** Coloca la moto en la calle si el GPS cayó a unos metros de ella. */
  private pegar(m: Moto, ruta: RutaViva | null): void {
    if (!ruta || !ruta.porCalle || ruta.ping !== m.dato.ping) return;
    const enCalle = puntoEn(ruta.trayecto, ruta.avance);
    if (metrosEntre(enCalle, m.real) <= PEGAR_A_CALLE_M) m.pos = enCalle;
  }

  private aviso(m: Moto, p: PuntoMoto, ruta: RutaViva | null): void {
    const mismo = m.dato.ping === p.ping;
    const rutaPrevia = m.ruta;
    m.dato = p;
    m.ruta = ruta;
    this.vestir(m);
    if (mismo) {
      // Llegó la ruta del punto que ya se mostraba: se acomoda sobre la calle si aún no se movía.
      if (!m.tramo && m.rastro.length === 0 && ruta && !rutaPrevia) {
        this.pegar(m, ruta);
        const r = rumboEn(ruta.trayecto, ruta.avance);
        if (r !== null && !((p.velocidadMps ?? 0) > 1 && typeof p.rumbo === "number")) m.rumbo = r;
      }
      return;
    }
    const nuevo: LngLat = [p.lng, p.lat];
    const ms = p.atMs ?? null;
    if (esVibracion(m.real, nuevo, p.precisionM, p.velocidadMps)) return;
    const [previo, previoMs] = [m.real, m.realMs];
    m.real = nuevo;
    m.realMs = ms;
    const pedido = ++m.pedido;
    if (quieto()) {
      this.dejarRastro(m, [m.pos]);
      m.tramo = null;
      m.pos = nuevo;
      this.pegar(m, ruta);
      const r = ruta && rumboEn(ruta.trayecto, ruta.avance);
      m.rumbo = r ?? p.rumbo ?? m.rumbo;
      this.o.alAvanzar();
      return;
    }
    if (ruta && rutaPrevia && ruta.trayecto === rutaPrevia.trayecto && ruta.ping === p.ping && ruta.avance > rutaPrevia.avance) {
      this.recorrer(m, rebanar(ruta.trayecto, rutaPrevia.avance, ruta.avance), previoMs, ms);
      return;
    }
    const llegada = performance.now();
    void this.o.trazar([previo, nuevo]).then((t) => {
      if (m.pedido !== pedido || !this.motos.has(p.id)) return;
      let coords = t.coords;
      if (t.porCalle && coords.length > 3) {
        if (metrosEntre(coords[0] as LngLat, coords[1] as LngLat) <= PEGAR_A_CALLE_M) coords = coords.slice(1);
        if (metrosEntre(coords.at(-1) as LngLat, coords.at(-2) as LngLat) <= PEGAR_A_CALLE_M) coords = coords.slice(0, -1);
      }
      const recta = metrosEntre(previo, nuevo);
      // Un rodeo enorme entre dos avisos cercanos es ruido del GPS, no una vuelta: se une en recta.
      if (!t.porCalle || medir(coords).metros > recta * 2.2 + 150) coords = [previo, nuevo];
      this.recorrer(m, coords, previoMs, ms, performance.now() - llegada);
      this.arrancar();
    });
  }

  private recorrer(m: Moto, coords: readonly LngLat[], antes: number | null, despues: number | null, espera = 0): void {
    const resto = m.tramo ? rebanar(m.tramo.trayecto, m.tramo.metros, m.tramo.trayecto.metros) : [m.pos];
    const trayecto = medir([...resto, ...coords]);
    const dura = duracionTramo(antes, despues, trayecto.metros);
    if (dura === null || trayecto.metros < 1) {
      // Hueco largo sin señal: no se sabe por dónde fue. Aparece en la última posición, sin rastro inventado.
      m.tramo = null;
      m.rastro = [];
      m.pos = coords.at(-1) as LngLat;
      const r = m.ruta && rumboEn(m.ruta.trayecto, m.ruta.avance);
      m.rumbo = r ?? m.dato.rumbo ?? m.rumbo;
      this.colocar(m);
      this.o.alAvanzar();
      return;
    }
    m.tramo = { trayecto, inicio: performance.now(), dura: Math.max(1000, dura - espera), metros: 0 };
    this.arrancar();
  }

  private dejarRastro(m: Moto, coords: readonly LngLat[]): void {
    m.rastro.push(...coords);
    if (m.rastro.length > MAX_RASTRO) m.rastro = m.rastro.slice(-MAX_RASTRO);
  }

  private vestir(m: Moto): void {
    const p = m.dato;
    const n = p.pedidos ?? 0;
    m.el.setAttribute("aria-label", [p.titulo, p.detalle].filter(Boolean).join(". "));
    m.el.toggleAttribute("data-vieja", p.desactualizado === true);
    m.cuenta.textContent = n > 0 ? String(n) : "";
    m.nota.textContent = [p.titulo, p.nota].filter(Boolean).join(" · ");
    const hoja = Math.min(3, n);
    if (m.hoja === hoja) return;
    m.hoja = hoja;
    void hojaMoto(hoja, this.o.color).then((url) => {
      if (url && m.hoja === hoja) m.cuerpo.style.backgroundImage = `url("${url}")`;
    });
  }

  /* ---- Cuadros ---- */

  private arrancar(): void {
    if (this.cuadro || document.visibilityState === "hidden" || quieto()) return;
    this.antes = performance.now();
    this.cuadro = requestAnimationFrame(this.paso);
  }

  private detener(): void {
    if (this.cuadro) cancelAnimationFrame(this.cuadro);
    this.cuadro = 0;
  }

  private readonly paso = (): void => {
    const ahora = performance.now();
    const dt = Math.min(100, ahora - this.antes);
    this.antes = ahora;
    let vivo = false;
    let avanzo = false;
    for (const m of this.motos.values()) {
      if (!m.tramo) continue;
      avanzo = true;
      const t = m.tramo;
      const metros = Math.min(1, (ahora - t.inicio) / t.dura) * t.trayecto.metros;
      const hecho = rebanar(t.trayecto, t.metros, metros);
      // Al rastro van el arranque y las esquinas; la posición de ahora la agrega `linea`.
      this.dejarRastro(m, hecho.slice(m.rastro.length === 0 ? 0 : 1, -1));
      t.metros = metros;
      m.pos = puntoEn(t.trayecto, metros);
      const objetivo = rumboEn(t.trayecto, metros);
      const falta = objetivo === null ? 0 : giro(m.rumbo, objetivo);
      m.rumbo = normal(m.rumbo + falta * suavizar(dt, 170));
      if (metros >= t.trayecto.metros && Math.abs(falta) < 1) {
        this.dejarRastro(m, [m.pos]);
        m.tramo = null;
      }
      vivo = true;
      this.colocar(m);
    }
    if (avanzo && ahora - this.lineaMs > CADA_LINEA_MS) {
      this.lineaMs = ahora;
      this.o.alAvanzar();
    }
    if (this.seguida !== null && this.camara(dt, ahora)) vivo = true;
    if (vivo) this.cuadro = requestAnimationFrame(this.paso);
    else {
      this.cuadro = 0;
      this.o.alAvanzar();
    }
  };

  /** Cámara que acompaña: centro, giro, inclinación y acercamiento se aproximan sin saltos. Devuelve si aún se mueve. */
  private camara(dt: number, ahora: number): boolean {
    const m = this.motos.get(this.seguida as string);
    if (!m) return false;
    const map = this.map;
    const c = map.getCenter();
    const entrando = Math.min(1, (ahora - this.entrada) / 1600);
    const k = suavizar(dt, 420 - 260 * entrando), lento = suavizar(dt, 900);
    const dx = m.pos[0] - c.lng, dy = m.pos[1] - c.lat;
    const g = giro(map.getBearing(), m.rumbo), i = INCLINACION_SEGUIR - map.getPitch(), z = this.zoomMeta - map.getZoom(), b = this.abajo - (map.getPadding().bottom ?? 0);
    // El mapa gira solo cuando la moto cambió de calle: con cada zigzag marearía.
    const girar = m.tramo && Math.abs(g) > 12 ? g * lento * 0.8 : 0;
    const quietud = Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && girar === 0 && Math.abs(i) < 0.05 && Math.abs(z) < 0.005 && Math.abs(b) < 0.5;
    if (quietud) return false;
    map.jumpTo({ center: [c.lng + dx * k, c.lat + dy * k], bearing: map.getBearing() + girar, pitch: map.getPitch() + i * lento, zoom: map.getZoom() + z * suavizar(dt, 420), padding: { bottom: Math.max(0, this.abajo - b + b * suavizar(dt, 300)), top: 0, left: 0, right: 0 } });
    return true;
  }

  private colocarTodas(): void {
    const e = Math.round(escalaMoto(this.map.getZoom()) * 200) / 200;
    if (e !== this.escala) {
      this.escala = e;
      this.capa.style.setProperty("--moto-k", String(e));
    }
    for (const m of this.motos.values()) this.colocar(m);
  }

  private colocar(m: Moto): void {
    const p = this.map.project(m.pos);
    if (p.x !== m.x || p.y !== m.y) {
      m.x = p.x;
      m.y = p.y;
      m.el.style.transform = `translate3d(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px, 0)`;
    }
    const { celda, resto } = celdaDeRumbo(m.rumbo, this.map.getBearing());
    if (celda !== m.celda) {
      m.celda = celda;
      m.cuerpo.style.backgroundPosition = `${-(celda % HOJA.columnas) * HOJA.celda}px ${-Math.floor(celda / HOJA.columnas) * HOJA.celda}px`;
    }
    const fino = resto.toFixed(1);
    if (fino !== m.fino) {
      m.fino = fino;
      m.cuerpo.style.setProperty("--resto", `${fino}deg`);
    }
  }
}
