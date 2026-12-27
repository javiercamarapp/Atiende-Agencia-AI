// Port literal de restaurantes/supabase/functions/_shared/create-order-core.ts
// (normalizePhone/canonicalizeMexicanPhone) — cero cambios de comportamiento. El
// mismo cliente real llega con el teléfono en formatos distintos según el canal
// (ElevenLabs transcribe la voz, Meta manda el wa_id sin "+", el checkout web manda
// lo que el cliente haya tecleado); sin normalizar, el MISMO cliente aparecía como
// "nuevo" cada vez que el formato variaba, perdiendo tier VIP/direcciones/historial
// (bug real confirmado 3-sep-2026).

/**
 * Clave de identidad de un teléfono. México conserva la de siempre: los 10 dígitos nacionales (absorbe "+", espacios, guiones, "52"/"521" y los prefijos de
 * marcación 01/044/045). Un número de otro país usa el internacional completo con "+", así que nunca coincide con el de un cliente mexicano aunque terminen
 * igual. Con menos de 7 dígitos se usa el texto original completo: un fragmento no debe volverse la clave de varios clientes distintos (bug real confirmado
 * 3-sep-2026). Misma regla en SQL: `restaurantes.clave_telefono` (migración 207); cambia las dos juntas.
 */
export function normalizePhone(phone: string): string {
  const digitos = phone.replace(/\D/g, "");
  if (digitos.length < 7) return phone.trim();
  const mexicano = canonicalizeMexicanPhone(phone);
  if (mexicano) return mexicano;
  if (/^\s*00/.test(phone) && digitos.length > 10) return `+${digitos.slice(2)}`;
  if (/^\s*\+/.test(phone)) return `+${digitos}`;
  if (digitos.length < 10) return digitos;
  return digitos.startsWith("0") ? digitos.slice(-10) : `+${digitos}`;
}

/** ¿Los dos números son de la misma persona? Compara la clave de identidad, no la terminación. */
export function mismoTelefono(a: string, b: string): boolean {
  return normalizePhone(a) === normalizePhone(b);
}

/**
 * Valida el número que el agente de voz/WhatsApp entendió antes de buscar o crear.
 * Acepta el número nacional de 10 dígitos y las dos formas reales de México que
 * pueden traer +52/521. No recorta silenciosamente una cantidad arbitraria de
 * dígitos: eso podría asociar el pedido con otra persona.
 */
export function canonicalizeMexicanPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  // Con prefijo internacional el pais tiene que ser 52: varios paises tienen numeros que con todo y prefijo suman 10 digitos. («00» con 10 digitos en total no
  // es un prefijo: es la lada ficticia 000 de la demostracion.)
  const internacional = /^\s*\+/.test(phone);
  if (digits.length === 10) return internacional ? null : digits;
  if (phone.trim().startsWith("00") && digits.startsWith("0052")) return canonicalizeMexicanPhone(`+${digits.slice(2)}`);
  if (digits.length === 12 && digits.startsWith("52")) return digits.slice(2);
  if (digits.length === 13 && digits.startsWith("521")) return digits.slice(3);
  // «+52 044 999 123 4567»: asi quedaron muchos contactos guardados cuando el celular llevaba prefijo de marcacion.
  if (/^52(?:01|04[45])\d{10}$/.test(digits)) return digits.slice(-10);
  return null;
}

/**
 * Destinatario E.164 para la Graph API de WhatsApp a partir del telefono GUARDADO del cliente.
 * `restaurantes.customers`/`orders` guardan la clave de `normalizePhone`: 10 digitos nacionales o, si es de otro pais, el internacional con "+". La
 * Cloud API de Meta exige codigo de pais: un "9991230001" pelon no es un destinatario valido y el aviso
 * de estado del pedido nunca llegaba (el e2e R-23 lo detecto: el simulador lo rechaza). Un numero de 10
 * digitos se asume mexicano (+52, el unico pais de la operacion, igual que `canonicalizeMexicanPhone`);
 * uno que ya trae codigo de pais (11 a 15 digitos) se respeta; cualquier otra cosa devuelve `null`.
 */
export function toWhatsAppRecipient(storedPhone: string): string | null {
  const digits = storedPhone.replace(/\D/g, "");
  if (storedPhone.trim().startsWith("+") && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10) return `+52${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
}

/**
 * Telefono enmascarado para pantallas donde basta reconocerlo (no copiarlo): solo los ultimos 4 digitos
 * ("******1234"). Menos de 4 digitos -> todo enmascarado. Nunca se usa para guardar ni para comparar.
 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "*".repeat(Math.max(digits.length, 4));
  return `${"*".repeat(digits.length - 4)}${digits.slice(-4)}`;
}
