// Agentes: el Panel de agentes, la ficha del agente de WhatsApp y voz y Model Ops en una sola pagina con pestanas. Cada pestana monta la
// pantalla existente sin duplicar su logica; los interruptores por agente siguen pidiendo motivo y MFA.
import { useT } from "@atiende/ui";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { PaginaConPestanas } from "../components/PaginaConPestanas.tsx";
import { SuperAdminAgenteWhatsappPage } from "./AgenteFicha.tsx";
import { SuperAdminAgentesPage } from "./Agentes.tsx";
import { SuperAdminModelOpsPage } from "./ModelOps.tsx";

export function SuperAdminAgentesPestanasPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminPaginas);
  return (
    <PaginaConPestanas
      titulo={t("superadmin.paginas.agentes.titulo")}
      descripcion={t("superadmin.paginas.agentes.descripcion")}
      pestanas={[
        { valor: "panel", etiqueta: t("superadmin.paginas.agentes.tab.panel"), contenido: <SuperAdminAgentesPage apiBaseUrl={apiBaseUrl} token={token} incrustada /> },
        { valor: "whatsapp", etiqueta: t("superadmin.paginas.agentes.tab.whatsapp"), contenido: <SuperAdminAgenteWhatsappPage apiBaseUrl={apiBaseUrl} token={token} incrustada /> },
        { valor: "modelos", etiqueta: t("superadmin.paginas.agentes.tab.modelos"), contenido: <SuperAdminModelOpsPage apiBaseUrl={apiBaseUrl} token={token} incrustada /> },
      ]}
    />
  );
}
