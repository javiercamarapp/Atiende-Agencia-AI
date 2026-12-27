// «Mis entregas» no tiene menú: a quien no es repartidor el servidor le responde 403 y se quedaba sin salida. Se le manda a su Inicio.
import { useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import { readPersistedSession } from "../lib/auth-client.ts";
import { RepartidorPedidosPage } from "../verticals/restaurantes/pages/Repartidor.tsx";

export function RepartidorRuta() {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const [sesion] = useState(() => readPersistedSession(window.localStorage));
  const rol = sesion?.organizations.find((o) => o.slug === orgSlug)?.rol;
  // Sin sesión o sin rol conocido decide la propia pantalla (y el servidor).
  if (rol && rol !== "repartidor") return <Navigate to={`/restaurantes/${orgSlug}`} replace />;
  return <RepartidorPedidosPage />;
}
