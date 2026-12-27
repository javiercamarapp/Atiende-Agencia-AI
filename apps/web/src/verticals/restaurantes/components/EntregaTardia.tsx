// Avisos → «Entrega tardía»: una regla para todas las sucursales y, aparte, solo las que llevan otros minutos. El servidor guarda por sucursal;
// aquí se manda únicamente la que cambia. Una sucursal sin minutos propios usa los de fábrica, y así se cuenta.
import { useEffect, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button, Card, CardContent, EstadoVacio, Input, Selector, useT } from "@atiende/ui";
import { restaurantesAvisos } from "@atiende/ui/i18n/restaurantes/avisos";
import { guardarUmbralEntrega } from "../lib/avisos-client.ts";
import type { AvisosWire, UmbralSucursalWire } from "../lib/avisos-client.ts";
import type { SeccionConGuardar } from "./SilencioWhatsapp.tsx";

export interface ReglaTardia {
  readonly todas: string;
  /** Minutos escritos de las sucursales distintas. */
  readonly distintas: Readonly<Record<string, string>>;
}

/** La regla es la que más sucursales comparten (en empate, la de fábrica y luego la menor); las demás son las distintas. */
export function reglaDe(umbrales: readonly UmbralSucursalWire[], defecto: number): ReglaTardia {
  const de = (u: UmbralSucursalWire): number => u.entregaTardiaMin ?? defecto;
  const veces = new Map<number, number>();
  for (const u of umbrales) veces.set(de(u), (veces.get(de(u)) ?? 0) + 1);
  const [regla = defecto] = [...veces.entries()].sort((a, b) => b[1] - a[1] || Number(b[0] === defecto) - Number(a[0] === defecto) || a[0] - b[0])[0] ?? [];
  return { todas: String(regla), distintas: Object.fromEntries(umbrales.filter((u) => de(u) !== regla).map((u) => [u.propertyId, String(de(u))])) };
}

/** Lo que hay que mandar: solo las sucursales cuyos minutos cambian de verdad. */
export function cambiosDe(umbrales: readonly UmbralSucursalWire[], defecto: number, regla: ReglaTardia): { readonly propertyId: string; readonly minutos: number }[] {
  return umbrales
    .map((u) => ({ propertyId: u.propertyId, antes: u.entregaTardiaMin ?? defecto, minutos: Number(regla.distintas[u.propertyId] ?? regla.todas) }))
    .filter((c) => c.minutos !== c.antes)
    .map(({ propertyId, minutos }) => ({ propertyId, minutos }));
}

const TODAS = "todas";
const SIN_DATOS: ReglaTardia = { todas: "", distintas: {} };

export function useEntregaTardia({ apiBaseUrl, token, propertyId, datos, onGuardado }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly datos: AvisosWire | null; readonly onGuardado: () => void }): SeccionConGuardar {
  const t = useT(restaurantesAvisos);
  const umbrales = datos?.umbrales ?? null;
  const defecto = datos?.umbralDefectoMin ?? 0;
  const [min, max] = [datos?.umbralMin ?? 10, datos?.umbralMax ?? 240];
  const guardada = useMemo(() => (umbrales ? reglaDe(umbrales, defecto) : SIN_DATOS), [umbrales, defecto]);
  const [regla, setRegla] = useState<ReglaTardia>(guardada);
  const [errores, setErrores] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => setRegla(guardada), [guardada]);

  const sucio = umbrales !== null && umbrales.length > 0 && (regla.todas !== guardada.todas || JSON.stringify(regla.distintas) !== JSON.stringify(guardada.distintas));

  function validar(): boolean {
    const malos: Record<string, string> = {};
    for (const [id, texto] of [[TODAS, regla.todas], ...Object.entries(regla.distintas)] as [string, string][]) {
      // Vacío o con letras NO es 0: se rechaza antes de llamar al servidor.
      if (!/^\d+$/.test(texto.trim())) malos[id] = t("restaurantes.avisos.error.minutosEntero");
      else if (Number(texto) < min || Number(texto) > max) malos[id] = t("restaurantes.avisos.error.minutosRango", { min, max });
    }
    setErrores(malos);
    return Object.keys(malos).length === 0;
  }

  async function guardar(): Promise<void> {
    if (!umbrales) return;
    const cambios = cambiosDe(umbrales, defecto, regla);
    for (const [i, c] of cambios.entries()) {
      try {
        await guardarUmbralEntrega(fetch, apiBaseUrl, token, propertyId, c);
      } catch (err) {
        // A medias: se dice en cuál se detuvo y cuántas sí quedaron; lo escrito se conserva y volver a guardar es seguro.
        const nombre = umbrales.find((u) => u.propertyId === c.propertyId)?.nombre ?? "";
        const motivo = err instanceof Error && err.message ? err.message : t("restaurantes.avisos.error.gracia");
        throw new Error(t("restaurantes.avisos.error.graciaEn", { sucursal: nombre, motivo, hechas: i, total: cambios.length }));
      }
    }
    onGuardado();
  }

  function descartar(): void {
    setRegla(guardada);
    setErrores({});
  }

  const campo = (id: string, etiqueta: string, valor: string, cambiar: (v: string) => void) => (
    <span className="flex items-center gap-2 text-sm">
      <Input
        type="number"
        inputMode="numeric"
        aria-label={etiqueta}
        min={min}
        max={max}
        step={1}
        value={valor}
        onChange={(e) => cambiar(e.target.value)}
        aria-invalid={errores[id] ? true : undefined}
        aria-describedby={errores[id] ? `gracia-error-${id}` : undefined}
        className="w-20 max-md:h-11"
      />
      {t("restaurantes.avisos.minUnidad")}
    </span>
  );
  const error = (id: string) =>
    errores[id] ? (
      <p role="alert" id={`gracia-error-${id}`} className="m-0 text-xs text-destructive">
        {errores[id]}
      </p>
    ) : null;

  const distintas = (umbrales ?? []).filter((u) => u.propertyId in regla.distintas);
  const iguales = (umbrales ?? []).filter((u) => !(u.propertyId in regla.distintas));
  const poner = (id: string, v: string) => setRegla((r) => ({ ...r, distintas: { ...r.distintas, [id]: v } }));
  const quitar = (id: string) => setRegla((r) => ({ ...r, distintas: Object.fromEntries(Object.entries(r.distintas).filter(([k]) => k !== id)) }));

  const nodo = umbrales ? (
    <section className="flex flex-col gap-2" aria-label={t("restaurantes.avisos.tardia")}>
      <h2 className="sec-t">{t("restaurantes.avisos.tardia")}</h2>
      {umbrales.length === 0 ? (
        <EstadoVacio mensaje={t("restaurantes.avisos.sinSucursales")} />
      ) : (
        <Card>
          <CardContent className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="li-t">{umbrales.length === 1 ? umbrales[0]!.nombre : t(distintas.length > 0 ? "restaurantes.avisos.lasDemas" : "restaurantes.avisos.todas")}</p>
              {campo(TODAS, t("restaurantes.avisos.graciaTodas"), regla.todas, (v) => setRegla((r) => ({ ...r, todas: v })))}
            </div>
            {error(TODAS)}
            {distintas.map((u) => (
              <div key={u.propertyId} data-testid="sucursal-distinta" className="grid gap-1 border-t border-border pt-3">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <p className="li-t min-w-0 break-words">{u.nombre}</p>
                  <span className="flex items-center gap-1">
                    {campo(u.propertyId, t("restaurantes.avisos.graciaAria", { sucursal: u.nombre }), regla.distintas[u.propertyId]!, (v) => poner(u.propertyId, v))}
                    <Button type="button" variant="ghost" size="icon" className="max-md:size-11" aria-label={t("restaurantes.avisos.igualar", { sucursal: u.nombre })} title={t("restaurantes.avisos.igualar", { sucursal: u.nombre })} onClick={() => quitar(u.propertyId)}>
                      <X aria-hidden="true" />
                    </Button>
                  </span>
                </div>
                {error(u.propertyId)}
              </div>
            ))}
            {umbrales.length > 1 && iguales.length > 1 && (
              <label className="flex items-center gap-2 border-t border-border pt-3 text-sm text-muted-foreground">
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                <Selector className="max-md:h-11" aria-label={t("restaurantes.avisos.otraDistinta")} value="" onChange={(e) => e.target.value && poner(e.target.value, regla.todas)}>
                  <option value="">{t("restaurantes.avisos.otraDistinta")}</option>
                  {iguales.map((u) => (
                    <option key={u.propertyId} value={u.propertyId}>
                      {u.nombre}
                    </option>
                  ))}
                </Selector>
              </label>
            )}
            <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.avisos.tardiaIntro")}</p>
          </CardContent>
        </Card>
      )}
    </section>
  ) : null;

  return { sucio, validar, guardar, descartar, nodo };
}
