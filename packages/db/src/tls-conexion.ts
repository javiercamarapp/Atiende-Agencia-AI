// TLS de la conexion a Postgres: con que certificado se comprueba al servidor segun a donde se conecta.
//
// El pooler y las bases de Supabase presentan una cadena propia, que no esta en las autoridades de Node. Su raiz es PUBLICA (Supabase la entrega para
// descargar en Database > Settings > SSL), asi que va aqui y toda conexion a un anfitrion suyo se comprueba de fabrica: cadena y nombre.
//   - 2021 (vence 26-abr-2031): la que firma hoy. SHA-256 80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA
//   - 2025 (vence 1-sep-2035): la siguiente, ya publicada en la herramienta oficial `supabase/cli`. Confiar en ambas hace que el relevo no corte la conexion.
//     SHA-256 5F:9B:77:95:1A:7A:A1:30:3F:9B:58:EE:A9:BF:A8:9E:35:8C:FD:C1:5F:97:86:FF:10:D4:93:0A:72:2C:9A:E2
// Cambiarlas, comprobarlas contra el servidor real y el interruptor de emergencia: docs/runbooks/CERTIFICADO-DE-LA-BASE.md.
// `scripts/respaldo/supabase-ca.crt` lleva las mismas dos (una prueba exige que coincidan).

const SUPABASE_ROOT_2021 = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----`;

const SUPABASE_ROOT_2025 = `-----BEGIN CERTIFICATE-----
MIIDxzCCAq+gAwIBAgIUeX+gpfmsRW9asFkRvjyXjHxbfgcwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTI1MDkwMzA4MDEyNVoXDTM1MDkwMTA4MDEyNVow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA5Ve7
i9UAmc7luUilELPtqzEk8nGHxg7nY0aCStr625M7+K4OPO6RUllTsHh47k1jWyzm
LXLlyYwCsYCjQp+3vn06H+F/HRUxBt6CK2B7bNng230exTunk0xFvfkX6YgHR7B3
1B7L25Rq3PhuRFPV4hnGYRam2XBZC4UNPqoAgrhV0HOYzXXAVoTr2yaBTMnB331Z
RwOmINh7eqTCk/JRZbb6vfZOhZRAVAe9AoRLoG8aKwmeoLGwlu0UuFx6z3E+6bmA
fSNa8Lx02GEoCdPLw9IRKUFq/SgBpQUKm44H1fDwTjH2CMM0N4p0mL/6wXnNeHvt
C40MmKZ0RcVmHE5wBwIDAQABo2MwYTAdBgNVHQ4EFgQUjvEE541toZcwtXQlZlcB
YOBRTnowHwYDVR0jBBgwFoAUjvEE541toZcwtXQlZlcBYOBRTnowDwYDVR0TAQH/
BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAYYwDQYJKoZIhvcNAQELBQADggEBACD5IcGP
XKvS9qg0CgEQPFqYavt5c7P+0xxFgiZe+xoG8fUw58yNeK2APtgGPRpxEOGfAlNx
z9HDt4gcyHEE00B3qAVDm49pqNxioFWzNqU2LGfM/HL1QmN6urR7hCOkVCJddvOc
FhFX4nZDuRfaBboDvS5HlK3Pzxddp9hvrJi2bemr8HLqYc3HzmVckgPGSLML6t+h
4LRCXSlQsDgQ1LZ4KHsl4cq7K51N6FOXQBLB5q4lMKhs0VUhCT8Pdsj12+84laCV
c22q6p2mdT9SaernCSRnWazXWisgpjv3H7Ex4S1DCYjJIwn3PUToGFv1r8YRN2/S
O19yVSxxCIf64Sg=
-----END CERTIFICATE-----`;

/** Raices publicas de Supabase en PEM, juntas (la forma en que las aceptan `tls` y `pg`). */
export const SUPABASE_ROOT_CAS = `${SUPABASE_ROOT_2021}\n${SUPABASE_ROOT_2025}\n`;

/** `true` si el anfitrion es de Supabase (`*.supabase.com`, `*.supabase.co`). */
export function esAnfitrionSupabase(host: string | null | undefined): boolean {
  return /(^|\.)supabase\.(com|co)$/.test((host ?? "").trim().toLowerCase().replace(/\.$/, ""));
}

/** Parametros de la URL que en el driver mandan sobre la opcion `ssl`: con ellos puestos, la comprobacion quedaria apagada en silencio. */
const PARAMETROS_TLS = new Set(["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey", "sslnegotiation", "uselibpqcompat"]);

/** Parte la cadena sin reescribir usuario ni contraseña (una contraseña puede traer signos que `URL` cambiaria). */
function partir(connectionString: string): { base: string; consulta: string } {
  const arroba = connectionString.lastIndexOf("@");
  const q = connectionString.indexOf("?", arroba + 1);
  return q < 0 ? { base: connectionString, consulta: "" } : { base: connectionString.slice(0, q), consulta: connectionString.slice(q + 1) };
}

/** Anfitrion al que de verdad se conecta el driver: `?host=` manda sobre el de la URL. */
export function anfitrionDeConexion(connectionString: string): string {
  const { base, consulta } = partir(connectionString);
  const porConsulta = new URLSearchParams(consulta).get("host");
  if (porConsulta) return porConsulta;
  const autoridad = base.replace(/^[a-z]+:\/\//i, "").replace(/^.*@/s, "");
  return (autoridad.match(/^(\[[^\]]*\]|[^:/]*)/)?.[1] ?? "").replace(/^\[|\]$/g, "");
}

export interface OpcionesTls {
  readonly connectionString?: string;
  readonly host?: string;
  /** Certificado(s) PEM que sustituyen a los de fabrica. */
  readonly sslCa?: string;
  /** Interruptor de emergencia: cifra sin comprobar al servidor. */
  readonly sinVerificar?: boolean;
}

export interface TlsResuelto {
  readonly connectionString?: string;
  readonly ssl: { readonly ca?: string; readonly rejectUnauthorized: boolean };
}

/**
 * Regla unica de TLS:
 *  - con `sslCa`, o si el anfitrion es de Supabase: se comprueban la cadena y el nombre, y los parametros TLS de la URL se quitan para que mande esto;
 *  - cualquier otro anfitrion (otro proveedor, tunel, esta maquina): cifrado sin comprobar, y la URL queda como vino. Para comprobarlo, su `sslCa`.
 */
export function resolverTls(o: OpcionesTls): TlsResuelto {
  if (o.sslCa !== undefined && !/-----BEGIN CERTIFICATE-----/.test(o.sslCa)) throw new Error("sslCa no es un certificado PEM.");
  const conectar = (cadena: string | undefined) => (cadena === undefined ? {} : { connectionString: cadena });
  const supabase = esAnfitrionSupabase(o.connectionString !== undefined ? anfitrionDeConexion(o.connectionString) : o.host);
  const ca = o.sslCa ?? (supabase ? SUPABASE_ROOT_CAS : undefined);
  if (ca === undefined) return { ...conectar(o.connectionString), ssl: { rejectUnauthorized: false } };
  let cadena = o.connectionString;
  if (cadena !== undefined) {
    const { base, consulta } = partir(cadena);
    const resto = consulta.split("&").filter((p) => p !== "" && !PARAMETROS_TLS.has(p.split("=")[0]!.toLowerCase()));
    cadena = resto.length ? `${base}?${resto.join("&")}` : base;
  }
  return { ...conectar(cadena), ssl: o.sinVerificar ? { rejectUnauthorized: false } : { ca, rejectUnauthorized: true } };
}
