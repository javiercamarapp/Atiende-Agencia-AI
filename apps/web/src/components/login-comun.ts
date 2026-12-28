// Tipos y validación del correo que comparten las pantallas de acceso.
import type { ReactNode } from "react";
import type { LoginSession } from "../lib/auth-client.ts";

export interface VerticalLoginHero {
  /** Ruta relativa a `import.meta.env.BASE_URL` (p. ej. "images/login-hero-citas.jpg"). */
  readonly imagen: string;
  readonly alt: string;
  readonly kicker: string;
  readonly texto: ReactNode;
  /** Lamina con foto a la derecha (como el login del repo suelto de Restaurantes) en vez del panel editorial. Solo la vertical que lo pide cambia. */
  readonly lamina?: boolean;
  /** Leyenda y texto alternativo de la lamina en ingles (la rama editorial ya trae los suyos). */
  readonly laminaEn?: { readonly kicker: string; readonly texto: ReactNode; readonly alt: string };
  /** Dimensiones de la imagen de la lamina (evita saltos de layout). */
  readonly laminaAncho?: number;
  readonly laminaAlto?: number;
}

export interface VerticalLoginProps {
  readonly apiBaseUrl: string;
  /** Identificador de la vertical que reciben el inicio con Google y el magic link ("citas"). */
  readonly vertical: string;
  /** Nombre visible en el titulo: "Bienvenido a atiende {nombre}". */
  readonly nombre: string;
  readonly descripcion: string;
  /** @default "Acceso al panel" */
  readonly kicker?: string;
  /** @default "tu@negocio.com" */
  readonly placeholderCorreo?: string;
  /** `olvidoContrasena` (por defecto activo): enlace "¿Olvidaste tu contraseña?" (PL-21); se apaga solo si la vertical no usa contraseña. */
  readonly metodos?: { readonly google?: boolean; readonly magicLink?: boolean; readonly olvidoContrasena?: boolean };
  /** Con ella se ofrece también entrar con contraseña, a quien ya creó una. `?metodo=contrasena` abre la pantalla en ese modo. */
  readonly onLoggedIn?: (session: LoginSession, landingPath: string) => void;
  readonly hero: VerticalLoginHero;
  /** Reemplaza el pie por defecto ("Pídele a tu negocio que te dé de alta"). */
  readonly pie?: ReactNode;
}

export function esCorreoValido(correo: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim());
}
