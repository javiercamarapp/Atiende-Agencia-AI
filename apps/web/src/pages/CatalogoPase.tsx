// Catálogo de desarrollo de las piezas de «El pase» (solo `vite dev`, ver CatalogoOverlays.tsx). Los datos son de ejemplo.
import { useState } from "react";
import { Clock, MapPin, MessageCircle, Phone, Settings, Store, Truck, Users } from "@atiende/ui/iconos";
import {
  AvisoFila,
  Badge,
  BarChartSimple,
  BarraGuardar,
  Button,
  CifraKpi,
  CeldaConBarra,
  Cascada,
  EscenaPase,
  EstadoVacio,
  FilaKpi,
  FilasEje,
  FotoPlatillo,
  IMAGENES_PASE,
  ImagenPase,
  Linea,
  ListaPorDia,
  Pila,
  Plegado,
  Rejilla,
  RielPedido,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tarjeta,
  TarjetaDecision,
  type FilaEje,
  type HitoPedido,
} from "@atiende/ui";

const pesos = (v: number) => `$${v.toLocaleString("es-MX")}`;

const SUCURSALES = [
  { id: "a", nombre: "Prolongación Montejo", venta: 59644 },
  { id: "b", nombre: "Altabrisa", venta: 41230 },
  { id: "c", nombre: "Chicxulub", venta: 7247 },
  { id: "d", nombre: "Galerías", venta: null },
] as const;

const TIEMPOS: readonly FilaEje[] = [
  { id: "a", etiqueta: "Altabrisa", texto: "38 a 62 min", resaltada: true, tramos: [{ desde: 38, hasta: 62, tono: "acento" }], marcas: [{ valor: 45, tipo: "meta", etiqueta: "Meta 45 min" }] },
  { id: "b", etiqueta: "Prolongación Montejo", texto: "35 a 50 min", tramos: [{ desde: 35, hasta: 50, tono: "suave" }], marcas: [{ valor: 45, tipo: "meta", etiqueta: "Meta 45 min" }, { valor: 56, tipo: "antes", etiqueta: "Antes 56 min" }] },
  { id: "c", etiqueta: "Galerías", texto: "Sin entregas", tramos: [] },
];
const PEDIDOS_CLIENTE: readonly FilaEje[] = [
  { id: "r", etiqueta: "Pedidos", texto: "Cada 7 días", tramos: [], marcas: [{ valor: 2, tipo: "punto", etiqueta: "2 dic" }, { valor: 9, tipo: "punto", etiqueta: "9 dic" }, { valor: 16, tipo: "hueco", etiqueta: "16 dic, cancelado" }, { valor: 24, tipo: "punto", etiqueta: "24 dic" }] },
];

const RIEL: readonly HitoPedido[] = [
  { id: "r", etiqueta: "Recibido", hora: "10:24 p.m.", estado: "hecho" },
  { id: "l", etiqueta: "Listo", hora: "10:41 p.m.", estado: "hecho", desdeAnterior: "17 min" },
  { id: "s", etiqueta: "Salió", hora: "10:46 p.m.", estado: "hecho", desdeAnterior: "5 min" },
  { id: "e", etiqueta: "Entrega", hora: "11:08 p.m.", estado: "estimado" },
];
const RIEL_DETENIDO: readonly HitoPedido[] = [
  { id: "r", etiqueta: "Recibido", hora: "9:10 p.m.", estado: "hecho" },
  { id: "l", etiqueta: "Listo", hora: null, estado: "hecho" },
  { id: "c", etiqueta: "Cancelado", hora: "9:32 p.m.", estado: "detenido" },
];

const CAMBIOS = [
  { id: "1", dia: "2026-12-27", texto: "Dueña de Prueba · precio · 90 → 95", hora: "9:14 a.m." },
  { id: "2", dia: "2026-12-27", texto: "Dueña de Prueba · horario · cierra 22:00 → 23:00", hora: "8:50 a.m." },
  { id: "3", dia: "2026-12-26", texto: "Encargado de Prueba · agotado · Horchata", hora: "7:02 p.m." },
];
const TITULOS: Readonly<Record<string, string>> = { "2026-12-27": "Hoy", "2026-12-26": "Ayer" };

const ICONOS = [
  { nombre: "Reloj", icono: Clock },
  { nombre: "Lugar", icono: MapPin },
  { nombre: "Mensaje", icono: MessageCircle },
  { nombre: "Llamada", icono: Phone },
  { nombre: "Ajustes", icono: Settings },
  { nombre: "Sucursal", icono: Store },
  { nombre: "Reparto", icono: Truck },
  { nombre: "Equipo", icono: Users },
] as const;

export function CatalogoPase() {
  const [texto, setTexto] = useState("Hola, tu pedido va con 10 minutos de retraso.");
  const [guardado, setGuardado] = useState(texto);
  const [decision, setDecision] = useState("Sin decidir");
  return (
    <div className="sk-pag" data-testid="catalogo-pase">
      <h2 className="font-display text-lg font-semibold">El pase</h2>

      <FilaKpi>
        <CifraKpi tono="dark" etiqueta="Ventas de hoy" valor="$18,450.00" sub="96 pedidos" />
        <CifraKpi etiqueta="Valor promedio" valor="$192.20" sub="por pedido" />
        <CifraKpi etiqueta="Cancelados" valor="6 %" delta={{ pct: -2, bueno: true }} sub="antes 8 %" />
        <CifraKpi etiqueta="Costo de mensajes" valor={null} sub="Falta conectar" />
      </FilaKpi>
      <AvisoFila icono={Clock} accion={<Button size="sm">Ver pedido</Button>}>
        El pedido 141 pasó de 90 minutos
      </AvisoFila>
      <Rejilla cols="g3">
        <Tarjeta titulo="Tarjeta normal">Lo que acompaña, en calma.</Tarjeta>
        <Tarjeta variante="soft" titulo="Tarjeta suave">Una nota breve.</Tarjeta>
        <Tarjeta titulo="Estados">
          <div className="row">
            <Badge variant="secondary">En orden</Badge>
            <Badge variant="success">Aprobado</Badge>
            <Badge variant="warning">Por vencer</Badge>
            <Badge variant="destructive">Atorado</Badge>
          </div>
        </Tarjeta>
      </Rejilla>

      <Rejilla cols="g2">
        <Pila>
          <Tarjeta titulo="Riel del pedido">
            <Pila>
              <RielPedido hitos={RIEL} aria="Recorrido del pedido 1001" />
              <RielPedido hitos={RIEL_DETENIDO} aria="Recorrido del pedido 1002" />
            </Pila>
          </Tarjeta>
          <Tarjeta titulo="Riel en vertical">
            <RielPedido hitos={RIEL} orientacion="vertical" aria="Recorrido del pedido 1001, en vertical" />
          </Tarjeta>
          <Tarjeta titulo="Tiempo de entrega por sucursal">
            <FilasEje filas={TIEMPOS} min={0} max={90} cortes={[{ valor: 0, texto: "0" }, { valor: 30, texto: "30" }, { valor: 60, texto: "60" }, { valor: 90, texto: "90 min" }]} aria="Tiempo de entrega por sucursal" />
          </Tarjeta>
          <Tarjeta titulo="Ritmo del cliente">
            <FilasEje filas={PEDIDOS_CLIENTE} min={1} max={31} cortes={[{ valor: 1, texto: "1 dic" }, { valor: 16, texto: "16 dic" }, { valor: 31, texto: "31 dic" }]} aria="Pedidos del cliente en diciembre" />
          </Tarjeta>
          <Tarjeta titulo="Cascada con pérdida">
            <Cascada
              formato={pesos}
              pasos={[
                { etiqueta: "Ventas sin IVA", valor: 205333, tipo: "total" },
                { etiqueta: "Insumos", valor: 490000, tipo: "resta" },
                { etiqueta: "Agente", valor: 4043, tipo: "resta" },
                { etiqueta: "Terminal", valor: 14700, tipo: "resta" },
                { etiqueta: "Margen", valor: -303410, tipo: "total" },
                { etiqueta: "Ganancia de operación", valor: null, tipo: "total", textoSinDato: "Falta la nómina" },
              ]}
            />
          </Tarjeta>
        </Pila>
        <Pila>
          <TarjetaDecision
            tipo="Pedido agregado"
            titulo="¿Le agregas 2 horchatas al pedido 1001?"
            evidencia="$100.00 → $190.00 · ya está en cocina"
            mensaje={"¿Me agregas dos horchatas, por favor?\nGracias."}
            nota={`Respuesta: ${decision}`}
            rechazar={{ texto: "Rechazar", onClick: () => setDecision("Rechazado") }}
            aprobar={{ texto: "Aprobar", onClick: () => setDecision("Aprobado") }}
          />
          <Tarjeta titulo="Ajustes plegados">
            <Plegado titulo="Zona horaria" valor="Mérida" icono={Clock}>
              <p>Se usa para el cierre del día y los horarios.</p>
            </Plegado>
            <Plegado titulo="Número de WhatsApp" falta="Sin número conectado" icono={MessageCircle}>
              <p>Conecta el número del negocio.</p>
            </Plegado>
            <Plegado titulo="Zonas de envío" valor={null} icono={MapPin}>
              <p>Sin dato.</p>
            </Plegado>
            <Plegado titulo="Más indicadores" cuenta={8}>
              <p>Lo que estaba a la vista sigue aquí.</p>
            </Plegado>
          </Tarjeta>
          <Tarjeta titulo="Diario por día">
            <ListaPorDia
              filas={CAMBIOS}
              idDe={(c) => c.id}
              diaDe={(c) => c.dia}
              tituloDia={(d) => TITULOS[d] ?? d}
              fila={(c) => (
                <span className="row">
                  <span className="sp">{c.texto}</span>
                  <span className="muted sm">{c.hora}</span>
                </span>
              )}
              aria="Cambios por día"
            />
          </Tarjeta>
          <Tarjeta titulo="Celda con barra">
            <ul className="lista">
              {SUCURSALES.map((s) => (
                <li key={s.id} className="li">
                  <span className="sp">{s.nombre}</span>
                  <CeldaConBarra valor={s.venta} max={59644} texto={s.venta === null ? "" : pesos(s.venta)} resaltada={s.id === "a"} />
                </li>
              ))}
            </ul>
          </Tarjeta>
          <Tarjeta titulo="Foto del platillo">
            <div className="row">
              <FotoPlatillo src={null} />
              <FotoPlatillo src="/no-existe.jpg" />
              <FotoPlatillo src={null} tamano={56} />
              <span className="muted sm">Sin foto, foto rota y tamaño grande</span>
            </div>
          </Tarjeta>
          <Tarjeta titulo="Segundo nivel de pestañas">
            <Tabs defaultValue="hoy">
              <TabsList variante="linea" aria-label="Periodo">
                <TabsTrigger value="hoy">Hoy</TabsTrigger>
                <TabsTrigger value="semana">Semana</TabsTrigger>
                <TabsTrigger value="mes">Mes</TabsTrigger>
              </TabsList>
              <TabsContent value="hoy">Datos de hoy</TabsContent>
              <TabsContent value="semana">Datos de la semana</TabsContent>
              <TabsContent value="mes">Datos del mes</TabsContent>
            </Tabs>
          </Tarjeta>
        </Pila>
      </Rejilla>

      <Rejilla cols="g2">
        <Tarjeta titulo="Línea con dos rótulos">
          <Linea valores={[12, 18, 15, 31, 28, 22, 26]} comparativa={[10, 14, 16, 20, 21, 19, 18]} etiquetas={["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]} rotulos={[{ indice: 3, texto: "Jue: 31" }, { indice: 6, texto: "Dom: 26" }]} aria="Pedidos por día" />
        </Tarjeta>
        <Tarjeta titulo="Barras con una resaltada">
          <BarChartSimple hi={5} datos={[21, 18, 24, 26, 38, 43, 33].map((valor, i) => ({ dia: `2026-12-${21 + i}`, valor }))} />
        </Tarjeta>
      </Rejilla>
      <Tarjeta variante="dark" titulo="Tarjeta oscura">
        <FilasEje filas={TIEMPOS} min={0} max={90} cortes={[{ valor: 0, texto: "0" }, { valor: 45, texto: "45" }, { valor: 90, texto: "90 min" }]} aria="Tiempo de entrega, sobre oscuro" />
      </Tarjeta>

      <Rejilla cols="g2">
        <Tarjeta titulo="De la cocina a la puerta">
          <EscenaPase />
        </Tarjeta>
        <EstadoVacio imagen="moto" titulo="Nadie en camino" mensaje="Cuando un pedido salga, lo verás aquí." accion={<Button variant="outline">Ver pedidos</Button>} />
      </Rejilla>
      <Tarjeta titulo="Vacío compacto">
        <EstadoVacio imagen="moto" compacto mensaje="Con compacto se ignora el render." />
      </Tarjeta>

      <Tarjeta titulo="Renders">
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
          {IMAGENES_PASE.map((n) => (
            <li key={n} className="grid justify-items-center gap-1">
              <ImagenPase nombre={n} />
              <span className="muted sm">{n}</span>
            </li>
          ))}
        </ul>
      </Tarjeta>
      <Tarjeta titulo="Íconos">
        <ul className="row">
          {ICONOS.map(({ nombre, icono: Icono }) => (
            <li key={nombre} className="grid justify-items-center gap-1 px-2">
              <Icono aria-hidden="true" className="size-5" />
              <span className="muted sm">{nombre}</span>
            </li>
          ))}
        </ul>
      </Tarjeta>

      <Tarjeta titulo="Barra de guardar">
        <label className="fld">
          Mensaje de aviso
          <textarea className="txt" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </label>
      </Tarjeta>
      <BarraGuardar sucio={texto !== guardado} guardando={false} textoGuardar="Guardar" onGuardar={() => setGuardado(texto)} textoDescartar="Descartar" onDescartar={() => setTexto(guardado)} error={texto.trim() === "" ? "Escribe el mensaje antes de guardar." : null} />
    </div>
  );
}
