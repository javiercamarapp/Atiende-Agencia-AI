// Privacidad: solicitudes ARCO, avisos por cuenta, contactos que no se deben contactar y borrados por antiguedad, en una sola fila de
// pestanas. Cada pestana monta la pantalla existente; agregar un "no contactar" conserva su confirmacion y su bitacora.
import { useT } from "@atiende/ui";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { PaginaConPestanas } from "../components/PaginaConPestanas.tsx";
import { SuperAdminPrivacidadPage } from "./Privacidad.tsx";
import { SuperAdminSupresionPage } from "./Supresion.tsx";

export function SuperAdminPrivacidadPestanasPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminPaginas);
  const props = { apiBaseUrl, token } as const;
  return (
    <PaginaConPestanas
      titulo={t("superadmin.paginas.privacidad.titulo")}
      descripcion={t("superadmin.paginas.privacidad.descripcion")}
      pestanas={[
        { valor: "arco", etiqueta: t("superadmin.paginas.privacidad.tab.arco"), contenido: <SuperAdminPrivacidadPage {...props} seccion="arco" /> },
        { valor: "cuentas", etiqueta: t("superadmin.paginas.privacidad.tab.cuentas"), contenido: <SuperAdminPrivacidadPage {...props} seccion="cuentas" /> },
        { valor: "supresion", etiqueta: t("superadmin.paginas.privacidad.tab.supresion"), contenido: <SuperAdminSupresionPage {...props} incrustada /> },
        { valor: "purgas", etiqueta: t("superadmin.paginas.privacidad.tab.purgas"), contenido: <SuperAdminPrivacidadPage {...props} seccion="purgas" /> },
      ]}
    />
  );
}
