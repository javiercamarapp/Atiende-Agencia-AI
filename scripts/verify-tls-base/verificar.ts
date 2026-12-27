// Comprueba contra el servidor REAL que la conexion con las raices de `packages/db/src/tls-conexion.ts` pasa el saludo TLS y llega a pedir autenticacion,
// y que con otra autoridad se corta antes de mandar nada. No lleva credenciales: el usuario es inventado y no existe ninguna base detras de el.
// Uso: npx tsx scripts/verify-tls-base/verificar.ts [anfitrion:puerto ...]
import pg from "pg";
import { resolverTls } from "../../packages/db/src/tls-conexion.ts";

const destinos = process.argv.slice(2);
if (destinos.length === 0) destinos.push("aws-0-us-east-1.pooler.supabase.com:6543");

/** Codigo o mensaje con que termina la conexion. */
async function intentar(destino: string, sslCa?: string): Promise<{ codigo: string; mensaje: string }> {
  const tls = resolverTls({ connectionString: `postgresql://comprobacion.tls@${destino}/postgres?sslmode=no-verify`, ...(sslCa ? { sslCa } : {}) });
  const cliente = new pg.Client({ ...tls, password: "sin-credencial", connectionTimeoutMillis: 10_000 });
  try {
    await cliente.connect();
    await cliente.end();
    return { codigo: "CONECTO", mensaje: "" };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { codigo: err.code ?? "SIN_CODIGO", mensaje: err.message ?? "" };
  }
}

const { rootCertificates } = await import("node:tls");
let fallos = 0;
for (const destino of destinos) {
  const buena = await intentar(destino);
  // Un codigo SQLSTATE (5 caracteres) solo puede venir del servidor YA dentro del canal comprobado.
  const llego = /^[0-9A-Z]{5}$/.test(buena.codigo);
  console.log(`${llego ? "OK   " : "FALLA"} ${destino}: con las raices de Supabase llega a la autenticacion (${buena.codigo})`);
  const ajena = await intentar(destino, rootCertificates[0]);
  const corto = /SELF_SIGNED_CERT|UNABLE_TO_|CERT_/.test(ajena.codigo);
  console.log(`${corto ? "OK   " : "FALLA"} ${destino}: con otra autoridad se corta en el saludo TLS (${ajena.codigo})`);
  if (!llego || !corto) fallos += 1;
}
process.exit(fallos ? 1 : 0);
