// Raíz de la app: quien llega sin sesión elige su producto. Rentas (Arrendia) y Transportes (Likida) son productos hermanos con su propio sitio.
// Sin lógica de sesión: si ya hay una, el panel de esa vertical la reconoce al entrar.
import { Link } from "react-router-dom";
import { AtiendeWordmark } from "@atiende/ui";
import "../pages/acceso.css";

interface VerticalEntry {
  readonly slug: string;
  readonly nombre: string;
  readonly descripcion: string;
  /** Producto hermano fuera de Atiende (orden de Javier, 14-dic): la tarjeta abre su sitio en vez de un login de este monorepo. */
  readonly externo?: string;
}

const VERTICALES: readonly VerticalEntry[] = [
  { slug: "restaurantes", nombre: "Atiende · Restaurantes", descripcion: "Tus meseros y tu agente de IA, tomando el mismo pedido." },
  { slug: "propiedades", nombre: "Arrendia · Administración de rentas y propiedades", descripcion: "Contratos, cobranza y propiedades.", externo: "https://arrendia.vercel.app" },
  { slug: "transportes", nombre: "Likida · Transportes", descripcion: "Bitácoras, liquidaciones y flota.", externo: "https://likida.ai" },
];

export function SeleccionarVerticalPage() {
  return (
    <main className="pub">
      <AtiendeWordmark markClassName="h-7 w-auto" className="[&>span]:text-2xl [&>span]:leading-7" />
      <div className="text-center">
        <h1>¿A qué negocio quieres entrar?</h1>
        <p className="muted mt-2">
          Elige tu producto para ir a su panel de acceso. ¿Tienes un restaurante?{" "}
          <Link to="/restaurantes/registro" className="font-semibold text-primary hover:underline">
            Crea tu cuenta
          </Link>
        </p>
      </div>
      <div className="grid w-full max-w-4xl gap-3 sm:grid-cols-3">
        {VERTICALES.map(({ slug, nombre, descripcion, externo }) => {
          const contenido = (
            <>
              <img src={`${import.meta.env.BASE_URL}images/login-hero-${slug}.jpg`} alt="" />
              <span>
                <b>{nombre}</b>
                <small>{descripcion}</small>
              </span>
            </>
          );
          return externo ? (
            <a key={slug} href={externo} rel="noopener" className="pub-t">
              {contenido}
            </a>
          ) : (
            <Link key={slug} to={`/${slug}/login`} className="pub-t">
              {contenido}
            </Link>
          );
        })}
      </div>
      <p className="muted sm text-center">
        Al continuar, aceptas los{" "}
        <Link to="/terminos" className="font-semibold text-primary hover:underline">
          Términos de Servicio
        </Link>{" "}
        y el{" "}
        <Link to="/privacidad" className="font-semibold text-primary hover:underline">
          Aviso de Privacidad
        </Link>{" "}
        de atiende.ai.
      </p>
    </main>
  );
}
