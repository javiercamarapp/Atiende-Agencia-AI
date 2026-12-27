// Avisos: que recibe por CORREO cada owner/admin (avisos urgentes y resumen del dia, por separado). Se carga y se guarda solo contra
// GET/PUT .../admin/avisos/correo; el interruptor cambia unicamente cuando el servidor confirma. No se muestra a quien no es owner/admin.
import { useEffect, useState } from "react";
import { EstadoCargando, EstadoError, Switch, useT } from "@atiende/ui";
import { restaurantesAvisosCorreo } from "@atiende/ui/i18n/restaurantes/avisosCorreo";
import { fetchAvisosCorreo, guardarAvisoCorreo } from "../lib/avisos-correo-client.ts";
import { FilaAviso, NoLlega } from "./FilaAviso.tsx";
import type { AvisosCorreoWire, CanalCorreoWire } from "../lib/avisos-correo-client.ts";

const CANALES = [
  { canal: "avisos", titulo: "restaurantes.avisosCorreo.avisos", detalle: "restaurantes.avisosCorreo.avisosDetalle" },
  { canal: "resumen", titulo: "restaurantes.avisosCorreo.resumen", detalle: "restaurantes.avisosCorreo.resumenDetalle" },
] as const;

export function AvisosPorCorreo({ apiBaseUrl, token, propertyId, role }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly role: string }) {
  const t = useT(restaurantesAvisosCorreo);
  const permitido = role === "owner" || role === "admin";
  const [datos, setDatos] = useState<AvisosCorreoWire | null>(null);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  const [ocupado, setOcupado] = useState<CanalCorreoWire | null>(null);
  const [estado, setEstado] = useState<{ readonly mal: boolean; readonly texto: string } | null>(null);

  useEffect(() => {
    if (!permitido) return;
    let vivo = true;
    fetchAvisosCorreo(fetch, apiBaseUrl, token, propertyId).then(
      (d) => {
        if (!vivo) return;
        setDatos(d);
        setError(false);
      },
      () => {
        if (vivo) setError(true);
      },
    );
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, permitido, version]);

  if (!permitido) return null;

  async function cambiar(canal: CanalCorreoWire, enabled: boolean) {
    setOcupado(canal);
    setEstado(null);
    try {
      await guardarAvisoCorreo(fetch, apiBaseUrl, token, propertyId, { canal, enabled });
      setDatos((d) => (d ? { ...d, [canal]: enabled } : d));
      setEstado({ mal: false, texto: t("restaurantes.avisosCorreo.ok") });
    } catch {
      setEstado({ mal: true, texto: t("restaurantes.avisosCorreo.error.guardar") });
    } finally {
      setOcupado(null);
    }
  }

  // Siempre van dentro de la lista «Lo que me llega»: la columna de la campana queda vacía y se dice para el lector.
  if (error) return <div className="p-3"><EstadoError mensaje={t("restaurantes.avisosCorreo.error.cargar")} onReintentar={() => setVersion((n) => n + 1)} compacto /></div>;
  if (datos === null) return <div className="p-3"><EstadoCargando lineas={2} /></div>;
  if (!datos.disponible) return <p className="m-0 px-[18px] py-3 text-xs text-muted-foreground">{t("restaurantes.avisosCorreo.noDisponible")}</p>;
  return (
    <>
      {CANALES.map((c) => (
        <FilaAviso
          key={c.canal}
          titulo={t(c.titulo)}
          ayuda={t(c.detalle)}
          campana={<NoLlega texto={t("restaurantes.avisosCorreo.soloCorreo")} />}
          correo={<Switch aria-label={t("restaurantes.avisosCorreo.recibir", { aviso: t(c.titulo) })} checked={datos[c.canal]} disabled={ocupado !== null} onCheckedChange={(v) => void cambiar(c.canal, v)} />}
        />
      ))}
      {estado && (
        <p role="status" className={`m-0 px-[18px] py-2 text-sm ${estado.mal ? "text-destructive" : "text-foreground"}`}>
          {estado.texto}
        </p>
      )}
    </>
  );
}
