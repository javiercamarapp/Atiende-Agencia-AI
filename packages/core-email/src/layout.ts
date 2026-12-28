// Marco visual UNICO de todos los correos de Atiende (acceso, registro, pedidos, avisos al dueño, superadmin). Antes habia dos copias casi
// iguales (aqui y en domain-restaurantes/src/emails/layout.ts); ahora el dominio reexporta esta.
//
// Reglas de compatibilidad:
//   * Tablas y estilos en linea; el <style> solo MEJORA (modo oscuro, 390 px, Urbanist). Sin el, el correo se lee completo.
//   * Imagenes solo PNG/JPG hospedadas por https en apps/web/public/email. Nunca `data:` ni SVG: Gmail no los muestra.
//   * El boton lleva VML para Outlook de escritorio (que ignora el relleno de un <a>) y un <a> normal para el resto.
//   * El logotipo es un PNG con su propia placa blanca: se lee igual si el cliente oscurece el fondo por su cuenta.
//   * Ninguna imagen lleva informacion: con imagenes bloqueadas queda el texto alternativo y todo el contenido.
//   * El texto plano sale de la MISMA seccion (`renderCorreoTexto`), asi html y texto no pueden decir cosas distintas.

/** Origen publico de las imagenes y del panel. */
export const URL_PANEL = "https://app.useatiende.ai";
const URL_IMAGENES = `${URL_PANEL}/email`;

const FUENTE = `Urbanist,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
const AZUL = "#1D4ED8";
const MARINO = "#0F1F4B";
const TEXTO = "#475578";
const LINEA = "#E3E9F6";
const FONDO = "#F4F7FE";
/** La linea punteada del ticket: mas marcada que las divisiones, porque separa lo pedido del total. */
const LINEA_TICKET = "#A9B7D6";

/** Una dirección o un enlace largo se parte: sin esto el correo se ensancha y se mueve de lado en el celular. */
const PARTIBLE = "overflow-wrap:anywhere;word-break:break-word;";

/** Colores de la etiqueta superior: el tono comunica la urgencia, el texto siempre la dice con palabras. */
export const COLOR_ETIQUETA = { azul: AZUL, ambar: "#B45309", rojo: "#B91C1C" } as const;
const FONDO_ETIQUETA: Readonly<Record<string, string>> = { [AZUL]: "#E8EFFE", "#B45309": "#FEF3E2", "#B91C1C": "#FDECEC" };

/** Portada de cada familia: 1200x514 que se muestra a 600x257 (apps/web/public/email/portada-<nombre>.jpg), un objeto centrado sobre azul marino, sin
 * texto ni personas. Todo correo lleva una (decision del dueño, 28-dic-2026). Es adorno: `alt` vacio y ningun dato en ella; con imagenes bloqueadas
 * queda la franja azul. Los .jpg anteriores se quedan publicados para los correos que ya salieron con ellos. */
export type PortadaCorreo = "acceso" | "seguridad" | "fachada" | "equipo" | "mostrador" | "reparto" | "prueba" | "aviso" | "resumen" | "pedido";

/** ¿El lector del correo podría volver enlace este texto (un dominio, una ruta o una dirección)? Un nombre que escribió otra persona y que lo parezca no se
 *  pone en un correo que sale con el remitente de Atiende hacia alguien de fuera de la cuenta. */
export function pareceEnlace(texto: string): boolean {
  return /[\p{L}\p{N}_-][.。．｡]\p{L}[\p{L}\p{N}-]+|[\p{L}\p{N}]\/[\p{L}\p{N}]|@/u.test(texto);
}

export function escapeHtml(t: string): string {
  return t
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface EtiquetaPlantilla {
  readonly texto: string;
  /** Uno de `COLOR_ETIQUETA`. */
  readonly color: string;
}

export interface FilaPlantilla {
  readonly etiqueta: string;
  readonly valor: string; // texto plano: renderCorreo lo escapa, nunca pasar HTML aqui
}

export interface BotonPlantilla {
  readonly texto: string;
  /** Solo http(s); cualquier otro esquema lanza. */
  readonly url: string;
}

/** Quien firma el correo cuando no es Atiende: el restaurante. Su nombre va siempre escrito; el logo solo lo acompaña. */
export interface MarcaCorreo {
  readonly nombre: string;
  readonly logoUrl?: string | null;
}

/** Pedido como ticket. Los importes llegan ya con formato: aqui no se suma nada. */
export interface TicketCorreo {
  readonly renglones: readonly { readonly cantidad: number; readonly nombre: string; readonly importe: string }[];
  readonly total: FilaPlantilla;
}

/** Barras horizontales hechas con celdas de tabla. `peso` va de 0 a 1 (parte del mayor); 0 no pinta barra. */
export interface BarrasCorreo {
  readonly titulo: string;
  readonly filas: readonly { readonly etiqueta: string; readonly valor: string; readonly peso: number }[];
}

export interface SeccionPlantilla {
  readonly titulo: string;
  /** Texto de avance que la bandeja muestra junto al asunto. */
  readonly preheader: string;
  readonly portada: PortadaCorreo;
  readonly etiqueta?: EtiquetaPlantilla;
  /** HTML ya escapado; solo <strong> y <br> (el texto plano se deriva de aqui). */
  readonly parrafosHtml: readonly string[];
  /** Un solo boton por correo. */
  readonly boton?: BotonPlantilla;
  /** Muestra la direccion del boton escrita, para quien no pueda pulsarlo (enlaces de acceso). */
  readonly enlaceVisible?: boolean;
  /** Encabezado con la marca del restaurante en lugar del logotipo de Atiende (que pasa al pie). */
  readonly marca?: MarcaCorreo;
  /** La cifra que manda en el correo (32 px); `kpis` la acompañan en una linea. */
  readonly cifra?: FilaPlantilla;
  readonly ticket?: TicketCorreo;
  readonly barras?: BarrasCorreo;
  /** Cifras principales, a lo mas tres. */
  readonly kpis?: readonly FilaPlantilla[];
  readonly tabla?: { readonly titulo?: string; readonly filas: readonly FilaPlantilla[] };
  /** Nota final (seguridad, aclaracion). HTML ya escapado. */
  readonly nota?: string;
  /** Linea de marca del pie. */
  readonly marcaTagline?: string;
  readonly piePorQueLlego: string;
}

/** Correo listo para enviar. */
export interface CorreoListo {
  readonly asunto: string;
  readonly html: string;
  readonly texto: string;
}

function urlSegura(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("correo: el enlace debe ser http(s)");
  return url;
}

function botonHtml(b: BotonPlantilla): string {
  const href = escapeHtml(urlSegura(b.url));
  const texto = escapeHtml(b.texto);
  const ancho = Math.max(220, Math.min(420, b.texto.length * 10 + 72));
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="boton" style="margin:14px 0 20px 0;"><tr><td>
          <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:50px;v-text-anchor:middle;width:${ancho}px;" arcsize="50%" stroke="f" fillcolor="${AZUL}"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${texto}</center></v:roundrect><![endif]-->
          <!--[if !mso]><!--><a href="${href}" target="_blank" class="boton-a" style="display:inline-block;padding:15px 32px;background-color:${AZUL};border-radius:999px;font-family:${FUENTE};font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;text-align:center;">${texto}</a><!--<![endif]-->
        </td></tr></table>`;
}

function kpisHtml(kpis: readonly FilaPlantilla[]): string {
  const visibles = kpis.slice(0, 3);
  const celdas = visibles
    .map(
      (k, i) =>
        `<td width="${Math.floor(100 / visibles.length)}%" valign="top" class="kpi" style="padding:16px 14px;${i > 0 ? `border-left:1px solid ${LINEA};` : ""}font-family:${FUENTE};"><span class="t2" style="display:block;font-size:13px;line-height:18px;font-weight:600;color:${TEXTO};">${escapeHtml(k.etiqueta)}</span><span class="t1 kpi-v" style="display:block;padding-top:4px;font-size:22px;line-height:28px;font-weight:700;color:${MARINO};">${escapeHtml(k.valor)}</span></td>`,
    )
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${FONDO}" class="caja" style="margin:4px 0 20px 0;background-color:${FONDO};border-radius:14px;"><tr>${celdas}</tr></table>`;
}

function tablaHtml(t: NonNullable<SeccionPlantilla["tabla"]>): string {
  const filas = t.filas
    .map((f, i) => {
      const raya = i > 0 ? `border-top:1px solid ${LINEA};` : "";
      return `<tr><td width="42%" valign="top" class="t2 linea" style="width:42%;padding:13px 0 13px 18px;${raya}font-family:${FUENTE};font-size:13px;line-height:20px;color:${TEXTO};">${escapeHtml(f.etiqueta)}</td><td valign="top" align="right" class="t1 linea" style="padding:13px 18px 13px 12px;${raya}font-family:${FUENTE};font-size:14px;line-height:20px;font-weight:600;color:${MARINO};word-break:break-word;">${escapeHtml(f.valor)}</td></tr>`;
    })
    .join("\n          ");
  const titulo = t.titulo ? `<p class="t1" style="margin:0 0 10px 0;font-family:${FUENTE};font-size:15px;line-height:20px;font-weight:600;color:${MARINO};">${escapeHtml(t.titulo)}</p>` : "";
  return `${titulo}<table cellpadding="0" cellspacing="0" border="0" width="100%" class="linea" style="margin:4px 0 20px 0;border:1px solid ${LINEA};border-radius:14px;border-collapse:separate;">
          ${filas}
        </table>`;
}

/** Logo que un correo SI puede mostrar: https y formato de mapa de bits. Un SVG (Gmail no lo pinta) o cualquier otra cosa da null. */
export function logoParaCorreo(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /\.(png|jpe?g|gif|webp)$/i.test(u.pathname) ? u.toString() : null;
  } catch {
    return null;
  }
}

function encabezadoHtml(marca: MarcaCorreo | undefined): string {
  if (!marca) return `<img src="${URL_IMAGENES}/atiende-logo.png" width="124" height="40" alt="atiende" class="enlace" style="display:block;border:0;outline:none;font-family:Arial,Helvetica,sans-serif;font-size:22px;line-height:40px;font-weight:700;color:${AZUL};">`;
  const nombre = escapeHtml(marca.nombre);
  const logo = logoParaCorreo(marca.logoUrl);
  const texto = `<td valign="middle" class="t1" style="${PARTIBLE}font-family:${FUENTE};font-size:${logo ? 20 : 26}px;line-height:${logo ? 26 : 32}px;font-weight:700;color:${MARINO};">${nombre}</td>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logo ? `<td width="70" valign="middle" style="width:70px;"><img src="${escapeHtml(logo)}" width="56" height="56" alt="" style="display:block;border:0;outline:none;border-radius:12px;background-color:#ffffff;object-fit:contain;"></td>` : ""}${texto}</tr></table>`;
}

function cifraHtml(cifra: FilaPlantilla, datos: readonly FilaPlantilla[]): string {
  const linea = datos.map((d) => `${escapeHtml(d.etiqueta)} <strong class="t1" style="color:${MARINO};">${escapeHtml(d.valor)}</strong>`).join("&nbsp;&nbsp;·&nbsp;&nbsp;");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${FONDO}" class="caja" style="margin:4px 0 24px 0;background-color:${FONDO};border-radius:14px;"><tr><td style="padding:20px 22px;font-family:${FUENTE};"><span class="t2" style="display:block;font-size:14px;line-height:20px;font-weight:600;color:${TEXTO};">${escapeHtml(cifra.etiqueta)}</span><span class="t1" style="display:block;font-size:32px;line-height:40px;font-weight:700;color:${MARINO};">${escapeHtml(cifra.valor)}</span>${linea ? `<span class="t2" style="display:block;padding-top:6px;font-size:14px;line-height:20px;color:${TEXTO};">${linea}</span>` : ""}</td></tr></table>`;
}

function ticketHtml(t: TicketCorreo): string {
  const filas = t.renglones
    .map(
      (r) =>
        `<tr><td valign="top" width="36" class="t2" style="width:36px;padding:7px 0;font-family:${FUENTE};font-size:15px;line-height:22px;font-weight:700;color:${TEXTO};">${r.cantidad}</td><td valign="top" class="t1" style="${PARTIBLE}padding:7px 12px 7px 0;font-family:${FUENTE};font-size:15px;line-height:22px;color:${MARINO};">${escapeHtml(r.nombre)}</td><td valign="top" align="right" class="t1" style="padding:7px 0;font-family:${FUENTE};font-size:15px;line-height:22px;color:${MARINO};white-space:nowrap;">${escapeHtml(r.importe)}</td></tr>`,
    )
    .join("\n          ");
  // El total va en su propia tabla: en la misma, su ancho le quitaria espacio a los nombres en el telefono.
  return `${filas ? `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 10px 0;">
          ${filas}
        </table>` : ""}<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 22px 0;">
          <tr><td valign="middle" class="t1 punteada" style="padding:14px 12px 0 0;border-top:2px dashed ${LINEA_TICKET};font-family:${FUENTE};font-size:16px;line-height:30px;font-weight:700;color:${MARINO};">${escapeHtml(t.total.etiqueta)}</td><td valign="middle" align="right" class="t1 punteada" style="padding:14px 0 0 0;border-top:2px dashed ${LINEA_TICKET};font-family:${FUENTE};font-size:24px;line-height:30px;font-weight:700;color:${MARINO};white-space:nowrap;">${escapeHtml(t.total.valor)}</td></tr>
        </table>`;
}

/** Las barras que siguen a la primera: el mismo azul, tenue. */
const BARRA_RESTO = "#9FB6EE";

/** El valor queda escrito fuera de la barra: con estilos o imagenes bloqueados se lee igual. */
function barrasHtml(b: BarrasCorreo): string {
  const filas = b.filas
    .map((f, i) => {
      const color = i === 0 ? AZUL : BARRA_RESTO;
      const ancho = Math.round(Math.max(0, Math.min(1, f.peso)) * 100);
      const barra =
        ancho === 0
          ? ""
          : `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${FONDO}" class="caja" style="margin:6px 0 0 0;background-color:${FONDO};border-radius:5px;"><tr><td width="${ancho}%" height="10" bgcolor="${color}" style="width:${ancho}%;height:10px;font-size:1px;line-height:10px;background-color:${color};border-radius:5px;">&nbsp;</td>${ancho < 100 ? `<td height="10" style="height:10px;font-size:1px;line-height:10px;">&nbsp;</td>` : ""}</tr></table>`;
      return `<tr><td style="padding:0 0 16px 0;"><table cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td valign="top" class="t1" style="${PARTIBLE}padding:0 12px 0 0;font-family:${FUENTE};font-size:15px;line-height:21px;font-weight:600;color:${MARINO};">${escapeHtml(f.etiqueta)}</td><td valign="top" align="right" class="t2" style="font-family:${FUENTE};font-size:14px;line-height:21px;color:${TEXTO};">${escapeHtml(f.valor)}</td></tr></table>${barra}</td></tr>`;
    })
    .join("\n          ");
  return `<p class="t1" style="margin:0 0 12px 0;font-family:${FUENTE};font-size:15px;line-height:20px;font-weight:700;color:${MARINO};">${escapeHtml(b.titulo)}</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 8px 0;">
          ${filas}
        </table>`;
}

function enlaceVisibleHtml(url: string): string {
  const u = escapeHtml(urlSegura(url));
  return `<p class="t2" style="margin:0 0 20px 0;font-family:${FUENTE};font-size:11.5px;line-height:18px;color:${TEXTO};">Si el botón no funciona, esta es la dirección para abrir en el navegador:<br><a href="${u}" target="_blank" class="t2" style="color:${TEXTO};text-decoration:underline;word-break:break-all;">${u}</a></p>`;
}

const ESTILO = `
  @font-face{font-family:Urbanist;font-style:normal;font-weight:400 700;src:url(${URL_PANEL}/fonts/urbanist-latin-wght.woff2) format('woff2');}
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;}
  img{-ms-interpolation-mode:bicubic;}
  @media only screen and (max-width:620px){
    .marco{padding:24px 12px 28px 12px !important;}
    .cuerpo{padding:28px 22px 14px 22px !important;}
    .boton,.boton td{width:100% !important;}
    .boton-a{display:block !important;padding:15px 16px !important;}
    .kpi{padding:14px 10px !important;}
    .kpi-v{font-size:18px !important;line-height:24px !important;}
  }
  @media (prefers-color-scheme:dark){
    .fondo{background-color:#0B1330 !important;}
    .tarjeta{background-color:#131E45 !important;border-color:#26346A !important;}
    .t1{color:#F4F7FE !important;}
    .t2{color:#B9C5E4 !important;}
    .linea{border-color:#26346A !important;}
    .kpi{border-color:#26346A !important;}
    .punteada{border-color:#5B6CA3 !important;}
    .caja{background-color:#1B2856 !important;}
    .enlace{color:#9DBBFF !important;}
  }
  [data-ogsc] .t1{color:#F4F7FE !important;}
  [data-ogsc] .t2{color:#B9C5E4 !important;}
  [data-ogsc] .enlace{color:#9DBBFF !important;}`;

const TAGLINE = "Pedidos por WhatsApp y voz para restaurantes";
/** Pie de todo correo: a donde volver y las reglas del servicio. */
const ENLACES_PIE = [
  ["app.useatiende.ai", URL_PANEL],
  ["Privacidad", `${URL_PANEL}/privacidad`],
  ["Términos", `${URL_PANEL}/terminos`],
] as const;

export function renderCorreo(s: SeccionPlantilla): string {
  const colorEtiqueta = s.etiqueta && FONDO_ETIQUETA[s.etiqueta.color] ? s.etiqueta.color : AZUL;
  const titulo = escapeHtml(s.titulo);
  const boton = s.boton ? botonHtml(s.boton) : "";
  const enlace = s.boton && s.enlaceVisible ? enlaceVisibleHtml(s.boton.url) : "";
  const tabla = s.tabla && s.tabla.filas.length > 0 ? tablaHtml(s.tabla) : "";
  return `<!doctype html>
<html lang="es" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${titulo}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><style>*{font-family:Arial,sans-serif !important;}</style><![endif]-->
<style>${ESTILO}
</style>
</head>
<body class="fondo" style="margin:0;padding:0;background-color:${FONDO};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${FONDO};">${escapeHtml(s.preheader)}${"&nbsp;&zwnj;".repeat(60)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="fondo" bgcolor="${FONDO}" style="background-color:${FONDO};">
  <tr><td align="center" class="marco" style="padding:44px 16px 36px 16px;">
    <!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600"><tr><td><![endif]-->
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;">
      <tr><td align="left" style="padding:0 0 22px 0;">
        ${encabezadoHtml(s.marca)}
      </td></tr>
      <tr><td class="tarjeta" bgcolor="#ffffff" style="background-color:#ffffff;border:1px solid ${LINEA};border-radius:20px;overflow:hidden;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td bgcolor="${MARINO}" style="background-color:${MARINO};border-radius:19px 19px 0 0;font-size:0;line-height:0;"><img src="${URL_IMAGENES}/portada-${s.portada}.jpg" width="600" height="257" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;border-radius:19px 19px 0 0;"></td></tr></table>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td class="cuerpo" style="padding:36px 32px 14px 32px;">
        ${
          s.etiqueta && colorEtiqueta !== AZUL
            ? `<p style="margin:0 0 12px 0;font-family:${FUENTE};font-size:10px;line-height:14px;font-weight:600;letter-spacing:.11em;text-transform:uppercase;color:${colorEtiqueta};">●&nbsp;&nbsp;${escapeHtml(s.etiqueta.texto)}</p>`
            : ""
        }
        <h1 class="titulo t1" style="margin:0 0 14px 0;font-family:${FUENTE};font-size:28px;line-height:35px;font-weight:600;letter-spacing:-.02em;color:${MARINO};">${titulo}</h1>
        ${s.parrafosHtml.map((p) => `<p class="t2" style="${PARTIBLE}margin:0 0 16px 0;font-family:${FUENTE};font-size:15px;line-height:24px;color:${TEXTO};">${p}</p>`).join("\n        ")}
        ${s.cifra ? cifraHtml(s.cifra, s.kpis ?? []) : s.kpis && s.kpis.length > 0 ? kpisHtml(s.kpis) : ""}
        ${s.ticket ? ticketHtml(s.ticket) : ""}
        ${s.barras && s.barras.filas.length > 0 ? barrasHtml(s.barras) : ""}
        ${[tabla, boton, enlace].filter(Boolean).join("\n        ")}
        ${
          s.nota
            ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 20px 0;"><tr><td bgcolor="${FONDO}" class="caja t2 linea" style="padding:15px 18px;background-color:${FONDO};border:1px solid ${LINEA};border-radius:10px;font-family:${FUENTE};font-size:12px;line-height:19px;color:${TEXTO};word-break:break-word;">${s.nota}</td></tr></table>`
            : ""
        }
        </td></tr></table>
      </td></tr>
      <tr><td align="left" style="padding:26px 6px 0 6px;">
        <p class="t2" style="${PARTIBLE}margin:0 0 6px 0;font-family:${FUENTE};font-size:11px;line-height:17px;color:${TEXTO};"><strong style="font-weight:600;letter-spacing:.08em;">ATIENDE</strong> · ${escapeHtml(s.marcaTagline ?? TAGLINE)}</p>
        <p class="t2" style="${PARTIBLE}margin:0 0 8px 0;font-family:${FUENTE};font-size:11px;line-height:18px;color:${TEXTO};">${escapeHtml(s.piePorQueLlego)}</p>
        <p class="t2" style="${PARTIBLE}margin:0;font-family:${FUENTE};font-size:11px;line-height:18px;color:${TEXTO};">${ENLACES_PIE.map(([texto, url]) => `<a href="${url}" target="_blank" class="t2" style="color:${TEXTO};text-decoration:underline;">${texto}</a>`).join("&nbsp;&nbsp;·&nbsp;&nbsp;")}</p>
      </td></tr>
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</body>
</html>`;
}

/** De los parrafos (texto escapado con <strong> y <br>) a texto plano. `&amp;` al final para no desescapar dos veces. */
function htmlATexto(h: string): string {
  return h
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<\/?strong>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Version en texto plano de la misma seccion (toda bandeja la exige y es lo que lee un cliente sin HTML). */
export function renderCorreoTexto(s: SeccionPlantilla): string {
  const filas = (f: readonly FilaPlantilla[]) => f.map((x) => `${x.etiqueta}: ${x.valor}`).join("\n");
  const bloques = [
    s.marca ? s.marca.nombre : "",
    s.titulo,
    ...s.parrafosHtml.map(htmlATexto),
    s.cifra || (s.kpis && s.kpis.length > 0) ? filas([...(s.cifra ? [s.cifra] : []), ...(s.kpis ?? [])]) : "",
    s.ticket ? `${s.ticket.renglones.map((r) => `${r.cantidad} × ${r.nombre}: ${r.importe}`).join("\n")}\n${filas([s.ticket.total])}` : "",
    s.barras && s.barras.filas.length > 0 ? `${s.barras.titulo}\n${filas(s.barras.filas)}` : "",
    s.tabla && s.tabla.filas.length > 0 ? `${s.tabla.titulo ? `${s.tabla.titulo}\n` : ""}${filas(s.tabla.filas)}` : "",
    s.boton ? `${s.boton.texto}:\n${s.boton.url}` : "",
    s.nota ? htmlATexto(s.nota) : "",
    `--\natiende · ${s.marcaTagline ?? TAGLINE}\n${s.piePorQueLlego}\n${ENLACES_PIE.map(([texto, url]) => (url === URL_PANEL ? url : `${texto}: ${url}`)).join("\n")}`,
  ];
  return bloques.filter((b) => b !== "").join("\n\n");
}

/** Asunto en una sola linea y acotado (un salto de linea en un dato no puede alterar el encabezado). */
export function componerCorreo(asunto: string, s: SeccionPlantilla): CorreoListo {
  return { asunto: asunto.replace(/\s+/g, " ").trim().slice(0, 200), html: renderCorreo(s), texto: renderCorreoTexto(s) };
}
