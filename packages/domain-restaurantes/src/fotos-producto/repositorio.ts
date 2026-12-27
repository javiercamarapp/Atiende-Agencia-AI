// Fotos de platillos (migracion 223). Contra una base sin la 223 cada lectura o escritura responde `disponible: false`, sin tumbar la transaccion del request.
import type { TenantDbSession } from "@atiende/core-tenancy";
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TipoFoto } from "./imagen.ts";

export const RUTA_FOTO_PRODUCTO = "/v1/restaurantes/fotos-producto/";

export type ResultadoFoto = { readonly disponible: false } | { readonly disponible: true; readonly url: string } | { readonly disponible: true; readonly url: null; readonly rechazo: "sin_acceso" | "no_encontrado" | "demasiadas" };

export interface FotosProductoRepository {
  /** ¿Esta base ya puede guardar fotos? */
  listo(): Promise<boolean>;
  guardar(organizationId: string, productId: string, foto: { readonly tipo: TipoFoto; readonly lado: number; readonly bytes: Uint8Array }): Promise<ResultadoFoto>;
  /** Solo la foto vigente de un platillo; `null` si no existe, ya se cambio o la base no tiene la 223. */
  leer(id: string): Promise<{ readonly tipo: string; readonly bytes: Uint8Array } | null>;
}

const codigo = (err: unknown): string | undefined => (err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : undefined);
const RECHAZO: Readonly<Record<string, "sin_acceso" | "no_encontrado" | "demasiadas">> = { "42501": "sin_acceso", P0002: "no_encontrado", "54000": "demasiadas" };

export class PostgresFotosProductoRepository implements FotosProductoRepository {
  constructor(private readonly db: TenantDbSession) {}

  private tolerante<T>(primary: () => Promise<T>, respaldo: T): Promise<T> {
    return runWithSavepointFallback({ session: this.db, primary, isRecoverable: isMigrationPendingError, fallback: async () => respaldo });
  }

  listo(): Promise<boolean> {
    return this.tolerante(async () => {
      const { rows } = await this.db.query<{ listo: boolean }>("select restaurantes.fotos_producto_listo() as listo;", []);
      return rows[0]?.listo === true;
    }, false);
  }

  guardar(organizationId: string, productId: string, foto: { readonly tipo: TipoFoto; readonly lado: number; readonly bytes: Uint8Array }): Promise<ResultadoFoto> {
    return runWithSavepointFallback<ResultadoFoto>({
      session: this.db,
      primary: async () => {
        const { rows } = await this.db.query<{ url: string }>("select restaurantes.guardar_foto_producto($1::uuid, $2::uuid, $3, $4::integer, $5) as url;", [
          organizationId, productId, foto.tipo, foto.lado, Buffer.from(foto.bytes).toString("base64"),
        ]);
        return { disponible: true, url: rows[0]!.url };
      },
      isRecoverable: (err) => isMigrationPendingError(err) || (codigo(err) ?? "") in RECHAZO,
      fallback: async (err) => {
        const rechazo = RECHAZO[codigo(err) ?? ""];
        return rechazo ? { disponible: true, url: null, rechazo } : { disponible: false };
      },
    });
  }

  leer(id: string): Promise<{ readonly tipo: string; readonly bytes: Uint8Array } | null> {
    return this.tolerante<{ tipo: string; bytes: Uint8Array } | null>(async () => {
      const { rows } = await this.db.query<{ content_type: string; content_base64: string }>("select content_type, content_base64 from restaurantes.foto_producto_publica($1::uuid);", [id]);
      const fila = rows[0];
      return fila ? { tipo: fila.content_type, bytes: new Uint8Array(Buffer.from(fila.content_base64, "base64")) } : null;
    }, null);
  }
}
