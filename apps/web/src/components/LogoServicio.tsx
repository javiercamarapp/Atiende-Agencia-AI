// Logo oficial de un servicio externo en su placa blanca, junto a su nombre escrito. Dice «este es el sistema», no «está conectado»: el estado va
// aparte y con palabra. Uso nominativo. Sin marca conocida no se dibuja nada: quien lo pinta pone su ícono de línea.
import type { ReactNode } from "react";

/** De lo específico a lo general. */
const RECONOCER: readonly (readonly [RegExp, string])[] = [
  [/whats ?app/i, "whatsapp.webp"],
  [/openrouter/i, "openrouter.svg"],
  [/openai/i, "openai.webp"],
  [/gemini/i, "gemini.webp"],
  [/google (maps|routes)|rutas de google/i, "googlemaps.webp"],
  [/google/i, "google.webp"],
  [/stripe/i, "stripe.webp"],
  [/sentry/i, "sentry.webp"],
  [/resend/i, "resend.svg"],
  [/supabase/i, "supabase.svg"],
  [/upstash/i, "upstash.svg"],
  [/\bmeta\b/i, "meta.svg"],
];

export function archivoDeMarca(nombre: string): string | null {
  return RECONOCER.find(([re]) => re.test(nombre))?.[1] ?? null;
}

export function LogoServicio({ nombre, respaldo = null }: { readonly nombre: string; readonly respaldo?: ReactNode }) {
  const archivo = archivoDeMarca(nombre);
  if (!archivo) return <>{respaldo}</>;
  return (
    <span className="placa logo-m" aria-hidden="true" data-marca={archivo.split(".")[0]}>
      <img src={`/images/marcas/${archivo}`} alt="" width={34} height={34} loading="lazy" decoding="async" data-vector={archivo.endsWith(".svg") || undefined} />
    </span>
  );
}
