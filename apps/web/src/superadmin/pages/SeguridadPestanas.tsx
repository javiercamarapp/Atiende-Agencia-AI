// Seguridad: MFA de los superadmins con la bitacora de acciones de seguridad, y la auditoria de accesos denegados, en una sola
// pagina con pestanas. Cada pestana monta la pantalla existente.
import { useT } from "@atiende/ui";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { PaginaConPestanas } from "../components/PaginaConPestanas.tsx";
import { SuperAdminAuthzAuditoriaPage } from "./AuthzAuditoria.tsx";
import { SuperAdminSeguridadPage } from "./Seguridad.tsx";

export function SuperAdminSeguridadPestanasPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminPaginas);
  const props = { apiBaseUrl, token, incrustada: true } as const;
  return (
    <PaginaConPestanas
      titulo={t("superadmin.paginas.seguridad.titulo")}
      descripcion={t("superadmin.paginas.seguridad.descripcion")}
      pestanas={[
        { valor: "mfa", etiqueta: t("superadmin.paginas.seguridad.tab.mfa"), contenido: <SuperAdminSeguridadPage {...props} /> },
        { valor: "denegaciones", etiqueta: t("superadmin.paginas.seguridad.tab.denegaciones"), contenido: <SuperAdminAuthzAuditoriaPage {...props} /> },
      ]}
    />
  );
}
