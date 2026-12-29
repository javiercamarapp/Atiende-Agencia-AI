// Segunda parte del catálogo de `@atiende/ui/plan/*` (solo `vite dev`): las piezas que dibujan el turno, los agentes y la plataforma. Datos de ejemplo.
import { Bike, CookingPot } from "lucide-react";
import { MessageCircle } from "@atiende/ui/iconos";
import { Rejilla, Tarjeta } from "@atiende/ui";
import { ArbolInterruptores } from "@atiende/ui/plan/ArbolInterruptores";
import { ArcoEspera } from "@atiende/ui/plan/ArcoEspera";
import { CienPuntos } from "@atiende/ui/plan/CienPuntos";
import { Comandera } from "@atiende/ui/plan/Comandera";
import { CuadreDia } from "@atiende/ui/plan/CuadreDia";
import { Cupon } from "@atiende/ui/plan/Cupon";
import { EscenaAvance } from "@atiende/ui/plan/EscenaAvance";
import { Estaciones } from "@atiende/ui/plan/Estaciones";
import { MotosTurno } from "@atiende/ui/plan/MotosTurno";
import { PublicoCampana } from "@atiende/ui/plan/PublicoCampana";
import { RielTiempo } from "@atiende/ui/plan/RielTiempo";
import { SemanaGuardias } from "@atiende/ui/plan/SemanaGuardias";
import { TareaEsperada } from "@atiende/ui/plan/TareaEsperada";
import { Ticket } from "@atiende/ui/plan/Ticket";
import { VistaMensaje } from "@atiende/ui/plan/VistaMensaje";

const DIAS = [["Lun", "Lunes", "L"], ["Mar", "Martes", "M"], ["Mié", "Miércoles", "X"], ["Jue", "Jueves", "J"], ["Vie", "Viernes", "V"], ["Sáb", "Sábado", "S"], ["Dom", "Domingo", "D"]].map(([corto, largo, letra]) => ({ corto: corto!, largo: largo!, letra: letra! }));
const hora = (m: number) => `${Math.floor((m % 1440) / 60)}:${String(m % 60).padStart(2, "0")}`;
const fichas = (n: number, tarde: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), tarde: i < tarde }));

export function CatalogoPlanDatos() {
  return (
    <div className="sk-pag" data-testid="catalogo-plan-datos">
      <Estaciones
        etiqueta="Estaciones de la cocina"
        estaciones={[
          { id: "n", etiqueta: "Nuevos", imagen: "comanda", to: "#", fichas: fichas(3, 0), aria: "Nuevos: 3 pedidos" },
          { id: "p", etiqueta: "En preparación", imagen: "cocina", to: "#", fichas: fichas(12, 2), textoTarde: "2 tarde", aria: "En preparación: 12 pedidos, 2 tarde" },
          { id: "l", etiqueta: "Listos", imagen: "bolsa", to: "#", fichas: [], aria: "Listos: 0 pedidos" },
          { id: "c", etiqueta: "En camino", imagen: "moto", to: "#", fichas: null, aria: "En camino: sin dato todavía" },
        ]}
      />
      <Rejilla cols="g2">
        <Tarjeta titulo="Pedidos en curso">
          <RielTiempo to="#" folio="#1003" nombre="Lucía Xool" estado="En camino" icono={Bike} fraccion={34 / 65} tiempo="34 de 65 min" detalle="Ramón Uc" aria="Pedido 1003, en camino, 34 de 65 min" />
          <RielTiempo to="#" folio="#1004" nombre="Jorge Canul" estado="Preparando" icono={CookingPot} fraccion={96 / 65} tiempo="96 de 65 min" detalle="Sin repartidor" aviso="Va tarde, 31 min de más" tono="peligro" aria="Pedido 1004, preparando, va tarde" />
        </Tarjeta>
        <Tarjeta titulo="Quién puede salir">
          <MotosTurno to="#" etiqueta="Repartidores en turno" motos={[{ id: "1", nombre: "Dulce Pech", pedidos: 0, texto: "Libre" }, { id: "2", nombre: "Luis Domínguez", pedidos: 5, texto: "Lleva 5" }]} />
          <div className="row">
            <Comandera abiertos={2} capacidad={6} />
            <Comandera abiertos={20} capacidad={22} />
          </div>
        </Tarjeta>
        <Tarjeta titulo="Cuadre del día">
          <CuadreDia base={{ id: "c", etiqueta: "Cobrado", valor: 6920, texto: "$6,920.00" }} contra={[{ id: "z", etiqueta: "Cierre", valor: 6705, texto: "$6,705.00", veredicto: "$215.00 de menos", alerta: true }, { id: "s", etiqueta: "SoftRestaurant", valor: null, texto: "Sin reporte" }]} />
        </Tarjeta>
        <Tarjeta titulo="De cada 100, vuelven 73">
          <CienPuntos n={73} texto="73 de cada 100 clientes vuelven" />
        </Tarjeta>
        <Tarjeta titulo="A quién le llega">
          <PublicoCampana conMensaje={23} sinMensaje={2} textos={{ conMensaje: "Reciben el mensaje", sinMensaje: "Sin mensaje, para comparar", aria: "23 clientes reciben el mensaje y 2 no" }} />
        </Tarjeta>
        <Tarjeta titulo="Cupón">
          <Cupon valor="10 %" codigo="VUELVE10">Vigente hasta el 31 dic 2026</Cupon>
        </Tarjeta>
        <Tarjeta titulo="Quién espera">
          <div className="row">
            <ArcoEspera minutos={3} tope={15} nivel={0} icono={<MessageCircle aria-hidden="true" className="size-4" />} />
            <ArcoEspera minutos={8} tope={15} nivel={1} icono={<MessageCircle aria-hidden="true" className="size-4" />} />
            <ArcoEspera minutos={14} tope={15} nivel={2} icono={<MessageCircle aria-hidden="true" className="size-4" />} />
          </div>
        </Tarjeta>
        <Tarjeta titulo="El mensaje como lo ve el cliente">
          <VistaMensaje nombre="Mari" detalle="La Casona" texto="Hola, ¿qué le preparo?" aria="Vista del saludo" />
        </Tarjeta>
        <Tarjeta titulo="Tareas automáticas">
          <TareaEsperada ultima="2026-12-27T17:30:00Z" esperada="2026-12-27T17:50:00Z" fallo ahora="2026-12-27T18:10:00Z" textoUltima="Última: 11:30 a. m." textoEsperada="Debía correr a las 11:50 a. m." textoAhora="Ahora" />
        </Tarjeta>
        <Tarjeta titulo="Pedido guardado">
          <Ticket titulo="Pedido 1003" renglones={[{ id: "1", cantidad: 2, nombre: "Tacos al pastor", importe: "$190.00" }]} total={{ etiqueta: "Total", valor: "$190.00" }} />
        </Tarjeta>
      </Rejilla>
      <Tarjeta titulo="Interruptores">
        <ArbolInterruptores
          general={{ id: "todo", nombre: "Toda la IA", detenido: false }}
          hijos={[{ id: "wa", nombre: "Agente de WhatsApp", detenido: false }, { id: "voz", nombre: "Agente de voz", detenido: true, motivo: "Mantenimiento" }]}
          alcance="Detiene los 2 de abajo"
          textos={{ activo: "Activo", detenido: "Detenido", porElGeneral: "Detenido por el general", detener: "Detener", reactivar: "Reactivar" }}
          alCambiar={() => undefined}
        />
      </Tarjeta>
      <Tarjeta titulo="Semana de guardias">
        <SemanaGuardias
          dias={DIAS}
          ahora={{ dia: 2, minutos: 14 * 60 + 20 }}
          aria="Guardias de la semana"
          hora={hora}
          textos={{ dia: "Día", horas: "Horas", quien: "Quién", ahora: "Ahora", nadie: "Nadie" }}
          tramos={[
            ...[0, 1, 2, 3, 4].map((dia) => ({ id: `t${dia}`, dia, desde: 720, hasta: 1500, tipo: "turno" as const, titulo: "Lucía Xool", iniciales: "LX", aria: `${DIAS[dia]!.largo}, de 12:00 a 1:00, Lucía Xool` })),
            { id: "d6", dia: 6, desde: 0, hasta: 1440, tipo: "descubierto" as const, titulo: "Sin cubrir", aria: "Domingo, sin cubrir" },
          ]}
        />
      </Tarjeta>
      <Tarjeta titulo="Primeros pasos">
        <EscenaAvance hechas={["menu", "horario"]} className="max-w-[520px]" />
      </Tarjeta>
    </div>
  );
}
