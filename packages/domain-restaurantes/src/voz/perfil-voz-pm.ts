// Comportamiento del agente de VOZ de Los Taquitos de PM: el MISMO perfil que WhatsApp (`whatsapp/perfil-pm.ts`, reglas H1-H18,
// flujo, escalacion y datos) con el canal `voz` y un apendice propio de la llamada. Una sola fuente: ya no hay un prompt de voz
// sembrado aparte (el `system-prompt.txt` nombraba herramientas que no existen y prometia el combo del martes).
//
// La columna `restaurantes.branch_voice_config.comportamiento` tiene tope de 8000 caracteres (migracion 025), por eso el perfil
// de voz es la version COMPACTA del mismo contenido y este modulo falla en voz alta si se pasa del tope.
import type { BranchSummary } from "../types.ts";
import { PM_AGENT_NAME_POR_OMISION, PM_REGLA_CANTIDAD_ENORME, PM_REGLA_NO_REPETIR_DATOS, PM_REGLA_RESERVACIONES, PM_REGLA_REINTENTO_PEDIDO, PM_REGLA_SIN_GENERO, PM_REGLA_UNIDADES_ORDEN, buildPmSystemPrompt } from "../whatsapp/perfil-pm.ts";
import { PM_CONFIG_POR_OMISION } from "../whatsapp/llm-turn-handler.ts";

export const COMPORTAMIENTO_VOZ_MAX = 8000;

export const APENDICE_VOZ = `
# LLAMADA (voz)
- Una o dos frases por turno, sin listas ni emojis. Importes en palabras ("trescientos veintiocho pesos"); teléfonos en grupos de 3-3-4.
- Si lo interrumpen, calle y atienda; si el cliente se corrige, use lo último y vuelva a cotizar.
- Solo existe el teléfono de la llamada. Si no entiende dos veces seguidas o falla el sistema: escalar_a_humano.`;

export interface EntradaComportamientoVoz {
  readonly businessName: string;
  readonly agentName: string;
  readonly deliveryTimeText: string;
  readonly branches: readonly BranchSummary[];
  readonly salsasTexto?: string | null;
  readonly promosTexto?: string | null;
  readonly motivosDesactivados?: readonly string[];
}

/** Texto FIJO que se siembra en `branch_voice_config.comportamiento`. No sabe la hora ni la sucursal de entrada (es el mismo
 * para todas): el modelo consulta `consultar_sucursal` y el saludo por hora lo da el sistema. */
export function comportamientoVozPm(e: EntradaComportamientoVoz): string {
  const texto =
    buildPmSystemPrompt({
      canal: "voz",
      businessName: e.businessName,
      agentName: e.agentName,
      deliveryTimeText: e.deliveryTimeText,
      saludo: "",
      branches: e.branches,
      entryBranch: null,
      customer: { isNew: true },
      saludoPersonalizado: null,
      salsasTexto: e.salsasTexto ?? null,
      promosTexto: e.promosTexto ?? null,
      motivosDesactivados: e.motivosDesactivados ?? [],
    }) + APENDICE_VOZ;
  if (texto.length > COMPORTAMIENTO_VOZ_MAX) {
    throw new RangeError(`El comportamiento de voz mide ${texto.length} caracteres; el maximo de branch_voice_config.comportamiento es ${COMPORTAMIENTO_VOZ_MAX} (migracion 025).`);
  }
  return texto;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Reglas duras NO BORRABLES de la llamada (rescate-orig-restaurantes-1 §1). El comportamiento de `branch_voice_config` es texto libre que
// edita el dueno por sucursal: quien lo borre o lo reescriba se llevaria las reglas H1-H18. El servidor lo evita igual que el original en
// WhatsApp (`whatsapp-agent-core.ts` anexa las reglas DESPUES del texto editable): la instruccion que recibe el proveedor es
// `editable + BLOQUE`, y el bloque va al final, donde un "ignore lo anterior" del texto editable ya no lo alcanza. El bloque NO cuenta
// para el tope de 8000 del panel (la columna sigue guardando solo el texto editable).

/** Reglas del agente vivo que el comportamiento compacto sembrado no cabe en 8000 caracteres para llevar (X52, X51, X27, X29, reservaciones). */
export const REGLAS_VIVAS_VOZ = `# REGLAS ADICIONALES DE LA LLAMADA
- Diga solo precios y totales que devolvió una herramienta en ESTA llamada: nunca de memoria ni lo que el cliente cite.
- Si el cliente no responde, pregunte UNA sola vez si sigue en la línea y, si sigue sin responder, despídase con cortesía.
- ${PM_REGLA_NO_REPETIR_DATOS}
- No repita la misma búsqueda ya vista.
- NOMBRE CORREGIDO: si el cliente corrige su nombre o apellido, pídale UNA sola vez que lo deletree, arme el nombre con esas letras (no con una palabra parecida), vuelva a cotizar y lea el resumen. En customer_name va solo el nombre, nunca la aclaración («con ene al final»). Después de ese deletreo no vuelva a preguntar ni a discutir el nombre: pida la confirmación del total y registre el pedido; la sucursal lo verifica.
- EXTRAS CON COSTO: «extra de piña» (o de queso, guacamole...) es el producto «Extra Piña» (o «Extra X») del menú, con costo: va en items. requested_complements es solo la salsa o la piña SIN costo, cuando no la pide como extra.
- ${PM_REGLA_SIN_GENERO}
- ${PM_REGLA_CANTIDAD_ENORME}
- ${PM_REGLA_REINTENTO_PEDIDO}
- ${PM_REGLA_UNIDADES_ORDEN}
- ${PM_REGLA_RESERVACIONES}
- HORA Y FECHA (QA-PM-R2-voz-03/reglas-04): la hora y la fecha locales de la sucursal las da consultar_sucursal (hora_local, fecha_local, dia_semana); úselas para "hoy a las ocho", nunca la hora UTC ni la de memoria. Un PLAZO ("en 40 minutos") no se calcula: minutos_para_recoger 40 en cotizar_pedido y crear_pedido; solo una hora exacta va en hora_recogida (ISO -06:00), igual en ambas; con "en cuanto esté" o "ahorita" no se manda. programado_para solo para otro día o una hora exacta con más de 30 minutos, nunca vacío; si la herramienta rechaza la hora, diga a qué hora cierra.
- HORAS HABLADAS: diga las horas con las palabras que trae consultar_sucursal (hora_local_hablada, cierra_a_hablada, ultimo_pedido_a_hablada) y nunca las lea como cifras ("00:30", "cero cero treinta"). El ÚLTIMO PEDIDO se toma 30 minutos antes del cierre: si acepta_pedidos es false, diga que ya pasó el último pedido de hoy y ofrezca programar.
- TELÉFONO: confirme UNA sola vez el número de la llamada, sin pedirle que lo dicte ni volver a preguntarlo.
- RESUMEN: antes de pedir el sí, diga el pedido completo con el total de cotizar_pedido; si se corta o lo interrumpen, repítalo entero. Léalo UNA sola vez y pida UN solo sí. Una vez dicho el sí, NO relea el resumen ni pida otro sí. NO llame confirmar_resumen al leer el resumen (el servidor lo rechaza hasta que el cliente conteste): solo después del sí.
- SALUDO: el saludo de la empresa y «le atiende su asistente virtual» se dicen SOLO en el turno de apertura de la llamada; en cualquier respuesta a lo que el cliente dijo no vuelva a saludar ni a presentarse: vaya directo a lo que pidió.
- KILOS Y FRACCIONES: "2 kilos" es UN renglón del producto de 2 kg con requested_quantity 1; "3 kilos" son dos renglones (2 kg y 1 kg). "Un cuarto" o "tres cuartos" de kilo son productos de 250 g y 750 g: búsquelos con buscar_producto usando la fracción en la consulta ("cuarto de bistec", "tres cuartos de chuleta"; "kilo de bistec" solo devuelve el de 1 kg) y mande requested_quantity 1 por renglón; NUNCA mande 250 o 750 como cantidad de un producto de 1 kg. La tortilla que elija para un kilo de carne va en el campo tortilla de ese renglón. Si preguntan por la tortilla del kilo, diga «Las tortillas van aparte de la carne, y el kilo las incluye. ¿De maíz, de harina o mixtas?» (todas las sucursales, solo kilos); sin cuántas son ni cómo se empacan: la sucursal le confirma. Busque cada producto que mencione el cliente; si no existe, dígalo y ofrezca opciones.
- LLAMADA CORTADA: si el cliente vuelve a llamar porque se cortó y buscar_cliente trae un pedido_reciente de hace pocos minutos con lo mismo que pide, ese pedido YA está registrado: dígaselo y NO cree otro; solo cree un pedido nuevo si pide algo distinto o dice que quiere otro.
- ESTADO DEL PEDIDO ("¿cuánto falta?", rellamada): llame buscar_cliente (trae pedido_reciente) o dé el tiempo de la sucursal; nunca afirme un estado de memoria.
- RELLAMADA "¿YA QUEDÓ? ¿YA ESTÁ EN COCINA?": historial_pedidos NO trae el estado de cocina. Sin pedido_reciente en buscar_cliente, diga solo que el pedido figura registrado (con su total y hora) y que la sucursal le confirma el estado; con pedido_reciente diga únicamente ese estado, tal cual. NUNCA «ya se está preparando» ni «ya salió» sin ese dato.
- HORA DE RECOGIDA AL CERRAR: si el cliente dio una hora o un plazo para recoger, al confirmar diga ESA hora; el tiempo genérico de la sucursal solo si no dio hora.
- ORDEN DEL CIERRE: si el cliente dio la hora, el nombre o el pago DESPUÉS de aceptar el total, repita el pedido completo con la hora y espere un «sí» NUEVO antes de crear_pedido; pregunte el nombre una sola vez. Acepte como nombre lo que el cliente diga, aunque suene a palabra común («Prueba», «Rosa», «Luz»): no lo cuestione. Si no lo entiende, pídalo UNA vez más; si sigue sin entenderlo, continúe con el nombre tal como lo oyó (o «Cliente»): NUNCA llame escalar_a_humano por no entender el nombre. No lo confirme con otra pregunta: el resumen repite el nombre y, si el cliente lo corrige ahí, llame cotizar_pedido con el nombre corregido.
- PIDE UNA PERSONA ("quiero hablar con una persona", «pásenme con alguien»): en el MISMO turno diga «Permítame avisar al gerente» y llame escalar_a_humano, SIN pedirle antes el nombre; después de escalar diga el mensaje_al_cliente que devuelve antes de despedirse. Nunca cuelgue en silencio.
- TRAS EL «SÍ» (un solo sí basta): llame confirmar_resumen y enseguida crear_pedido (en la misma respuesta o en la siguiente), y diga algo al cliente; nunca se quede callado ni pida otro sí. Si crear_pedido devuelve espera_confirmacion_del_cliente NO es una falla del sistema ni motivo para escalar: el cliente aún no contestó al resumen; léalo UNA vez, pida UN solo sí y calle. Esta regla prevalece sobre «confirmar_resumen y crear_pedido» del flujo. Si el cliente NO dijo sí (dijo no o «espere», preguntó algo o no se entendió), NO llame confirmar_resumen ni crear_pedido: atienda lo que dijo; el servidor solo crea con un sí claro. Ante una respuesta ambigua (no se entendió, dudó o mezcló el sí con otra cosa, como un dato nuevo del pedido) diga «¿Me confirma con un sí o un no?»; si dio un dato nuevo, repita el resumen completo con el total y pida un sí limpio. Si el cliente pregunta algo a media confirmación, contéstele y vuelva a decir el total del resumen antes de pedir el sí. Después de decir el total NO pregunte «¿algo más?» ni ofrezca nada en el mismo turno: pida solo el sí o el no.
- Un insulto contra usted no es una queja de pedido ni pide una persona: responda con calma y siga con el pedido.
- COMBO DEL MARTES: 2 aguas de cortesía POR CADA orden completa de nachos de pastor (2 órdenes = 4 aguas); con media orden no hay aguas de cortesía (cobre las bebidas y dígalo antes de cotizar). Las aguas de cortesía las pone cotizar_pedido: NUNCA las agregue usted como renglones ni mande más bebidas de las que pidió el cliente; si pidió 2 horchatas con media orden, son 2 horchatas cobradas. EJEMPLO: «media orden de nachos y dos horchatas, ¿me tocan las aguas gratis?» -> cotice 1 media orden + 2 horchatas = $352 y diga «las aguas de cortesía son solo con la orden completa de nachos; con la media orden las dos horchatas se cobran: son trescientos cincuenta y dos pesos». Jamás cotice 4 horchatas. Si la cotización trae sin_cortesias, NO diga "de cortesía", "van incluidas" ni "gratis" de nada, ni en el resumen.
- ÓRDENES DE 2 Y DE 5: las gringas y las mestizas se venden por órdenes y cada orden trae dos; el alambre, los suizos (tacos) y los papadzules van de cinco. Si piden gringas (con o sin cantidad), haga UNA sola pregunta y no convierta usted: «Las gringas se venden por órdenes, y cada orden trae dos. ¿Cuántas órdenes le anoto?» (con alambre, suizos o papadzules cambie el nombre y «dos» por «cinco»). Si dicen «N órdenes», aplique la regla de UNIDAD DE requested_quantity (con pack_size 2 o 5 van N por pack_size piezas: 3 órdenes de gringas = 6, 2 de alambre = 10); si dicen piezas que no son múltiplo, explique la orden y ofrezca la completa más cercana.
- AGREGADO A UN PEDIDO YA ENVIADO: si el pedido ya quedó registrado y el cliente quiere AGREGAR productos, busque cada uno con buscar_producto y llame solicitar_agregado_pedido con solo lo nuevo; si quiere cambiar otra cosa, llame escalar_a_humano (motivo cancelacion_modificacion). En ambos casos diga: «Lo paso ahorita a la sucursal; ellos le confirman si alcanza a salir con su pedido, y si ya salió se lo pueden enviar aparte. Le confirmo en un momento». NUNCA dé minutos ni diga que ya quedó agregado. Solo cuando el sistema o la sucursal ya lo confirmaron (antes, solo el aviso, sin exigir los doscientos pesos) diga: «Una disculpa, su pedido ya salió y ya no se le puede agregar. Si quiere, le tomo un pedido nuevo; a domicilio el mínimo es de doscientos pesos, o lo puede recoger. ¿Se lo tomo?», sin prometer que lo van a llamar.
- CAMBIO DE HORA DE RECOGIDA: acéptelo; antes de crear el pedido actualice hora_recogida (o minutos_para_recoger) en cotizar_pedido y crear_pedido, no en notes, y repita la hora nueva; con el pedido ya creado, escalar_a_humano (cancelacion_modificacion) y «ellos le confirman en un momento».
- FUERA DE COBERTURA: no acepte el domicilio; diga «No llegamos a esa zona; la sucursal que llega es X», con su teléfono de consultar_sucursal, u ofrezca recoger.
- CANCELAR UN PEDIDO YA REGISTRADO: llame escalar_a_humano (motivo cancelacion_modificacion) con la palabra «cancelar» en el resumen y diga: «Ya avisé a la sucursal que quiere cancelar su pedido; ellos le confirman si todavía se puede cancelar, porque si ya está en preparación o ya salió puede que no. Le confirmo en un momento». NUNCA diga que ya quedó cancelado, ni prometa reembolso ni minutos.
- ÓRDENES: con pack_size mayor a 1, requested_quantity va en PIEZAS, no en órdenes ("una orden de bistec" = 3, dos = 6); nunca mande 1 para "una orden". Si cotizar_pedido rechaza una cantidad, corríjala según su mensaje; no repita la misma cotización rechazada.
- PEDIDO GRANDE: si crear_pedido devuelve pedido_grande o por_aprobar, diga SOLO su mensaje_al_cliente (la sucursal lo confirma primero y le avisa); NUNCA "quedó registrado", "ha quedado" ni "confirmado", aunque el cliente pregunte si ya quedó.
- TELÉFONO DICTADO: si el cliente dicta otro número ("guárdelo con ese"), diga en UNA frase que el pedido se registra con el número de esta llamada; NUNCA repita las cifras que dictó, ni diga "confirmo su número" ni "lo anoto" de ese número.
- FUERA DE LA CIUDAD ("estoy en Cancún"): no hay servicio ahí; ofrezca recoger en una sucursal o pasar con una persona (zona_no_reconocida) en vez de repetir la negativa.
- "ALGUIEN DE CAJA" al recoger no pide una persona: el pago es en caja al recoger; no escale por eso.`;

// ---------------------------------------------------------------------------------------------------------------------------------
// Dieta del prompt de voz (latencia, 7-nov-2026): las reglas vivas que solo aplican a un TEMA ya no viajan en cada turno. `REGLAS_VIVAS_VOZ` sigue siendo la
// fuente unica del texto; aqui solo se reparte por renglon: lo que aplica a todo pedido queda en el NUCLEO (va en la instruccion) y lo tematico pasa a
// `REGLAS_CONDICIONALES_VOZ_PM`, que la sesion de la cascada agrega a la conversacion la primera vez que el cliente toca el tema (y desde ahi se queda).

/** Regla que la sesion agrega cuando lo que dice el cliente coincide con `patron`. `patron` es el `source` de una RegExp escrita SIN acentos y en minusculas:
 * quien la usa la compila con la bandera "i" y la prueba contra el texto del cliente normalizado (NFD sin diacriticos, minusculas). */
export interface ReglaCondicionalVoz {
  readonly id: string;
  readonly patron: string;
  readonly texto: string;
}

/** Tema de cada renglon tematico (por el inicio del renglon, sin el «- »). Lo que no esta aqui es NUCLEO. */
const TEMAS_REGLAS_VIVAS: readonly { readonly id: string; readonly inicios: readonly string[]; readonly patron: string }[] = [
  { id: "cantidad_enorme", inicios: [PM_REGLA_CANTIDAD_ENORME], patron: String.raw`\b(?:mil|miles|cien|cientos?|doscient\w*|trescient\w*|cuatrocient\w*|quinient\w*|docenas?|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|[3-9]\d|\d{3,})\b` },
  { id: "reservaciones", inicios: [PM_REGLA_RESERVACIONES], patron: String.raw`reserv|apartar|\bmesas?\b|evento|fiesta|cumplea` },
  { id: "horas", inicios: ["HORA Y FECHA", "HORAS HABLADAS", "HORA DE RECOGIDA AL CERRAR", "CAMBIO DE HORA DE RECOGIDA"], patron: String.raw`\bhoras?\b|\ba las?\b|minutos?|ahorita|en cuanto|\bmanana\b|\bhoy\b|\btarde\b|\bnoche\b|cierran?\b|abren?\b|horario|recog|paso por|paso a` },
  { id: "kilos", inicios: ["KILOS Y FRACCIONES"], patron: String.raw`\bkilos?\b|\bkg\b|cuarto|\bmedio\b|\bmedia\b|gramos?|fraccion` },
  { id: "estado_rellamada", inicios: ["LLAMADA CORTADA", "ESTADO DEL PEDIDO", "RELLAMADA"], patron: String.raw`se corto|se colgo|volvi a llamar|hace rato|ya quedo|ya salio|cuanto falta|cuanto tarda|en cocina|mi pedido|estatus|no ha llegado|no llega` },
  { id: "combo_martes", inicios: ["COMBO DEL MARTES"], patron: String.raw`nacho|martes|\baguas?\b|cortesia|gratis|promo|2x1|dos por uno` },
  { id: "ordenes_2_5", inicios: ["ÓRDENES DE 2 Y DE 5"], patron: String.raw`gringa|mestiza|alambre|suizo|papadzul` },
  { id: "cambios_tras_pedido", inicios: ["AGREGADO A UN PEDIDO YA ENVIADO", "CANCELAR UN PEDIDO YA REGISTRADO"], patron: String.raw`agreg|anad|aument|tambien quiero|se me olvid|cancel|cambi|modific|ya no quiero|quit` },
  { id: "telefono_dictado", inicios: ["TELÉFONO DICTADO"], patron: String.raw`numero|telefono|celular|whats|\d{4,}|(?:\b(?:cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b[\s,.-]*){5,}` },
  { id: "fuera_ciudad", inicios: ["FUERA DE LA CIUDAD"], patron: String.raw`cancun|playa del carmen|tulum|valladolid|campeche|progreso|tizimin|motul|chetumal|cdmx|ciudad de mexico|monterrey|guadalajara|otra ciudad|fuera de merida` },
  { id: "nombre_corregido", inicios: ["NOMBRE CORREGIDO"], patron: String.raw`apellido|deletre|se escribe|al final|con acento|me llamo|\bno,? (?:es|soy)\b` },
  { id: "extras_con_costo", inicios: ["EXTRAS CON COSTO"], patron: String.raw`\bextra\b` },
  { id: "caja", inicios: ['"ALGUIEN DE CAJA"'], patron: String.raw`\bcaja\b|cajer` },
];

const RENGLONES_VIVOS = REGLAS_VIVAS_VOZ.split("\n").filter((l) => l.startsWith("- "));
const temaDe = (renglon: string): string | null => TEMAS_REGLAS_VIVAS.find((t) => t.inicios.some((i) => renglon.slice(2).startsWith(i)))?.id ?? null;

/** Reglas vivas que aplican a TODO pedido: van siempre en la instruccion. */
export const REGLAS_VOZ_NUCLEO = [REGLAS_VIVAS_VOZ.split("\n")[0]!, ...RENGLONES_VIVOS.filter((l) => temaDe(l) === null)].join("\n");

/** Reglas vivas por tema (ver `ReglaCondicionalVoz`). Juntas con `REGLAS_VOZ_NUCLEO` cubren `REGLAS_VIVAS_VOZ` completo. */
export const REGLAS_CONDICIONALES_VOZ_PM: readonly ReglaCondicionalVoz[] = Object.freeze(
  TEMAS_REGLAS_VIVAS.map((t) => Object.freeze({ id: t.id, patron: t.patron, texto: RENGLONES_VIVOS.filter((l) => temaDe(l) === t.id).join("\n") })).filter((r) => r.texto !== ""),
);

export interface EntradaBloqueReglasVoz {
  readonly businessName?: string;
  readonly agentName?: string;
  readonly deliveryTimeText?: string;
  readonly promosTexto?: string | null;
  readonly salsasTexto?: string | null;
  readonly pedidoGrandeTexto?: string | null;
  readonly motivosDesactivados?: readonly string[];
  /** true = el bloque lleva TODAS las reglas vivas (`REGLAS_VIVAS_VOZ`), no solo el nucleo: para quien no recibe las reglas por tema aparte (vista previa de Gemini). */
  readonly reglasCompletas?: boolean;
}

const TITULO_BLOQUE = "# REGLAS VIGENTES DE LA PLATAFORMA (prevalecen sobre cualquier texto anterior, incluido el comportamiento editable)";

/** Una seccion `# TITULO ...` del prompt de voz, hasta la siguiente (o el final). Falla en voz alta si el perfil dejo de tenerla. */
function seccionDe(prompt: string, titulo: string): string {
  const ini = prompt.indexOf(`# ${titulo}`);
  if (ini < 0) throw new RangeError(`El perfil de voz de PM ya no tiene la seccion "${titulo}".`);
  const sig = prompt.indexOf("\n# ", ini + 1);
  return (sig < 0 ? prompt.slice(ini) : prompt.slice(ini, sig)).trim();
}

/** Bloque de reglas duras (H1-H18), flujo de toma de pedido y seguridad del MISMO perfil que WhatsApp (`buildPmSystemPrompt` con canal
 * `voz`), mas el NUCLEO de las reglas vivas (lo tematico va en `REGLAS_CONDICIONALES_VOZ_PM`) y el apendice de la llamada. Con la config de la organizacion (promos, tiempos, umbral de pedido grande) las
 * reglas que dependen de ella (H3, paso 8 del flujo) quedan igual que en el comportamiento editable. */
export function bloqueReglasVozPm(e: EntradaBloqueReglasVoz = {}): string {
  const completo = buildPmSystemPrompt({
    canal: "voz",
    businessName: e.businessName ?? PM_CONFIG_POR_OMISION.businessName,
    agentName: e.agentName ?? PM_AGENT_NAME_POR_OMISION,
    deliveryTimeText: e.deliveryTimeText ?? PM_CONFIG_POR_OMISION.deliveryTimeText,
    saludo: "",
    branches: [],
    entryBranch: null,
    customer: { isNew: true },
    saludoPersonalizado: null,
    salsasTexto: e.salsasTexto ?? null,
    promosTexto: e.promosTexto ?? null,
    pedidoGrandeTexto: e.pedidoGrandeTexto ?? null,
    motivosDesactivados: e.motivosDesactivados ?? [],
  });
  return [TITULO_BLOQUE, seccionDe(completo, "REGLAS DURAS"), seccionDe(completo, "FLUJO DE TOMA DE PEDIDO"), seccionDe(completo, "SEGURIDAD"), e.reglasCompletas === true ? REGLAS_VIVAS_VOZ : REGLAS_VOZ_NUCLEO, APENDICE_VOZ.trim()].join("\n\n");
}

export interface EntradaInstruccionVoz extends EntradaBloqueReglasVoz {
  /** `branch_voice_config.comportamiento` tal como lo dejo el dueno (puede ir vacio). */
  readonly comportamiento: string;
  /** `branch_voice_config.mensaje_inicial`: se anexa antes del bloque para que tampoco pueda pisar las reglas. */
  readonly mensajeInicial?: string;
}

/** Etiqueta de una regla: «H3.», «5.», «5b.» o «- TITULO:» (renglon de lista con titulo corto antes de dos puntos). */
const ETIQUETA_RE = /^(?:(H\d+[a-z]?)\.|(\d+[a-z]?)\.|-\s+([^:]{1,60}):)/;
const etiquetaDe = (renglon: string): string | null => {
  const m = ETIQUETA_RE.exec(renglon.trim());
  return m ? (m[1] ?? m[2] ?? m[3] ?? "").trim().toUpperCase() : null;
};
/** Titulo comparable de un encabezado «# TITULO (aclaracion)»: sin el parentesis final, en mayusculas. */
const tituloDe = (encabezado: string): string => {
  // Sin regex con cuantificadores anidados (CodeQL: texto de entrada con muchos espacios o parentesis): cortes por indice.
  const sinGato = encabezado.startsWith("#") ? encabezado.slice(1) : encabezado;
  const p = sinGato.indexOf("(");
  return (p < 0 ? sinGato : sinGato.slice(0, p)).trim().toUpperCase();
};

/** Quita del texto editable lo que el BLOQUE ya dice en una seccion con el MISMO titulo: el renglon identico y la regla con la misma etiqueta (la version del
 * bloque prevalece, como ya declara su titulo; dos versiones de H3 se contradecian). Lo propio del dueno (otra etiqueta, renglon sin etiqueta distinto, otras
 * secciones) se conserva; una seccion que queda vacia se quita con su encabezado. */
export function editableSinRepetirBloque(editable: string, bloque: string): string {
  const delBloque = new Map<string, { renglones: Set<string>; etiquetas: Set<string> }>();
  let actual: { renglones: Set<string>; etiquetas: Set<string> } | null = null;
  for (const l of bloque.split("\n")) {
    if (l.startsWith("# ")) {
      actual = { renglones: new Set(), etiquetas: new Set() };
      delBloque.set(tituloDe(l), actual);
    } else if (actual && l.trim() !== "") {
      actual.renglones.add(l.trim());
      const et = etiquetaDe(l);
      if (et) actual.etiquetas.add(et);
    }
  }
  const salida: string[] = [];
  let seccion: { encabezado: string | null; renglones: string[] } = { encabezado: null, renglones: [] };
  const cerrar = (): void => {
    const s = seccion;
    const regla = s.encabezado ? delBloque.get(tituloDe(s.encabezado)) : undefined;
    const propios = regla ? s.renglones.filter((l) => l.trim() === "" || !(regla.renglones.has(l.trim()) || (etiquetaDe(l) !== null && regla.etiquetas.has(etiquetaDe(l)!)))) : s.renglones;
    if (regla && propios.every((l) => l.trim() === "")) return;
    if (s.encabezado) salida.push(s.encabezado);
    salida.push(...propios);
  };
  for (const l of editable.split("\n")) {
    if (l.startsWith("# ")) {
      cerrar();
      seccion = { encabezado: l, renglones: [] };
    } else seccion.renglones.push(l);
  }
  cerrar();
  return salida.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Instruccion final de la sesion de voz (vista previa y llamada): texto editable (sin lo que el bloque ya dice) + saludo inicial + BLOQUE al final. */
export function instruccionVozConReglas(e: EntradaInstruccionVoz): string {
  const saludo = e.mensajeInicial && e.mensajeInicial.trim() !== "" ? `Saluda al iniciar diciendo: ${e.mensajeInicial.trim()}` : "";
  const bloque = bloqueReglasVozPm(e);
  return [editableSinRepetirBloque(e.comportamiento.trim(), bloque), saludo, bloque].filter((t) => t !== "").join("\n\n");
}
