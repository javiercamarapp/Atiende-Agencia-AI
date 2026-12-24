// Catalogo de las plantillas de WhatsApp (Meta) que usa atiende: FUENTE UNICA del texto que se manda a revision. Modulo puro, sin imports ni red, para que
// `scripts/plantillas-meta/generar.ts` lo lea con `node --experimental-strip-types`. El codigo que envia (packages/domain-restaurantes, auth-login-telefono y la
// migracion 052) solo declara nombre, idioma y valores; `apps/api/tests/plantillas-meta-envios.spec.ts` comprueba que coincidan con esto en nombre y numero.
//
// Reglas de redaccion: trato de usted, sin emojis, sin promociones en las de utilidad (Meta las pasaria a marketing) y datos ficticios en los ejemplos.
// Un cambio de texto en una plantilla ya aprobada exige editarla en Meta y volver a revision.

export type CategoriaPlantilla = "UTILITY" | "AUTHENTICATION" | "MARKETING";

export interface VariablePlantilla {
  /** Nombre que se registra en `core.whatsapp_plantilla.variables` (minusculas, digitos y guion bajo). */
  readonly nombre: string;
  /** Valor FICTICIO que Meta pide para revisar. Sin #, $ ni %. */
  readonly ejemplo: string;
}

interface PlantillaBase {
  readonly nombre: string;
  readonly idioma: "es_MX";
  /** Evento con el que se registra en `core.whatsapp_plantilla` (unico por organizacion y vertical). */
  readonly evento: string;
  /** Variables del cuerpo en el orden de {{1}}, {{2}}... */
  readonly variables: readonly VariablePlantilla[];
  readonly cuando: string;
  readonly destinatario: string;
  /** Archivo que la envia. Una plantilla que ningun codigo envia no va en el catalogo. */
  readonly productor: string;
  /** Que pasa hoy si Meta no la ha aprobado o no esta registrada. */
  readonly siFalta: string;
}

export interface PlantillaTexto extends PlantillaBase {
  readonly categoria: "UTILITY" | "MARKETING";
  readonly encabezado: string;
  readonly cuerpo: string;
  readonly pie: string;
  /** Botones de respuesta rapida: su texto llega al agente como si el cliente lo hubiera escrito. */
  readonly botones: readonly string[];
}

/** Autenticacion: el texto lo pone Meta; solo se eligen la recomendacion de seguridad, la vigencia y el boton de copiar. */
export interface PlantillaAutenticacion extends PlantillaBase {
  readonly categoria: "AUTHENTICATION";
  readonly recomendacionSeguridad: boolean;
  readonly vigenciaMinutos: number;
  readonly textoBoton: string;
}

export type PlantillaMeta = PlantillaTexto | PlantillaAutenticacion;

const PIE_PEDIDO = "Mensaje automático sobre su pedido";
const PIE_BAJA = "Responda BAJA para no recibir promociones";
/** `pideUnaPersona` (domain-restaurantes) reconoce este texto y pasa la conversacion al equipo. */
export const BOTON_PERSONA = "Hablar con una persona";
/** Una respuesta cualquiera abre de nuevo las 24 h; este boton la da con un toque. */
export const BOTON_CONTINUAR = "Continuar";
/** `detectarOptOut` (whatsapp-gateway) reconoce este texto como baja. */
export const BOTON_BAJA = "Dar de baja";

const NOMBRE: VariablePlantilla = { nombre: "nombre", ejemplo: "Ana" };
const SUCURSAL: VariablePlantilla = { nombre: "sucursal", ejemplo: "Restaurante Demo Centro" };
const FOLIO: VariablePlantilla = { nombre: "folio", ejemplo: "1234" };
const TOTAL: VariablePlantilla = { nombre: "total", ejemplo: "250.00 MXN" };
const TIEMPO: VariablePlantilla = { nombre: "tiempo", ejemplo: "40 a 50 minutos" };
const PRODUCTOS: VariablePlantilla = { nombre: "productos", ejemplo: "2 Agua de jamaica y 1 Orden de guacamole" };

const EL_CLIENTE = "Cliente del pedido";
const SOLO_VENTANA = "Sale como texto libre; si el cliente no escribió en las últimas 24 h, Meta lo rechaza y el mensaje queda como no entregado.";
const AVISO_ESTADO = "packages/domain-restaurantes/src/order-notifications.ts";
const AUTOPILOTO = "packages/domain-restaurantes/src/autopiloto/servicio.ts";
const AGREGADOS = "packages/domain-restaurantes/src/agregados/servicio.ts";

export const PLANTILLAS_META: readonly PlantillaMeta[] = [
  // ---- Ciclo del pedido ----
  {
    nombre: "pedido_recibido",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.recibido",
    encabezado: "Recibimos su pedido",
    cuerpo: "Gracias por su pedido en {{1}}. Quedó registrado con el folio {{2}}.\n\nTiempo estimado: {{3}}. Si necesita corregir algún dato, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [SUCURSAL, FOLIO, TIEMPO],
    cuando: "Al registrarse un pedido hecho por llamada o por la página web.",
    destinatario: EL_CLIENTE,
    productor: AUTOPILOTO,
    siFalta: "No se envía nada (estado «plantilla_no_aprobada»); el pedido se crea igual.",
  },
  {
    nombre: "pedido_confirmado",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.status.preparando",
    encabezado: "Pedido confirmado",
    cuerpo: "Hola {{1}}, su pedido en {{2}} por un total de {{3}} fue confirmado y ya lo estamos preparando.\n\nSi tiene alguna duda, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, SUCURSAL, TOTAL],
    cuando: "Cuando la cocina empieza a preparar el pedido.",
    destinatario: EL_CLIENTE,
    productor: AVISO_ESTADO,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "pedido_en_camino",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.en_camino",
    encabezado: "Su pedido va en camino",
    cuerpo: "Su pedido de {{1}} con folio {{2}} ya salió con el repartidor.\n\nTiempo estimado de llegada: {{3}}. Si tiene alguna duda, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [SUCURSAL, FOLIO, TIEMPO],
    cuando: "Cuando un pedido a domicilio sale con el repartidor. Una sola vez por pedido.",
    destinatario: EL_CLIENTE,
    productor: "packages/domain-restaurantes/src/aviso-en-camino.ts",
    siFalta: "Dentro de las 24 h sale como texto; fuera de ellas no se envía y el dueño recibe una notificación en el panel.",
  },
  {
    nombre: "pedido_listo_para_recoger",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.status.listo_para_recoger",
    encabezado: "Su pedido está listo",
    cuerpo: "Hola {{1}}, su pedido ya está listo para recoger en {{2}}.\n\nAl llegar al mostrador, mencione el folio {{3}} para que se lo entreguen.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, SUCURSAL, FOLIO],
    cuando: "Cuando un pedido para recoger queda listo.",
    destinatario: EL_CLIENTE,
    productor: AVISO_ESTADO,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "pedido_entregado",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.status.entregado",
    encabezado: "Pedido entregado",
    cuerpo: "Hola {{1}}, su pedido de {{2}} con folio {{3}} fue entregado. Buen provecho.\n\nSi algo no llegó como lo pidió, responda a este mensaje para que lo revisemos.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, SUCURSAL, FOLIO],
    cuando: "Cuando el pedido se marca como entregado.",
    destinatario: EL_CLIENTE,
    productor: AVISO_ESTADO,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "pedido_cancelado",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.status.cancelado",
    encabezado: "Pedido cancelado",
    cuerpo: "Hola {{1}}, su pedido en {{2}} con folio {{3}} fue cancelado.\n\nSi no solicitó la cancelación o tiene alguna duda, responda a este mensaje y el equipo le atenderá.",
    pie: PIE_PEDIDO,
    botones: [BOTON_PERSONA],
    variables: [NOMBRE, SUCURSAL, FOLIO],
    cuando: "Cuando el pedido se cancela, por el restaurante o a petición del cliente.",
    destinatario: EL_CLIENTE,
    productor: AVISO_ESTADO,
    siFalta: SOLO_VENTANA,
  },
  // ---- Decisiones de la sucursal ----
  {
    nombre: "pedido_aprobado",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.aprobado",
    encabezado: "La sucursal aceptó su pedido",
    cuerpo: "Hola {{1}}, su pedido en {{2}} por un total de {{3}} ya fue revisado y aceptado.\n\nLe avisaremos por este medio cuando haya novedades. Si necesita algo, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, SUCURSAL, TOTAL],
    cuando: "Cuando la sucursal aprueba un pedido grande que estaba en revisión.",
    destinatario: EL_CLIENTE,
    productor: AUTOPILOTO,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "pedido_no_confirmado",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.no_confirmado",
    encabezado: "No pudimos confirmar su pedido",
    cuerpo: "Hola {{1}}, lamentamos avisarle que no fue posible confirmar su pedido en {{2}} con folio {{3}}, por lo que no se preparará.\n\nUna persona del equipo le contactará por este medio para ayudarle.",
    pie: PIE_PEDIDO,
    botones: [BOTON_PERSONA],
    variables: [NOMBRE, SUCURSAL, FOLIO],
    cuando: "Cuando la sucursal rechaza un pedido grande que estaba en revisión.",
    destinatario: EL_CLIENTE,
    productor: AUTOPILOTO,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "cancelacion_no_posible",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.cancelacion_no_posible",
    encabezado: "Su pedido sigue en proceso",
    cuerpo: "Hola {{1}}, recibimos su solicitud de cancelación. No fue posible cancelar su pedido en {{2}} con folio {{3}} porque ya está en proceso.\n\nSi necesita algo más, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [BOTON_PERSONA],
    variables: [NOMBRE, SUCURSAL, FOLIO],
    cuando: "Cuando el cliente pidió cancelar y la sucursal decide mantener el pedido.",
    destinatario: EL_CLIENTE,
    productor: AUTOPILOTO,
    siFalta: SOLO_VENTANA,
  },
  // ---- Respuesta a una queja ----
  {
    nombre: "compensacion_sin_costo_extra",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.compensacion.sin",
    encabezado: "Recibimos su reporte",
    cuerpo: "Hola {{1}}, lamentamos el inconveniente con su pedido de {{2}} con folio {{3}}. La sucursal ya revisó su reporte y lo tomará en cuenta para mejorar.\n\nSi desea agregar algo, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [BOTON_PERSONA],
    variables: [NOMBRE, SUCURSAL, FOLIO],
    cuando: "Cuando la sucursal cierra una queja sin compensación.",
    destinatario: "Cliente que reportó un problema con su pedido",
    productor: AUTOPILOTO,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "compensacion_reposicion",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "order.compensacion.reposicion",
    encabezado: "Repondremos su producto",
    cuerpo: "Hola {{1}}, lamentamos el inconveniente con su pedido de {{2}} con folio {{3}}. La sucursal le enviará la reposición sin costo.\n\nSi tiene alguna duda, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, SUCURSAL, FOLIO],
    cuando: "Cuando la sucursal decide reponer el producto de una queja.",
    destinatario: "Cliente que reportó un problema con su pedido",
    productor: AUTOPILOTO,
    siFalta: SOLO_VENTANA,
  },
  {
    // Meta clasifica como marketing cualquier mensaje con codigo de descuento, aunque compense una queja: se declara asi desde el inicio.
    nombre: "compensacion_descuento",
    idioma: "es_MX",
    categoria: "MARKETING",
    evento: "order.compensacion.descuento",
    encabezado: "Un descuento para su próximo pedido",
    cuerpo: "Hola {{1}}, lamentamos el inconveniente con su pedido de {{2}}. En su próximo pedido puede usar el código {{3}} para obtener un {{4}} por ciento de descuento.\n\nEs válido una sola vez durante 30 días.",
    pie: PIE_BAJA,
    botones: [BOTON_BAJA],
    variables: [NOMBRE, SUCURSAL, { nombre: "codigo", ejemplo: "DEMO15" }, { nombre: "porcentaje", ejemplo: "15" }],
    cuando: "Cuando la sucursal compensa una queja con un descuento.",
    destinatario: "Cliente que reportó un problema y aceptó recibir promociones",
    productor: AUTOPILOTO,
    siFalta: "Sin plantilla o sin consentimiento de promociones sale como texto libre, que solo llega si el cliente escribió en las últimas 24 h.",
  },
  // ---- Agregados a un pedido ya registrado ----
  {
    nombre: "agregado_aceptado",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "agregado.aceptado",
    encabezado: "Actualizamos su pedido",
    cuerpo: "Hola {{1}}, ya agregamos lo que solicitó: {{2}}.\n\nSu pedido con folio {{3}} tiene un nuevo total de {{4}}. Si algo no es correcto, responda a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, PRODUCTOS, FOLIO, TOTAL],
    cuando: "Cuando la sucursal acepta agregar productos a un pedido.",
    destinatario: "Cliente que pidió el agregado",
    productor: AGREGADOS,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "agregado_rechazado",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "agregado.rechazado",
    encabezado: "No pudimos hacer el cambio",
    cuerpo: "Hola {{1}}, por ahora no pudimos agregar lo que solicitó: {{2}}. Su pedido original con folio {{3}} sigue en marcha.\n\nEn breve le llamaremos para darle opciones. También puede responder a este mensaje.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, PRODUCTOS, FOLIO],
    cuando: "Cuando la sucursal rechaza agregar productos a un pedido.",
    destinatario: "Cliente que pidió el agregado",
    productor: AGREGADOS,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "agregado_en_revision",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "agregado.seguimiento",
    encabezado: "Seguimos revisando su solicitud",
    cuerpo: "Hola {{1}}, seguimos confirmando con la sucursal si se puede agregar lo que solicitó: {{2}}.\n\nSu pedido original con folio {{3}} sigue en marcha. Le avisaremos en cuanto tengamos respuesta.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, PRODUCTOS, FOLIO],
    cuando: "A los 10 minutos sin respuesta de la sucursal. Una sola vez.",
    destinatario: "Cliente que pidió el agregado",
    productor: AGREGADOS,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "agregado_vencido",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "agregado.vencido",
    encabezado: "No alcanzamos a confirmar el cambio",
    cuerpo: "Hola {{1}}, no alcanzamos a confirmar con la sucursal lo que solicitó agregar: {{2}}. Su pedido original con folio {{3}} sigue en marcha sin cambios.\n\nSi aún lo desea, responda a este mensaje y lo registramos en un pedido aparte.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, PRODUCTOS, FOLIO],
    cuando: "A los 20 minutos sin respuesta de la sucursal, al cerrarse la solicitud.",
    destinatario: "Cliente que pidió el agregado",
    productor: AGREGADOS,
    siFalta: SOLO_VENTANA,
  },
  {
    nombre: "agregado_no_aplicable",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "agregado.no_aplicable",
    encabezado: "Su pedido ya no admite cambios",
    cuerpo: "Hola {{1}}, no pudimos agregar lo que solicitó: {{2}}. El pedido con folio {{3}} {{4}}, por lo que ya no admite cambios.\n\nSi aún lo desea, responda a este mensaje y lo registramos en un pedido nuevo.",
    pie: PIE_PEDIDO,
    botones: [],
    variables: [NOMBRE, PRODUCTOS, FOLIO, { nombre: "motivo", ejemplo: "ya salió de la sucursal" }],
    cuando: "Cuando el pedido ya salió, se entregó o se canceló antes de resolver el agregado.",
    destinatario: "Cliente que pidió el agregado",
    productor: AGREGADOS,
    siFalta: SOLO_VENTANA,
  },
  // ---- Acceso ----
  {
    nombre: "codigo_acceso",
    idioma: "es_MX",
    categoria: "AUTHENTICATION",
    evento: "auth.codigo_acceso",
    recomendacionSeguridad: true,
    vigenciaMinutos: 5,
    textoBoton: "Copiar código",
    variables: [{ nombre: "codigo", ejemplo: "123456" }],
    cuando: "Cuando un repartidor pide entrar con su celular.",
    destinatario: "Repartidor con cuenta en la plataforma",
    productor: "apps/api/src/routes/auth-login-telefono.ts",
    siFalta: "No se envía nada; la pantalla dice que el acceso con celular todavía no está disponible.",
  },
  // ---- Marketing ----
  {
    nombre: "reactivacion_promo",
    idioma: "es_MX",
    categoria: "MARKETING",
    evento: "marketing.reactivacion",
    encabezado: "Una promoción para usted",
    cuerpo: "Hola, tenemos una promoción para su próximo pedido: {{1}}.\n\nPara usarla, mencione el código {{2}} al ordenar por este medio. Sujeta a vigencia y disponibilidad.",
    pie: PIE_BAJA,
    botones: ["Hacer un pedido", BOTON_BAJA],
    variables: [
      { nombre: "promocion", ejemplo: "Postre de cortesía en pedidos a domicilio" },
      { nombre: "codigo", ejemplo: "DEMO10" },
    ],
    cuando: "Cuando el dueño aprueba una campaña de reactivación (de 10:00 a 20:00).",
    destinatario: "Clientes inactivos que aceptaron recibir promociones",
    productor: "packages/domain-restaurantes/migrations/052_marketing_consentimiento_y_campanas.sql",
    siFalta: "La campaña no se puede aprobar («requiere una plantilla aprobada»); no se envía nada.",
  },
  // ---- Conversacion con una persona del equipo ----
  {
    nombre: "retomar_conversacion",
    idioma: "es_MX",
    categoria: "UTILITY",
    evento: "conversacion.retomar",
    encabezado: "Seguimos pendientes de usted",
    cuerpo: "Hola, le escribimos de {{1}} para dar seguimiento a la conversación que quedó pendiente por este medio.\n\nSi todavía necesita ayuda, responda a este mensaje y una persona del equipo le atenderá.",
    pie: "Seguimiento de su conversación",
    botones: [BOTON_CONTINUAR],
    variables: [SUCURSAL],
    cuando: "Cuando una persona del equipo decide retomar una conversación pasadas 24 h. Una vez por cada pausa.",
    destinatario: "Cliente con una conversación tomada por el equipo",
    productor: "apps/api/src/routes/verticals/restaurantes/conversaciones-retomar.ts",
    siFalta: "No se puede enviar: el panel lo dice y propone llamar al cliente.",
  },
];

/** Componente tal como lo espera `POST /{WABA_ID}/message_templates`. */
export type ComponenteMeta = Readonly<Record<string, unknown>>;

export interface CuerpoCreacionMeta {
  readonly name: string;
  readonly language: string;
  readonly category: CategoriaPlantilla;
  readonly parameter_format?: "positional";
  readonly message_send_ttl_seconds?: number;
  readonly components: readonly ComponenteMeta[];
}

/** Cuerpo exacto de la peticion de alta de una plantilla (sin token ni WABA). */
export function cuerpoCreacionMeta(p: PlantillaMeta): CuerpoCreacionMeta {
  if (p.categoria === "AUTHENTICATION") {
    return {
      name: p.nombre,
      language: p.idioma,
      category: p.categoria,
      // Un codigo que ya vencio no debe entregarse tarde.
      message_send_ttl_seconds: p.vigenciaMinutos * 60,
      components: [
        { type: "BODY", add_security_recommendation: p.recomendacionSeguridad },
        { type: "FOOTER", code_expiration_minutes: p.vigenciaMinutos },
        { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: p.textoBoton }] },
      ],
    };
  }
  return {
    name: p.nombre,
    language: p.idioma,
    category: p.categoria,
    parameter_format: "positional",
    components: [
      { type: "HEADER", format: "TEXT", text: p.encabezado },
      { type: "BODY", text: p.cuerpo, example: { body_text: [p.variables.map((v) => v.ejemplo)] } },
      { type: "FOOTER", text: p.pie },
      ...(p.botones.length > 0 ? [{ type: "BUTTONS", buttons: p.botones.map((text) => ({ type: "QUICK_REPLY", text })) }] : []),
    ],
  };
}

/** Texto como lo veria el destinatario, con los valores de ejemplo. En autenticacion el texto lo redacta Meta: se muestra una aproximacion. */
export function vistaPrevia(p: PlantillaMeta): string {
  if (p.categoria === "AUTHENTICATION") {
    return [
      `${p.variables[0]?.ejemplo ?? ""} es tu código de verificación.${p.recomendacionSeguridad ? " Por tu seguridad, no lo compartas." : ""}`,
      `Este código caduca en ${p.vigenciaMinutos} minutos.`,
      `[ ${p.textoBoton} ]`,
    ].join("\n\n");
  }
  const cuerpo = p.cuerpo.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => p.variables[Number(n) - 1]?.ejemplo ?? "");
  return [p.encabezado, cuerpo, p.pie, ...(p.botones.length > 0 ? [p.botones.map((b) => `[ ${b} ]`).join("  ")] : [])].join("\n\n");
}
