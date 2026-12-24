// Prepara las plantillas de WhatsApp para mandarlas a revision de Meta. SIN red y SIN token: solo escribe
//   scripts/plantillas-meta/plantillas.json   cuerpo exacto de cada POST /{WABA_ID}/message_templates
//   docs/PLANTILLAS-META.md                   hoja legible con vista previa, cuando se envia y a quien
// Uso: node --experimental-strip-types scripts/plantillas-meta/generar.ts [--verificar]
//   --verificar  no escribe; termina en 1 si los archivos no estan al dia.
// Si una plantilla incumple una regla de Meta no se escribe nada (codigo 1). Este script no manda nada a Meta: ver README.md.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PLANTILLAS_META, cuerpoCreacionMeta, vistaPrevia, type PlantillaMeta } from "../../apps/api/src/mensajeria/plantillas-meta.ts";
import { validarCatalogoMeta } from "../../apps/api/src/mensajeria/reglas-plantillas-meta.ts";

export const RUTA_JSON = fileURLToPath(new URL("./plantillas.json", import.meta.url));
export const RUTA_MARKDOWN = fileURLToPath(new URL("../../docs/PLANTILLAS-META.md", import.meta.url));

const DOC = "https://developers.facebook.com/documentation/business-messaging/whatsapp";
const CATEGORIA = { UTILITY: "Utilidad", AUTHENTICATION: "Autenticación", MARKETING: "Marketing" } as const;


export function generarJson(): string {
  return `${JSON.stringify(
    {
      nota: "Generado por scripts/plantillas-meta/generar.ts; no editar a mano. Cada «cuerpo» es el JSON de una petición de alta.",
      peticion: "POST https://graph.facebook.com/{VERSION}/{WABA_ID}/message_templates",
      plantillas: PLANTILLAS_META.map(cuerpoCreacionMeta),
    },
    null,
    2,
  )}\n`;
}

const cita = (texto: string): string =>
  texto
    .split("\n")
    .map((l) => (l === "" ? ">" : `> ${l}  `.trimEnd()))
    .join("\n");

function ficha(p: PlantillaMeta): string {
  const variables = p.variables.map((v, i) => `| \`{{${i + 1}}}\` | \`${v.nombre}\` | ${v.ejemplo} |`).join("\n");
  return `### \`${p.nombre}\`

- **Categoría**: ${CATEGORIA[p.categoria]} · **Idioma**: \`${p.idioma}\` · **Evento en el catálogo**: \`${p.evento}\`
- **Cuándo**: ${p.cuando}
- **A quién**: ${p.destinatario}.
- **Si falta la aprobación**: ${p.siFalta}
- **La envía**: \`${p.productor}\`

${cita(vistaPrevia(p))}

| Variable | Nombre | Ejemplo ficticio |
|---|---|---|
${variables}
`;
}

/** Alta en el catalogo por organizacion (core.whatsapp_plantilla). */
function sqlCatalogo(): string {
  const filas = PLANTILLAS_META.map((p) => `  ('${p.evento}', '${p.nombre}', '{${p.variables.map((v) => v.nombre).join(",")}}')`).join(",\n");
  return `insert into core.whatsapp_plantilla (organization_id, vertical, evento, nombre, idioma, variables, estado)
select '<id de la organizacion>'::uuid, 'restaurantes', v.evento, v.nombre, 'es_MX', v.variables::text[], 'aprobada'
from (values
${filas}
) as v(evento, nombre, variables)
where v.nombre in ('<solo las que Meta ya aprobó>')
on conflict (organization_id, vertical, evento) do update
  set nombre = excluded.nombre, idioma = excluded.idioma, variables = excluded.variables, estado = excluded.estado;`;
}

export function generarMarkdown(): string {
  return `# Plantillas de WhatsApp para Meta

<!-- Generado por scripts/plantillas-meta/generar.ts; no editar a mano. El texto vive en apps/api/src/mensajeria/plantillas-meta.ts. -->

Meta solo entrega un mensaje que inicia el negocio, pasadas 24 h desde el último mensaje del cliente, si usa una plantilla aprobada. Aquí están las ${PLANTILLAS_META.length} que
atiende envía. **Ninguna se ha mandado a revisión**: WhatsApp no está conectado.

## Resumen

| Plantilla | Categoría | Cuándo se envía | A quién |
|---|---|---|---|
${PLANTILLAS_META.map((p) => `| \`${p.nombre}\` | ${CATEGORIA[p.categoria]} | ${p.cuando} | ${p.destinatario} |`).join("\n")}

## Cómo mandarlas a revisión

1. Verifica el negocio en Meta Business Manager, conecta el número a una cuenta de WhatsApp (WABA) y registra un método de pago: sin él, Meta deja de entregar mensajes de
   servicio después de los 1,000 gratuitos al mes por número.
2. En el Administrador de WhatsApp abre **Plantillas de mensajes → Crear plantilla** y captura cada una con el nombre, la categoría, el idioma **Español (MEX)** y los textos de esta
   hoja. En \`codigo_acceso\` elige **Autenticación → Copiar código**: Meta pone el texto y solo se marcan la recomendación de seguridad y la vigencia de 5 minutos.
   La consola de Atiende muestra los textos y el estado de cada una en la ficha de la cuenta → WhatsApp de la cuenta.
   También se pueden crear por API con los cuerpos de \`scripts/plantillas-meta/plantillas.json\`. El repositorio no incluye un modo de envío.
3. Espera la decisión (hasta 24 h). Si Meta rechaza una, corrige \`apps/api/src/mensajeria/plantillas-meta.ts\`, vuelve a generar y edítala en Meta. No la borres: el nombre de una
   plantilla aprobada que se elimina queda bloqueado 30 días.
4. Registra **solo las aprobadas** (siguiente sección). Las plantillas pertenecen a una WABA: si un grupo de restaurantes usa otra, hay que crearlas también ahí.

## Registrarlas como aprobadas en la plataforma

La consola muestra el registro, pero no lo cambia. Con el visto bueno del dueño, en el editor SQL:

\`\`\`sql
${sqlCatalogo()}
\`\`\`

La variable \`WHATSAPP_APPROVED_TEMPLATES\` ya no hace falta: declara plantillas para **todas** las organizaciones, así que solo sirve si todas las WABA conectadas las
tienen aprobadas. Para \`reactivacion_promo\`, captura también su nombre en Marketing → Campañas.
Para \`codigo_acceso\`, enciende \`LOGIN_CHOFER_WHATSAPP\`.

## Qué cambia al aprobarlas

- Los avisos con plantilla aprobada salen siempre como plantilla, también dentro de las 24 h. La excepción es \`pedido_en_camino\`, que en ese caso usa texto libre.
- Desde el 1 de octubre de 2026 Meta cobra las plantillas de utilidad también dentro de las 24 h. Las de marketing se cobran siempre.
- \`compensacion_descuento\` es de marketing porque lleva un código de descuento. Solo se usa si el cliente aceptó promociones; si no, el código va en texto libre.

## Vista previa

Los valores son ficticios. Los corchetes son botones: el texto del botón llega al asistente como si el cliente lo hubiera escrito.

${PLANTILLAS_META.map(ficha).join("\n")}
## Reglas de Meta que comprueba la prueba

| Regla | Fuente |
|---|---|
| Nombre en minúsculas, dígitos y guion bajo, hasta 512 caracteres; variables posicionales desde \`{{1}}\` | [Overview](${DOC}/templates/overview) |
| Encabezado 60, cuerpo 1,024, pie 60 sin variables; hasta 10 botones de 40 caracteres (aquí, 25) | [Components](${DOC}/templates/components) |
| Ejemplo obligatorio de cada variable del cuerpo (\`body_text\`) | [Components](${DOC}/templates/components) |
| El cuerpo no empieza ni termina con variable; numeración sin saltos; no demasiadas variables para el largo; sin \`#\`, \`$\` ni \`%\`; sin textos duplicados | [Template review](${DOC}/templates/template-review) |
| Utilidad: ligada a un pedido y sin contenido promocional. Con descuento o contenido mixto, es marketing | [Categorization](${DOC}/templates/template-categorization) |
| Código de acceso: texto fijo de Meta, vigencia de 1 a 90 minutos, código de hasta 15 caracteres | [Copy code](${DOC}/templates/authentication-templates/copy-code-button-authentication-templates) |
| Entrega del código entre 30 segundos y 15 minutos | [Time-to-live](${DOC}/templates/time-to-live) |
| Marketing solo con consentimiento y con instrucciones claras de baja | [Opt-in](${DOC}/getting-opt-in) |
| \`es_MX\` = Spanish (MEX) | [Languages](${DOC}/templates/supported-languages) |
| Cobro por categoría | [Pricing](${DOC}/pricing) |

Consultadas el 24 de diciembre de 2026. La prueba también exige, por criterio propio, cuatro palabras por variable y que dos variables no vayan pegadas.
`;
}

function main(args: readonly string[]): number {
  const errores = validarCatalogoMeta(PLANTILLAS_META);
  if (errores.length > 0) {
    console.error(`No se escribió nada. Reglas incumplidas:\n${errores.map((e) => `  - ${e}`).join("\n")}`);
    return 1;
  }
  const archivos = [
    [RUTA_JSON, generarJson()],
    [RUTA_MARKDOWN, generarMarkdown()],
  ] as const;
  if (args.includes("--verificar")) {
    const leer = (ruta: string): string | null => {
      try {
        return readFileSync(ruta, "utf8");
      } catch {
        return null;
      }
    };
    const viejos = archivos.filter(([ruta, contenido]) => leer(ruta) !== contenido);
    for (const [ruta] of viejos) console.error(`Desactualizado: ${ruta}`);
    return viejos.length > 0 ? 1 : 0;
  }
  for (const [ruta, contenido] of archivos) {
    writeFileSync(ruta, contenido);
    console.log(`Escrito: ${ruta}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
