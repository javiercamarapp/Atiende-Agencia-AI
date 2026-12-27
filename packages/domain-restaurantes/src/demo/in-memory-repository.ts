import { DEMO_PHONE_PREFIX_WIDGET, demoPhone } from "./types.ts";
import type { DemoOrganizationInfo, DemoRepository } from "./types.ts";

/** Doble en memoria real (misma semantica que la tabla `restaurantes.demo_organization`): solo las organizaciones
 * marcadas explicitamente son demo. */
export class InMemoryDemoRepository implements DemoRepository {
  private readonly marks = new Map<string, DemoOrganizationInfo>();

  markDemo(organizationId: string, options: { readonly seedVersion?: string; readonly activo?: boolean } = {}): void {
    this.marks.set(organizationId, { organizationId, seedVersion: options.seedVersion ?? "test", activo: options.activo ?? true });
  }

  private readonly telefonos = new Map<string, string>();

  async telefonoDeSesion(organizationId: string, sesionHash: string): Promise<string> {
    const llave = `${organizationId}:${sesionHash}`;
    const telefono = this.telefonos.get(llave) ?? demoPhone(DEMO_PHONE_PREFIX_WIDGET, this.telefonos.size + 1);
    this.telefonos.set(llave, telefono);
    return telefono;
  }

  async findDemoOrganization(organizationId: string): Promise<DemoOrganizationInfo | null> {
    return this.marks.get(organizationId) ?? null;
  }
}
