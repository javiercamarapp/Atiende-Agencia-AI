// Trabajo que no debe notarse en la respuesta: si una cuenta existe se escribe un token y se manda un correo, y ese tiempo de mas la delataria.
import { waitUntilDeVercel } from "./en-segundo-plano.ts";

/**
 * Entrega `tarea` a la plataforma para que siga despues de responder. Sin quien la sostenga (local, tests) se espera aqui: soltarla la perderia.
 * Nunca rechaza; la tarea registra sus propios fallos.
 */
export async function trasResponder(tarea: () => Promise<unknown>, sostener?: (p: Promise<unknown>) => void): Promise<void> {
  const segura = Promise.resolve().then(tarea).catch(() => undefined);
  const entregar = sostener ?? waitUntilDeVercel();
  if (entregar) entregar(segura);
  else await segura;
}
