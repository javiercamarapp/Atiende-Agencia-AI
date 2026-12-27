// Doble en memoria de MapasRepository para tests de rutas. NO reproduce los permisos de la base (eso lo prueba scripts/verify-mapas contra Postgres
// real): guarda lo que recibe, devuelve lo sembrado y permite simular la base sin la 112 (`disponible = false`) o un rechazo de la base.
import type {
  CargaCocina, CeldaCalor, ConsultaCalor, Destino, LecturaMapas, LineaTiempoPedido, MapasRepository, OperacionEnVivo, ResultadoBusqueda, ResultadoUbicacion, ResumenEnVivo,
  UbicacionNueva, EstadoSeguimiento, ParadaRepartidor, PedidoDemostracion, ResultadoCrearSeguimiento, SeguimientoCrudo,
} from "./tipos.ts";
import { INTERVALO_MIN_PING_S, RETENCION_UBICACION_DIAS } from "./tipos.ts";
import type { MapasRechazadoError } from "./tipos.ts";

export interface LlamadaMapas {
  readonly metodo: keyof MapasRepository;
  readonly organizationId?: string;
  readonly args: readonly unknown[];
}

export class InMemoryMapasRepository implements MapasRepository {
  /** false = base sin la 112. */
  disponible = true;
  /** Si tiene valor, la siguiente operacion lo lanza (simula un 42501/22023 de la base) y se limpia. */
  rechazoSiguiente: MapasRechazadoError | null = null;
  readonly llamadas: LlamadaMapas[] = [];
  readonly ubicaciones: UbicacionNueva[] = [];
  readonly destinos = new Map<string, Destino>();
  enVivo: OperacionEnVivo | null = null;
  resumen: ResumenEnVivo | null = null;
  readonly lineas = new Map<string, LineaTiempoPedido>();
  calor: readonly CeldaCalor[] = [];
  busqueda: ResultadoBusqueda = { clientes: [], pedidos: [], productos: [] };
  carga: CargaCocina | null = null;
  paradas: readonly ParadaRepartidor[] = [];
  demostracion: readonly PedidoDemostracion[] = [];
  /** huella -> lo que veria el cliente; null = revocado. */
  readonly seguimientos = new Map<string, SeguimientoCrudo | null>();
  /** Lo que responde la siguiente alta de enlace si no es «creado». */
  altaSeguimiento: "creado" | "no_aplica" | "tope" = "creado";
  private readonly huellasDePedido = new Map<string, string[]>();
  private ultimoPing: number | null = null;

  constructor(private readonly reloj: () => number = () => Date.now()) {}

  private registrar(metodo: keyof MapasRepository, organizationId: string | undefined, args: readonly unknown[]): void {
    this.llamadas.push({ metodo, organizationId, args });
    const r = this.rechazoSiguiente;
    if (r) {
      this.rechazoSiguiente = null;
      throw r;
    }
  }

  private lectura<T>(valor: T): LecturaMapas<T> {
    return this.disponible ? { disponible: true, valor } : { disponible: false, valor: null };
  }

  async fijarDestino(organizationId: string, orderId: string, destino: Destino): Promise<"fijado" | "sin_cambio" | "no_disponible"> {
    this.registrar("fijarDestino", organizationId, [orderId, destino]);
    if (!this.disponible) return "no_disponible";
    this.destinos.set(orderId, destino);
    return "fijado";
  }

  async mapsUrlGuardado(organizationId: string, customerId: string, address: string | null): Promise<string | null> {
    this.registrar("mapsUrlGuardado", organizationId, [customerId, address]);
    return null;
  }

  async registrarUbicacion(u: UbicacionNueva): Promise<ResultadoUbicacion> {
    this.registrar("registrarUbicacion", u.organizationId, [u]);
    if (!this.disponible) return "no_disponible";
    const ahora = this.reloj();
    if (this.ultimoPing !== null && ahora - this.ultimoPing < INTERVALO_MIN_PING_S * 1000) return "muy_frecuente";
    this.ultimoPing = ahora;
    this.ubicaciones.push(u);
    return "registrada";
  }

  async operacionEnVivo(organizationId: string, propertyId: string): Promise<LecturaMapas<OperacionEnVivo>> {
    this.registrar("operacionEnVivo", organizationId, [propertyId]);
    return this.lectura(this.enVivo ?? { propertyId, generadoAt: new Date(this.reloj()).toISOString(), sucursal: null, pedidos: [], repartidores: [] });
  }

  async resumenEnVivo(organizationId: string, propertyIds: readonly string[] | null): Promise<LecturaMapas<ResumenEnVivo>> {
    this.registrar("resumenEnVivo", organizationId, [propertyIds]);
    return this.lectura(
      this.resumen ?? {
        alcance: propertyIds === null ? "cuenta" : "sucursal",
        sucursales: propertyIds ?? [],
        generadoAt: new Date(this.reloj()).toISOString(),
        repartidoresEnRuta: [],
        pedidosEnCamino: 0,
        pedidosPendientes: 0,
        pedidosConProblema: 0,
        entregadosHoy: 0,
        ventaEntregadaHoyCentavos: 0,
        ventaEnCaminoCentavos: 0,
        tiempoPromedioEntregaMin: null,
        tiempoPromedioEntregaMuestra: 0,
        tiempoPromedioTotalMin: null,
      },
    );
  }

  async lineaTiempo(organizationId: string, orderId: string): Promise<LecturaMapas<LineaTiempoPedido | null>> {
    this.registrar("lineaTiempo", organizationId, [orderId]);
    return this.lectura(this.lineas.get(orderId) ?? null);
  }

  async calorEntregas(organizationId: string, consulta: ConsultaCalor): Promise<LecturaMapas<readonly CeldaCalor[]>> {
    this.registrar("calorEntregas", organizationId, [consulta]);
    return this.lectura(this.calor);
  }

  async buscar(organizationId: string, q: string, limite: number): Promise<LecturaMapas<ResultadoBusqueda>> {
    this.registrar("buscar", organizationId, [q, limite]);
    return this.lectura(this.busqueda);
  }

  async cargaCocina(organizationId: string, propertyId: string): Promise<LecturaMapas<CargaCocina>> {
    this.registrar("cargaCocina", organizationId, [propertyId]);
    return this.lectura(this.carga ?? { abiertos: 0, capacidadP90: null, muestras: 0, horaLocal: 0, generadoAt: new Date(this.reloj()).toISOString() });
  }

  async purgarUbicaciones(limite: number): Promise<number | null> {
    this.registrar("purgarUbicaciones", undefined, [limite]);
    if (!this.disponible) return null;
    const corte = this.reloj() - RETENCION_UBICACION_DIAS * 24 * 3600 * 1000;
    let n = 0;
    for (let i = this.ubicaciones.length - 1; i >= 0 && n < limite; i--) {
      const u = this.ubicaciones[i];
      if (u && u.recordedAt !== null && Date.parse(u.recordedAt) < corte) {
        this.ubicaciones.splice(i, 1);
        n += 1;
      }
    }
    return n;
  }

  async paradasRepartidor(organizationId: string, repartidorId: string): Promise<LecturaMapas<readonly ParadaRepartidor[]>> {
    this.registrar("paradasRepartidor", organizationId, [repartidorId]);
    return this.lectura(this.paradas);
  }

  async pedidosDeDemostracion(organizationId: string, propertyId: string, limite: number): Promise<readonly PedidoDemostracion[]> {
    this.registrar("pedidosDeDemostracion", organizationId, [propertyId, limite]);
    return this.demostracion.slice(0, limite);
  }

  async crearSeguimiento(organizationId: string, orderId: string, huella: string): Promise<LecturaMapas<ResultadoCrearSeguimiento>> {
    this.registrar("crearSeguimiento", organizationId, [orderId, huella]);
    if (this.altaSeguimiento !== "creado") return this.lectura<ResultadoCrearSeguimiento>({ resultado: this.altaSeguimiento });
    const huellas = [...(this.huellasDePedido.get(orderId) ?? []), huella];
    this.huellasDePedido.set(orderId, huellas);
    return this.lectura<ResultadoCrearSeguimiento>({ resultado: "creado", vigentes: huellas.length, venceAt: new Date(this.reloj() + 6 * 3_600_000).toISOString() });
  }

  async estadoSeguimiento(organizationId: string, orderId: string): Promise<LecturaMapas<EstadoSeguimiento>> {
    this.registrar("estadoSeguimiento", organizationId, [orderId]);
    const n = this.huellasDePedido.get(orderId)?.length ?? 0;
    return this.lectura({ vigentes: n, venceAt: n > 0 ? new Date(this.reloj() + 6 * 3_600_000).toISOString() : null });
  }

  async revocarSeguimiento(organizationId: string, orderId: string): Promise<LecturaMapas<number>> {
    this.registrar("revocarSeguimiento", organizationId, [orderId]);
    const huellas = this.huellasDePedido.get(orderId) ?? [];
    for (const h of huellas) this.seguimientos.set(h, null);
    this.huellasDePedido.delete(orderId);
    return this.lectura(huellas.length);
  }

  async seguimientoPublico(huella: string): Promise<LecturaMapas<SeguimientoCrudo | null>> {
    this.registrar("seguimientoPublico", undefined, [huella]);
    return this.lectura(this.seguimientos.get(huella) ?? null);
  }
}
