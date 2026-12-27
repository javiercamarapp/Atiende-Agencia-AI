// Mantiene la pantalla encendida mientras hay una entrega en curso (Screen Wake Lock). El navegador suelta el permiso al ocultar la pestaña: se vuelve a
// pedir al regresar. Donde no existe o el celular lo niega (bateria baja) no pasa nada: devuelve false y la pantalla no lo promete.
import { useEffect, useState } from "react";

export function usePantallaEncendida(activa: boolean): boolean {
  const [encendida, setEncendida] = useState(false);
  useEffect(() => {
    if (!activa || typeof navigator === "undefined" || !("wakeLock" in navigator)) return undefined;
    let vivo = true;
    let candado: WakeLockSentinel | null = null;
    const pedir = async () => {
      if (!vivo || document.visibilityState !== "visible" || (candado && !candado.released)) return;
      try {
        const nuevo = await navigator.wakeLock.request("screen");
        if (!vivo) return void nuevo.release().catch(() => undefined);
        candado = nuevo;
        setEncendida(true);
        nuevo.addEventListener("release", () => vivo && setEncendida(false));
      } catch {
        if (vivo) setEncendida(false);
      }
    };
    const alVolver = () => void pedir();
    void pedir();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", alVolver);
      setEncendida(false);
      void candado?.release().catch(() => undefined);
    };
  }, [activa]);
  return encendida;
}
