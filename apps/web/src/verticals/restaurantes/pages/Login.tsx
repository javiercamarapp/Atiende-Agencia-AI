// Pantalla de login del panel de restaurantes: usa el <VerticalLogin> unificado y solo aporta el copy y la imagen. Se entra con Google, con un
// enlace por correo (lo normal) o con contraseña, para quien ya creó una (decisión del dueño, 28-dic-2026).
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { LoginSession } from "../../../lib/auth-client.ts";
import { VerticalLogin } from "../../../components/VerticalLogin.tsx";
import { useDocumentTitle } from "../../../shell/use-document-title.ts";
import { consultarDisponibilidadLoginCelular } from "../lib/login-telefono-client.ts";

export interface LoginPageProps {
  readonly apiBaseUrl: string;
  /** Solo la entrada con contraseña termina aquí; Google y el enlace vuelven por `GoogleCallbackPage`. */
  readonly onLoggedIn: (session: LoginSession, landingPath: string) => void;
}

export function RestaurantesLoginPage({ apiBaseUrl, onLoggedIn }: LoginPageProps) {
  useDocumentTitle("Restaurantes");
  // El acceso de repartidores por celular solo se ofrece cuando el servidor lo tiene encendido (bandera + plantilla aprobada); si no, no hay enlace.
  const [conCelular, setConCelular] = useState(false);
  useEffect(() => {
    let vivo = true;
    void consultarDisponibilidadLoginCelular(fetch, apiBaseUrl).then((ok) => {
      if (vivo) setConCelular(ok);
    });
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl]);
  return (
    <VerticalLogin
      apiBaseUrl={apiBaseUrl}
      vertical="restaurantes"
      nombre="restaurantes"
      descripcion="El panel de operación de tu restaurante."
      placeholderCorreo="tu@correo.com"
      onLoggedIn={onLoggedIn}
      pie={
        <>
          ¿Sin acceso? <span className="font-semibold text-foreground">Pídele a tu restaurante que te dé de alta.</span> ¿Eres dueño?{" "}
          <Link to="/restaurantes/registro" className="font-semibold text-foreground underline underline-offset-2">
            Crea tu cuenta
          </Link>
          {conCelular ? (
            <>
              {" "}
              <Link to="/restaurantes/acceso-repartidor" className="font-semibold text-foreground underline underline-offset-2">
                Soy repartidor: entrar con mi celular
              </Link>
            </>
          ) : null}
        </>
      }
      hero={{
        lamina: true,
        imagen: "images/login-hero-restaurantes-lamina.jpg",
        laminaAncho: 1054,
        laminaAlto: 1400,
        alt: "Taquero cortando trompo de pastor en un puesto de noche, con clientes sonriendo a su alrededor.",
        kicker: "Pedidos por voz y WhatsApp",
        texto: (
          <>
            Restaurantes en México.
            <br />
            El cierre del turno, solo.
          </>
        ),
        laminaEn: {
          kicker: "Orders by voice and WhatsApp",
          alt: "Taquero slicing trompo al pastor at a night-time stand, with smiling customers around him.",
          texto: (
            <>
              Restaurants in Mexico.
              <br />
              Closing the shift, on its own.
            </>
          ),
        },
      }}
    />
  );
}
