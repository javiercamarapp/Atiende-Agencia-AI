// Sube el logo de cada sucursal al bucket publico `logos-sucursales` (migracion 113) y escribe el SQL que guarda su URL en
// restaurantes.branch_detail.logo_url. NO aplica SQL: el archivo resultante lo revisa y lo corre Javier (regla de la casa).
//
// Uso:
//   node --experimental-strip-types scripts/logos-sucursales/subir-logos.ts --manifiesto <ruta.json>            (ensayo: valida y muestra el plan)
//   node --experimental-strip-types scripts/logos-sucursales/subir-logos.ts --manifiesto <ruta.json> --subir    (sube y escribe el SQL)
//
// El manifiesto vive FUERA del repo (repo publico): [{ "orgSlug": "...", "branchSlug": "...", "archivo": "/ruta/logo.png" }, ...].
// --subir necesita SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en el entorno (nunca en el manifiesto ni en la linea de comandos).
// Solo PNG, JPEG o WebP de hasta 1 MiB (lo mismo que admite el bucket); el SVG se rechaza porque puede llevar script.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const BUCKET = "logos-sucursales";
export const TAMANO_MAXIMO = 1024 * 1024;

export interface EntradaManifiesto {
  readonly orgSlug: string;
  readonly branchSlug: string;
  readonly archivo: string;
}

export type Formato = { readonly tipo: "image/png" | "image/jpeg" | "image/webp"; readonly extension: "png" | "jpg" | "webp" };

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Reconoce el formato por sus bytes (no por la extension del nombre). */
export function formatoDe(bytes: Uint8Array): Formato | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { tipo: "image/png", extension: "png" };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { tipo: "image/jpeg", extension: "jpg" };
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return { tipo: "image/webp", extension: "webp" };
  return null;
}

/** Valida una entrada y sus bytes; devuelve el motivo del rechazo o el formato. */
export function validar(entrada: EntradaManifiesto, bytes: Uint8Array): { ok: true; formato: Formato } | { ok: false; motivo: string } {
  if (!SLUG.test(entrada.orgSlug) || !SLUG.test(entrada.branchSlug)) return { ok: false, motivo: "slug invalido (solo minusculas, digitos y guiones)" };
  if (bytes.length === 0) return { ok: false, motivo: "archivo vacio" };
  if (bytes.length > TAMANO_MAXIMO) return { ok: false, motivo: `pesa ${bytes.length} B; el tope es ${TAMANO_MAXIMO} B` };
  const formato = formatoDe(bytes);
  if (!formato) return { ok: false, motivo: "no es PNG, JPEG ni WebP (el SVG no se admite)" };
  return { ok: true, formato };
}

export function rutaEnBucket(entrada: EntradaManifiesto, formato: Formato): string {
  return `${entrada.orgSlug}/${entrada.branchSlug}.${formato.extension}`;
}

export function urlPublica(supabaseUrl: string, ruta: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${BUCKET}/${ruta}`;
}

const literal = (texto: string) => `'${texto.replaceAll("'", "''")}'`;

/** UPDATE acotado a la sucursal de ESA organizacion (por slug de org + slug de sucursal). */
export function sqlActualizacion(entrada: EntradaManifiesto, url: string): string {
  return (
    `update restaurantes.branch_detail bd set logo_url = ${literal(url)} from core.property p join core.organization o on o.id = p.organization_id\n` +
    ` where bd.property_id = p.id and o.slug = ${literal(entrada.orgSlug)} and bd.slug = ${literal(entrada.branchSlug)};`
  );
}

export function leerManifiesto(texto: string): EntradaManifiesto[] {
  const datos = JSON.parse(texto) as unknown;
  if (!Array.isArray(datos)) throw new Error("El manifiesto debe ser una lista.");
  return datos.map((d, i) => {
    const e = d as Partial<EntradaManifiesto>;
    if (typeof e.orgSlug !== "string" || typeof e.branchSlug !== "string" || typeof e.archivo !== "string") throw new Error(`Entrada ${i}: faltan orgSlug, branchSlug o archivo.`);
    return { orgSlug: e.orgSlug, branchSlug: e.branchSlug, archivo: e.archivo };
  });
}

async function principal(args: readonly string[]): Promise<number> {
  const i = args.indexOf("--manifiesto");
  const rutaManifiesto = i >= 0 ? args[i + 1] : undefined;
  if (!rutaManifiesto) {
    console.error("Falta --manifiesto <ruta.json>.");
    return 2;
  }
  const subir = args.includes("--subir");
  const entradas = leerManifiesto(readFileSync(rutaManifiesto, "utf8"));
  const supabaseUrl = process.env.SUPABASE_URL ?? "";
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (subir && (!supabaseUrl || !llave)) {
    console.error("--subir necesita SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en el entorno.");
    return 2;
  }
  const sql: string[] = [];
  let fallas = 0;
  for (const entrada of entradas) {
    const bytes = new Uint8Array(readFileSync(entrada.archivo));
    const r = validar(entrada, bytes);
    const nombre = `${entrada.orgSlug}/${entrada.branchSlug} (${path.basename(entrada.archivo)})`;
    if (!r.ok) {
      console.error(`RECHAZADO ${nombre}: ${r.motivo}`);
      fallas += 1;
      continue;
    }
    const ruta = rutaEnBucket(entrada, r.formato);
    if (!subir) {
      console.log(`ensayo ${nombre} -> ${BUCKET}/${ruta} (${bytes.length} B, ${r.formato.tipo})`);
      continue;
    }
    const res = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/${BUCKET}/${ruta}`, {
      method: "POST",
      headers: { authorization: `Bearer ${llave}`, "content-type": r.formato.tipo, "x-upsert": "true", "cache-control": "3600" },
      body: bytes,
    });
    if (!res.ok) {
      console.error(`FALLO ${nombre}: HTTP ${res.status}`);
      fallas += 1;
      continue;
    }
    console.log(`subido ${nombre} -> ${BUCKET}/${ruta}`);
    sql.push(sqlActualizacion(entrada, urlPublica(supabaseUrl, ruta)));
  }
  if (subir && sql.length > 0) {
    const salida = path.join(path.dirname(rutaManifiesto), "logos-sucursales.sql");
    writeFileSync(salida, `-- Generado por scripts/logos-sucursales. Revisar y aplicar a mano (requiere la migracion 113).\nbegin;\n${sql.join("\n")}\ncommit;\n`);
    console.log(`SQL escrito en ${salida} (no se aplico).`);
  }
  return fallas > 0 ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  principal(process.argv.slice(2)).then((codigo) => process.exit(codigo));
}
