import type { Ruta } from "../tipos.ts";
import { rutasComunes } from "./comun.ts";
import { rutasCuenta } from "./cuenta.ts";
import { rutasCuentasGrandes } from "./cuentas-grandes.ts";
import { rutasRestaurantes } from "./restaurantes.ts";
import { rutasRestaurantesCobro } from "./restaurantes-cobro.ts";
import { rutasOperacionChofer, rutasOperacionTurno } from "./operacion-chofer.ts";
import { rutasOperacionEncargado } from "./operacion-encargado.ts";
import { rutasRestaurantesAgregados } from "./restaurantes-agregados.ts";
import { rutasRestaurantesAlta } from "./restaurantes-alta.ts";
import { rutasRestaurantesAutopiloto } from "./restaurantes-autopiloto.ts";
import { rutasRestaurantesCfo } from "./restaurantes-cfo.ts";
import { rutasRestaurantesCfoB } from "./restaurantes-cfo-b.ts";
import { rutasRestaurantesCfoAnalisis } from "./restaurantes-cfo-analisis.ts";
import { rutasRestaurantesPanel } from "./restaurantes-panel.ts";
import { rutasRestaurantesQaR2 } from "./restaurantes-qa-r2.ts";
import { rutasRestaurantesQa5 } from "./restaurantes-qa5.ts";
import { rutasRestaurantesMapas } from "./restaurantes-mapas.ts";
import { rutasRestaurantesReportesOps } from "./restaurantes-reportes-ops.ts";
import { rutasRestaurantesCobrosPropuestas } from "./restaurantes-cobros-propuestas.ts";
import { rutasSuperadmin } from "./superadmin.ts";
import { rutasSuperadminQa5 } from "./superadmin-qa5.ts";
import { rutasRestaurantesReparto } from "./restaurantes-reparto.ts";
import { rutasRestaurantesEnvio } from "./restaurantes-envio.ts";
import { rutasSeguimiento } from "./seguimiento.ts";

// Indice de fixtures. Una ruta que no aparezca aqui responde 404 honesto (`mock_sin_fixture`) y queda
// marcada `sinFixture` en el registro de peticiones: es el listado de pendientes de cobertura, no un error de la SPA.
export const todasLasRutas: readonly Ruta[] = [...rutasCuentasGrandes, ...rutasComunes, ...rutasCuenta, ...rutasRestaurantesCobro, ...rutasRestaurantes, ...rutasRestaurantesAutopiloto, ...rutasRestaurantesCfo, ...rutasRestaurantesCfoB, ...rutasRestaurantesCfoAnalisis, ...rutasOperacionEncargado, ...rutasRestaurantesAgregados, ...rutasOperacionChofer, ...rutasOperacionTurno, ...rutasRestaurantesPanel, ...rutasRestaurantesAlta, ...rutasRestaurantesQaR2, ...rutasRestaurantesQa5, ...rutasRestaurantesMapas, ...rutasRestaurantesReportesOps, ...rutasRestaurantesCobrosPropuestas, ...rutasRestaurantesReparto, ...rutasRestaurantesEnvio, ...rutasSeguimiento, ...rutasSuperadmin, ...rutasSuperadminQa5];
