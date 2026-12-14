// Operación: salud operativa (crons y colas), interruptores de plataforma e integraciones en una sola pagina con pestanas. Cada pestana
// monta la pantalla existente; los interruptores conservan su confirmacion con motivo, MFA y bitacora.
import { useT } from "@atiende/ui";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { PaginaConPestanas } from "../components/PaginaConPestanas.tsx";
import { SuperAdminIntegracionesPage } from "./Integraciones.tsx";
import { SuperAdminInterruptoresPage } from "./Interruptores.tsx";
import { SuperAdminSaludPage } from "./Salud.tsx";

export function SuperAdminOperacionPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminPaginas);
  const props = { apiBaseUrl, token, incrustada: true } as const;
  return (
    <PaginaConPestanas
      titulo={t("superadmin.paginas.operacion.titulo")}
      descripcion={t("superadmin.paginas.operacion.descripcion")}
      cabecera={<p className="text-sm text-muted-foreground">{t("superadmin.paginas.operacion.webhooksMeta")}</p>}
      pestanas={[
        { valor: "salud", etiqueta: t("superadmin.paginas.operacion.tab.salud"), contenido: <SuperAdminSaludPage {...props} /> },
        { valor: "interruptores", etiqueta: t("superadmin.paginas.operacion.tab.interruptores"), contenido: <SuperAdminInterruptoresPage {...props} /> },
        { valor: "integraciones", etiqueta: t("superadmin.paginas.operacion.tab.integraciones"), contenido: <SuperAdminIntegracionesPage {...props} /> },
      ]}
    />
  );
}
