// Inicio de sesión: Google (si el entorno lo tiene) y enlace por correo. La lógica de red vive en lib/google-auth.ts.
export { VerticalLoginDs3 as VerticalLogin } from "./VerticalLoginDs3.tsx";
export { esCorreoValido, type VerticalLoginHero, type VerticalLoginProps } from "./login-comun.ts";
