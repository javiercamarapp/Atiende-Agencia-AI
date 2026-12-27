// Catálogo de desarrollo de las piezas de `@atiende/ui/plan/*` (solo `vite dev`, ver CatalogoOverlays.tsx). Los datos son de ejemplo.
import { useState } from "react";
import { Button, FormDialog, FormField, Input, Label, Pila, Rejilla, SelectorIdioma, Tarjeta, formatMoney } from "@atiende/ui";
import { BarraPartes } from "@atiende/ui/plan/BarraPartes";
import { CampoFecha, type RangoFechas } from "@atiende/ui/plan/CampoFecha";
import { CampoMes } from "@atiende/ui/plan/CampoMes";
import { PistaPlazo } from "@atiende/ui/plan/PistaPlazo";
import { SinAcceso } from "@atiende/ui/plan/SinAcceso";

const pesos = (v: number) => `$${formatMoney(v, 0)}`;
const SEMANA = { id: "semana", etiqueta: "Semana pasada", desde: "2026-09-21", hasta: "2026-09-27" };
const MES = { id: "mes", etiqueta: "Mes pasado", desde: "2026-08-01", hasta: "2026-08-31" };

export function CatalogoPlan() {
  const [dia, setDia] = useState<string | null>("2026-09-21");
  const [vigencia, setVigencia] = useState<string | null>(null);
  const [rango, setRango] = useState<RangoFechas | null>(SEMANA);
  const [mes, setMes] = useState<string>("2026-12");
  const [dialogo, setDialogo] = useState<"con" | "sin" | null>(null);
  return (
    <div className="sk-pag" data-testid="catalogo-plan">
      <div className="row">
        <h2 className="sp font-display text-lg font-semibold">Piezas del plan</h2>
        <SelectorIdioma />
      </div>
      <Rejilla cols="g2">
        <Tarjeta titulo="Campos de fecha y de mes">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Desde">{(p) => <CampoFecha {...p} etiqueta="Desde" valor={dia} alCambiar={setDia} max="2026-12-27" />}</FormField>
            <FormField label="Vigencia" hint="Opcional">{(p) => <CampoFecha {...p} etiqueta="Vigencia" valor={vigencia} alCambiar={setVigencia} borrable />}</FormField>
            <FormField label="Periodo">{(p) => <CampoFecha {...p} rango etiqueta="Periodo" valor={rango} alCambiar={setRango} atajos={[SEMANA, MES]} max="2026-12-27" />}</FormField>
            <FormField label="Mes">{(p) => <CampoMes {...p} etiqueta="Mes" valor={mes} alCambiar={setMes} min="2025-03" max="2026-12" />}</FormField>
          </div>
        </Tarjeta>
        <Tarjeta titulo="Formulario con contexto">
          <div className="row">
            <Button variant="outline" onClick={() => setDialogo("con")}>Con contexto</Button>
            <Button variant="outline" onClick={() => setDialogo("sin")}>Sin contexto</Button>
          </div>
        </Tarjeta>
        <Tarjeta titulo="715 de 1,309 llamadas terminaron en pedido">
          <Pila>
            <BarraPartes
              animar
              total={1309}
              texto="1,309 llamadas: 715 con pedido, 135 pasaron a una persona, 459 colgaron"
              partes={[
                { id: "p", etiqueta: "Pedido", valor: 715, tono: "acento" },
                { id: "h", etiqueta: "Pasó a una persona", valor: 135, tono: "medio" },
                { id: "c", etiqueta: "Colgó", valor: 459, tono: "contorno" },
              ]}
            />
            <BarraPartes
              total={6920}
              formato={pesos}
              texto="Cobrado $6,920: efectivo $3,830, tarjeta $2,155, transferencia $935"
              partes={[
                { id: "e", etiqueta: "Efectivo", valor: 3830, tono: "acento" },
                { id: "t", etiqueta: "Tarjeta", valor: 2155, tono: "medio" },
                { id: "x", etiqueta: "Transferencia", valor: 935, tono: "suave" },
              ]}
            />
            <BarraPartes
              total={20}
              marca={{ valor: 16, etiqueta: "Mínimo 16" }}
              texto="20 mensajes: 14 aprobados, 3 en revisión, 1 con problema, 2 sin enviar"
              partes={[
                { id: "a", etiqueta: "Aprobados", valor: 14, tono: "acento" },
                { id: "r", etiqueta: "En revisión", valor: 3, tono: "aviso" },
                { id: "p", etiqueta: "Con problema", valor: 1, tono: "peligro" },
                { id: "s", etiqueta: "Sin enviar", valor: 2, tono: "contorno" },
              ]}
            />
            <p className="muted sm">Las partes no suman el total, así que no se dibuja:</p>
            <BarraPartes total={10} texto="No cuadra" partes={[{ id: "a", etiqueta: "Uno", valor: 4, tono: "acento" }]} />
          </Pila>
        </Tarjeta>
        <Tarjeta titulo="Plazos">
          <Pila>
            <PistaPlazo inicio="2026-12-13" vence="2027-01-02" ahora="2026-12-27" texto="Faltan 6 días" />
            <PistaPlazo inicio="2026-12-04" vence="2026-12-24" ahora="2026-12-27" texto="Venció hace 3 días" />
            <PistaPlazo inicio="2026-09-01" vence="2026-09-21" ahora="2026-12-27" texto="Venció hace 97 días" />
            <PistaPlazo inicio="2026-12-27" vence="2026-12-27" ahora="2026-12-27" texto="Sin plazo" />
          </Pila>
        </Tarjeta>
      </Rejilla>
      <Tarjeta titulo="Sin permiso">
        <SinAcceso titulo="Esta pantalla es del dueño" mensaje="Con tu acceso de mostrador puedes ver los pedidos y la cola de la cocina." accion={<Button>Ir a Pedidos</Button>} />
      </Tarjeta>
      <FormDialog
        open={dialogo !== null}
        onOpenChange={() => setDialogo(null)}
        titulo="Cambiar precio"
        subtitulo="Cochinita pibil, sucursal Norte"
        contexto={
          dialogo === "con" ? (
            <div className="grid gap-1.5">
              <span className="muted sm">Hoy cuesta</span>
              <b className="text-xl tabular-nums">$90.00</b>
              <span className="muted sm">En las otras seis sucursales cuesta lo mismo.</span>
              <span className="muted sm">Último cambio: 4 nov 2026.</span>
            </div>
          ) : undefined
        }
        onGuardar={() => setDialogo(null)}
      >
        <div className="grid gap-3">
          <FormField label="Precio nuevo">
            <Input inputMode="decimal" defaultValue="95.00" />
          </FormField>
          <div className="grid gap-1.5">
            <Label htmlFor="plan-desde">A partir de</Label>
            <CampoFecha id="plan-desde" etiqueta="A partir de" valor={dia} alCambiar={setDia} />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}
