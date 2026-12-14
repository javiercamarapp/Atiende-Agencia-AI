// Fixtures de la API SIMULADA para el barrido de la fase 5 (QA final del rediseño): las lecturas del panel de restaurantes que el
// barrido pidio sin fixture (tiempo prometido, telefonos de acceso, historial del dia y perfil del repartidor, resumen de privacidad,
// edicion de categoria). La forma copia apps/web/src/verticals/restaurantes/lib/{autopiloto,login-telefono,repartidor-perfil,catalog}-client.ts
// y apps/web/src/pages/PrivacidadOrganizacion.tsx. Solo existe en la API simulada de e2e: jamas se usa contra el backend ni la base reales.
// Datos sinteticos: telefonos ya enmascarados, nombres ficticios del resto de las fixtures.
import { fallo } from "../respuestas.ts";
import type { Ruta } from "../tipos.ts";
import { CATEGORIAS_SEMILLA } from "./restaurantes-panel.ts";

const B = "/v1/restaurantes/:id";

type Estado = { estado: { obtener<T>(k: string, s: () => T): T } };

const hoy = (): string => new Date().toISOString().slice(0, 10);

const PERFIL_RAMON = {
  userId: "usr-2",
  vehiculoTipo: "moto",
  placas: "YUC-123-A",
  disponibilidad: "disponible",
  turno: "Tarde",
  licenciaNumero: null,
  licenciaVigencia: null,
  licenciaEstado: "sin_licencia",
  licenciaDias: null,
  emergenciaNombre: null,
  emergenciaTelefono: null,
  updatedAt: "2026-09-01T15:00:00.000Z",
};

export const rutasRestaurantesQa5: readonly Ruta[] = [
  // Tiempo prometido al cliente por canal: con pocas entregas manda el texto fijo del dueno (no se inventa una mediana).
  {
    metodo: "GET",
    patron: `${B}/admin/autopiloto/tiempo`,
    manejador: () => ({ tiempo: { origen: "texto_fijo", rango: null, texto: "35 a 45 minutos", saturacion: "normal", muestras: 6 } }),
  },
  // Celulares de acceso del equipo: siempre enmascarados.
  {
    metodo: "GET",
    patron: `${B}/admin/staff/telefonos-acceso`,
    roles: ["owner", "admin"],
    manejador: () => ({ telefonos: [{ userId: "usr-2", telefonoEnmascarado: "•••• •• 42" }] }),
  },
  // Perfil operativo del repartidor (lo ve gestion).
  {
    metodo: "GET",
    patron: `${B}/admin/staff/:userId/perfil-repartidor`,
    roles: ["owner", "admin"],
    manejador: (p) => ({ disponible: true, hoy: hoy(), perfil: p.params.userId === "usr-2" ? PERFIL_RAMON : null }),
  },
  // Historial del dia del repartidor: entregas de hoy y su corte de efectivo (los pedidos sin metodo no se suman al efectivo).
  {
    metodo: "GET",
    patron: `${B}/repartidor/historial-dia`,
    manejador: () => ({
      fecha: hoy(),
      zonaHoraria: "America/Merida",
      entregas: [
        { id: "ord-101", customerName: "Marisol Pech", total: 245, paymentMethod: "efectivo", status: "entregado", deliveredAt: new Date(Date.now() - 3_600_000).toISOString() },
        { id: "ord-102", customerName: "Jorge Canul", total: 180, paymentMethod: "tarjeta", status: "entregado", deliveredAt: new Date(Date.now() - 1_800_000).toISOString() },
      ],
      totales: { pedidos: 2, totalCentavos: 42_500, efectivoCentavos: 24_500, efectivoPedidos: 1, tarjetaCentavos: 18_000, sinMetodoPedidos: 0 },
    }),
  },
  // Privacidad de la organizacion: el catalogo aun no esta en esta base simulada; vacio honesto, nunca datos inventados.
  {
    metodo: "GET",
    patron: "/v1/privacidad/resumen",
    manejador: () => ({ disponible: false, mensaje: "La privacidad de la organización aún no está disponible en este entorno." }),
  },
  // Renombrar o reordenar una categoria.
  {
    metodo: "PATCH",
    patron: `${B}/admin/categories/:categoryId`,
    roles: ["owner", "admin"],
    manejador: (p) => {
      const cats = (p as Estado).estado.obtener("rest.categorias", () => structuredClone([...CATEGORIAS_SEMILLA]));
      const c = cats.find((x) => x.id === p.params.categoryId);
      if (!c) return fallo(404, "Categoría no encontrada");
      const cuerpo = (p.cuerpo ?? {}) as { name?: string; slug?: string; displayOrder?: number };
      if (cuerpo.name !== undefined && !cuerpo.name.trim()) return fallo(400, "El nombre es obligatorio");
      Object.assign(c, cuerpo.name !== undefined ? { name: cuerpo.name.trim() } : {}, cuerpo.slug !== undefined ? { slug: cuerpo.slug } : {}, cuerpo.displayOrder !== undefined ? { displayOrder: cuerpo.displayOrder } : {});
      return { category: c };
    },
  },
  // Entrada por celular (publica): este entorno no envia SMS, asi que se declara no disponible (el login lo oculta).
  { metodo: "GET", patron: "/auth/login-telefono/estado", publica: true, manejador: () => ({ disponible: false }) },
];
