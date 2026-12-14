// Privacidad: las solicitudes ARCO (con avisos vigentes y purgas por retencion) y la supresion de contactos en una sola pagina con
// pestanas. Cada pestana monta la pantalla existente; agregar un "no contactar" conserva su confirmacion y su bitacora.
import { useT } from "@atiende/ui";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { PaginaConPestanas } from "../components/PaginaConPestanas.tsx";
import { SuperAdminPrivacidadPage } from "./Privacidad.tsx";
import { SuperAdminSupresionPage } from "./Supresion.tsx";

export function SuperAdminPrivacidadPestanasPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminPaginas);
  const props = { apiBaseUrl, token, incrustada: true } as const;
  return (
    <PaginaConPestanas
      titulo={t("superadmin.paginas.privacidad.titulo")}
      descripcion={t("superadmin.paginas.privacidad.descripcion")}
      pestanas={[
        { valor: "arco", etiqueta: t("superadmin.paginas.privacidad.tab.arco"), contenido: <SuperAdminPrivacidadPage {...props} /> },
        { valor: "supresion", etiqueta: t("superadmin.paginas.privacidad.tab.supresion"), contenido: <SuperAdminSupresionPage {...props} /> },
      ]}
    />
  );
}
