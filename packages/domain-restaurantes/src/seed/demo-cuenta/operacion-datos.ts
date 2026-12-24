// Textos FICTICIOS de la operacion de la cuenta demo «El Tizón Norteño» (nombres comunes combinados al azar, calles genericas, hilos inventados).
// Nada sale de un cliente, chat ni negocio real. Telefonos: los arma el SQL solo con el bloque ficticio `555 01xx` (ver operacion-sql.ts).

export const NOMBRES = [
  "Adriana", "Alonso", "Arturo", "Beatriz", "Bruno", "Camila", "Carlos", "Cecilia", "Daniela", "Diego", "Elena", "Emilio", "Ernesto", "Fabiola", "Gabriel", "Gloria", "Héctor", "Ignacio", "Irene", "Joaquín",
  "Karla", "Leonardo", "Lorena", "Marcela", "Mariana", "Mauricio", "Natalia", "Octavio", "Patricia", "Raúl", "Rebeca", "Ricardo", "Rosario", "Samuel", "Silvia", "Tomás", "Valeria",
] as const;

export const APELLIDOS = [
  "Aguirre", "Arreola", "Barrientos", "Bustos", "Cantú", "Carrasco", "Cisneros", "Cordero", "Duarte", "Elizondo", "Escobedo", "Fonseca", "Galindo", "Garza", "Hinojosa", "Ibarra", "Jasso", "Leal", "Lozano",
  "Macías", "Mireles", "Montes", "Navarrete", "Ochoa", "Padilla", "Quiroga", "Rangel", "Rentería", "Saldívar", "Treviño", "Urbina", "Valdés", "Villarreal", "Zamora", "Zertuche",
] as const;

export const CALLES = ["Encino", "Mezquite", "Huizache", "Nogal", "Fresno", "Jacaranda", "Ébano", "Sabino", "Laurel", "Olivo", "Framboyán", "Anacahuita", "Cedro", "Palo Verde", "Tabachín"] as const;

/** Personal ficticio: [clave, nombre, rol, slug de sucursal]. Sin contrasena, sin telefono de acceso y con correo `.example`: nadie puede entrar con estas cuentas. */
export const PERSONAL = [
  ["coord", "Renata Olvera (demo)", "staff", ""],
  ["enc-mty1", "Hugo Santibáñez (demo)", "staff", "mty-obispado"],
  ["enc-mty2", "Liliana Peralta (demo)", "staff", "mty-cumbres"],
  ["enc-gdl", "Óscar Villaseñor (demo)", "staff", "gdl-providencia"],
  ["enc-cdmx", "Teresa Alcántara (demo)", "staff", "cdmx-narvarte"],
  ["enc-pue", "Iván Tlapale (demo)", "staff", "pue-la-paz"],
  ["enc-tij", "Brenda Castellanos (demo)", "staff", "tij-zona-rio"],
  ["rep-mty1a", "Efraín Coronado (demo)", "repartidor", "mty-obispado"],
  ["rep-mty1b", "Joel Sepúlveda (demo)", "repartidor", "mty-obispado"],
  ["rep-mty2", "Martín Escamilla (demo)", "repartidor", "mty-cumbres"],
  ["rep-gdl", "Abel Orozco (demo)", "repartidor", "gdl-providencia"],
  ["rep-cdmx", "Nicolás Bautista (demo)", "repartidor", "cdmx-narvarte"],
  ["rep-pue", "Saúl Xicotencatl (demo)", "repartidor", "pue-la-paz"],
  ["rep-tij", "Rubén Arce (demo)", "repartidor", "tij-zona-rio"],
] as const;

/** Repartidores externos (del grupo de mandados): [nombre, proveedor, slug]. */
export const EXTERNOS = [
  ["Chuy Mandados", "Mandados del Cerro", "mty-obispado"],
  ["Beto Rivas", "Mandados del Cerro", "mty-cumbres"],
  ["Lalo Express", "Reparto Tapatío", "gdl-providencia"],
  ["Paco Ruedas", "Bicimensajeros Narvarte", "cdmx-narvarte"],
  ["Memo Reparto", "Entregas Angelópolis", "pue-la-paz"],
  ["Toño Frontera", "Mandados Río", "tij-zona-rio"],
] as const;

export type EstadoHilo = "agente" | "pendiente" | "tomada" | "cerrada" | "devuelta";
export interface HiloEspecial {
  readonly estado: EstadoHilo;
  readonly motivo: string | null;
  /** Minutos antes de «ahora» en que empezo. */
  readonly hace: number;
  /** Alterna cliente / respuesta, empezando por el cliente. */
  readonly m: readonly string[];
}

/** Conversaciones que no terminan en un pedido (dudas, quejas, eventos). Las dos primeras esperan a una persona. */
export const HILOS: readonly HiloEspecial[] = [
  { estado: "pendiente", motivo: "queja: faltó un producto", hace: 9, m: ["Buenas, me acaba de llegar el pedido", "Hola, qué gusto. ¿Todo llegó bien?", "Me faltó la orden de guacamole y ya la pagué", "Una disculpa por el faltante. Le paso su caso a una persona de la sucursal para que lo resuelva; le escribe por aquí mismo.", "Ok, espero porque ya vamos a comer"] },
  { estado: "pendiente", motivo: "cotización de evento", hace: 21, m: ["Hola, quiero cotizar un evento para 80 personas", "Con gusto. ¿Para qué fecha y en qué ciudad sería?", "El sábado de la próxima semana, es un aniversario. Queremos cabrito y carne asada", "Gracias. Los eventos los cotiza directamente el encargado; ya le avisé con esos datos para que le responda por aquí.", "Perfecto, también nos interesa que manden parrillero"] },
  { estado: "tomada", motivo: "cambio de dirección con el pedido en camino", hace: 34, m: ["Oigan, puse mal el número de mi casa, es el 418 y no el 481", "Gracias por avisar. Su pedido ya va en camino; le paso el cambio a la sucursal para que lo confirmen con el repartidor.", "Sí por favor, es casa con portón blanco", "Hola, le atiende Hugo de la sucursal. Ya le avisé al repartidor del 418, portón blanco. Llega en unos minutos.", "Muchas gracias Hugo"] },
  { estado: "cerrada", motivo: "factura", hace: 1500, m: ["Necesito factura de mi compra de ayer", "Claro. Le paso su solicitud a la sucursal para que le ayuden con la factura.", "Es a nombre de una empresa", "Hola, ya quedó registrada su solicitud. La factura se envía al correo que nos indique."] },
  { estado: "devuelta", motivo: "alergia", hace: 2900, m: ["¿El mole o las salsas llevan cacahuate? Tengo alergia", "Por tratarse de una alergia prefiero que se lo confirme una persona de cocina. Ya les avisé.", "Gracias, es importante", "Le confirmo: la salsa macha sí lleva cacahuate; las demás salsas no, pero se preparan en la misma cocina."] },
  { estado: "cerrada", motivo: "queja: pedido tardado", hace: 4400, m: ["Ya pasó más de una hora y no llega mi pedido", "Lamento la espera. Le paso su caso al encargado para que le dé razón.", "Por favor", "Hola, el repartidor ya está a dos cuadras. Le ofrecemos una disculpa por la demora."] },
  { estado: "agente", motivo: null, hace: 55, m: ["Hola, ¿a qué hora cierran hoy?", "Hola, bienvenido a El Tizón Norteño. Con gusto le digo el horario de la sucursal que le queda cerca. ¿En qué colonia se encuentra?", "Es que quiero pasar a cenar", "Lo esperamos. Si prefiere, también puedo tomarle el pedido para recoger y así ya no espera."] },
  { estado: "agente", motivo: null, hace: 140, m: ["¿Tienen tacos de cabrito?", "Sí, tenemos taco de cabrito asado individual y también cabrito al pastor por cuarto, medio o entero. ¿Le tomo su pedido?", "Déjame consultarlo con mi familia", "Claro, aquí estoy cuando guste."] },
  { estado: "agente", motivo: null, hace: 1320, m: ["Buenas tardes, ¿aceptan tarjeta a domicilio?", "Sí, el repartidor lleva terminal. También recibimos efectivo y transferencia.", "Excelente, al rato hago mi pedido"] },
  { estado: "agente", motivo: null, hace: 2750, m: ["¿Qué promociones tienen esta semana?", "Los jueves los tacos de arrachera al carbón son 2x1, y los martes hay 10 % de descuento al recoger en sucursal.", "Ah muy bien, gracias"] },
  { estado: "agente", motivo: null, hace: 4100, m: ["¿Llegan a mi casa? Estoy lejos de la sucursal", "Con gusto reviso la cobertura. ¿Me comparte su colonia?", "Luego te digo, gracias"] },
  { estado: "agente", motivo: null, hace: 7300, m: ["¿Cuánta carne me recomiendas para 10 personas?", "Para 10 personas suele alcanzar con 3 kg de carne asada, tortillas, frijoles y guacamole. Tenemos el Paquete Carne Asada de 3 kg.", "Lo voy a pensar para el domingo"] },
];

export const APERTURAS = ["Hola, quiero hacer un pedido", "Buenas tardes, ¿me toman un pedido?", "Hola buenas, para pedir a domicilio", "Qué tal, quisiera ordenar", "Hola, lo de siempre por favor", "Buenas, ¿todavía están tomando pedidos?"] as const;
export const REFERENCIAS = ["Portón negro, tocar el timbre", "Edificio con reja blanca, interfón 3", "Casa de esquina, dos pisos", "Frente al parque", "Junto a la papelería", "Dejar en caseta de vigilancia"] as const;
