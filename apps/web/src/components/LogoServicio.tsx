// Logo oficial de un servicio externo en su placa blanca, junto a su nombre escrito. Dice «este es el sistema», no «está conectado»: el estado va
// aparte y con palabra. Uso nominativo. Sin marca conocida no se dibuja nada: quien lo pinta pone su ícono de línea.
import type { ReactNode } from "react";

/** De lo específico a lo general. */
const RECONOCER: readonly (readonly [RegExp, string])[] = [
  [/whats ?app/i, "whatsapp.webp"],
  [/rappi/i, "rappi.webp"],
  [/uber ?eats|^uber$/i, "ubereats.webp"],
  [/didi/i, "didifood.webp"],
  [/soft ?restaurant/i, "softrestaurant.webp"],
  [/excel/i, "excel.webp"],
  [/waze/i, "waze.webp"],
  [/google authenticator/i, "googleauthenticator.webp"],
  [/microsoft authenticator/i, "microsoftauthenticator.webp"],
  [/1password/i, "onepassword.webp"],
  [/elevenlabs/i, "elevenlabs.webp"],
  [/deepgram/i, "deepgram.webp"],
  [/openrouter/i, "openrouter.svg"],
  [/deepseek/i, "deepseek.webp"],
  [/claude|anthropic/i, "claude.webp"],
  [/openai|\bgpt-/i, "openai.webp"],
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

/** `m` 34, en listas y cabezas de tarjeta; `s` 24, en un renglón de tabla o junto a un texto. */
export function LogoServicio({ nombre, respaldo = null, tam = "m" }: { readonly nombre: string; readonly respaldo?: ReactNode; readonly tam?: "s" | "m" }) {
  const archivo = archivoDeMarca(nombre);
  if (!archivo) return <>{respaldo}</>;
  return (
    <span className="placa logo-m" aria-hidden="true" data-tam={tam} data-marca={archivo.split(".")[0]}>
      <img src={`/images/marcas/${archivo}`} alt="" width={34} height={34} loading="lazy" decoding="async" data-vector={archivo.endsWith(".svg") || undefined} />
    </span>
  );
}

/** El nombre del servicio con su logo delante; sin marca conocida, solo el nombre. */
export function ConLogo({ nombre, children }: { readonly nombre: string; readonly children?: ReactNode }) {
  if (!archivoDeMarca(nombre)) return <>{children ?? nombre}</>;
  return (
    <span className="con-logo">
      <LogoServicio nombre={nombre} tam="s" />
      <span>{children ?? nombre}</span>
    </span>
  );
}

/** Los logos de los servicios que ya nombra el texto de al lado. */
export function LogosServicio({ nombres }: { readonly nombres: readonly string[] }) {
  return (
    <span className="flex items-center gap-1.5" aria-hidden="true">
      {nombres.map((n) => (
        <LogoServicio key={n} nombre={n} tam="s" />
      ))}
    </span>
  );
}
