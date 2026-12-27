export { cn } from "./lib/utils.js";
export { useAnchoMedido } from "./lib/ancho-medido.js";
export { GRAFICA_TEMA, duracionEntradaGrafica } from "./lib/graficas-tema.js";
export { formatMoney } from "./lib/formatMoney.js";
export { conPct, horaReloj } from "./lib/formato-preset.js";
export { Cifra, CifraTexto, type CifraProps, type CifraTextoProps, type CifraTamano } from "./components/Cifra.js";
export { CIFRA_CONTEO_MS, SIN_CIFRA, curvaRovaq, formatearCifra, partesCifra, partirTextoCifra, type CifraLocale, type CifraVariante, type OpcionesCifra, type PartesCifra } from "./lib/cifra.js";
export { contraste, luminancia, parseHsl, type Hsl } from "./lib/contraste.js";

// Ticket de cocina imprimible (restaurantes, PM PR-7).
export {
  construirTicketCocina,
  escaparHtml,
  folioTicket,
  imprimirTicketsCocina,
  limpiarTexto,
  renderDocumentoTicketsCocina,
  renderTicketCocinaHtml,
  separarNotas,
  TICKET_COCINA_CSS,
  TICKET_COCINA_CSS_DOCUMENTO,
  type OpcionesTicketCocina,
  type TicketCanal,
  type TicketCocina,
  type TicketCocinaLinea,
  type TicketPedidoFuente,
  type TicketPedidoItem,
} from "./lib/ticketCocina.js";
export { pedidosPorImprimir, type PedidoParaCola } from "./lib/colaImpresionCocina.js";
export { TicketCocinaDialog, TicketCocinaVista, type TicketCocinaDialogProps, type TicketCocinaVistaProps } from "./components/TicketCocinaDialog.js";

export { GoogleIcon } from "./components/GoogleIcon.js";
// LogoMarca y PENDIENTES_MARCA NO se reexportan aqui (un export estatico anularia el import dinamico de LogoMarcaDiferido):
// usa `@atiende/ui/logo-marca` y `@atiende/ui/logos-marca`. Solo tipos (se borran al compilar).
export type { LogoMarcaClave, LogoMarcaTamano, LogoMarcaVariante } from "./components/LogoMarca.js";
export { LogoMarcaDiferido } from "./components/LogoMarcaDiferido.js";
export { AtiendeMark, AtiendeWordmark } from "./components/AtiendeLogo.js";
export { SelectorIdioma } from "./components/SelectorIdioma.js";
export { CapaArranque } from "./components/CapaArranque.js";
export {
  ARRANQUE_ESTABLE_MS,
  ARRANQUE_FUNDIDO_MS,
  ARRANQUE_MINIMO_MS,
  ARRANQUE_NAVEGACION_MS,
  ARRANQUE_RETARDO_MS,
  ARRANQUE_TOPE_MS,
  gobernarArranque,
  hayCargaPendiente,
} from "./lib/arranque.js";
export { CLAVE_IDIOMA, IDIOMAS, IDIOMA_CAMBIO_EVENTO, guardarIdioma, leerIdioma, type Idioma } from "./lib/idioma.js";
export { StatCard, TrendStatCard, type StatCardSello, type StatCardVariante } from "./components/StatCard.js";
export { EstadoVacio, VarianteEstadoVacioProvider } from "./components/EstadoVacio.js";
// «El pase» (27-dic-2026): piezas compartidas por las páginas.
export { IMAGENES_PASE, ImagenPase, type NombreImagenPase } from "./components/ImagenPase.js";
export { EscenaPase } from "./components/EscenaPase.js";
export { useEntradaUnica } from "./lib/entrada-unica.js";
export { CeldaConBarra } from "./components/CeldaConBarra.js";
export { FilasEje, type FilaEje, type FilasEjeProps } from "./components/FilasEje.js";
export { RielPedido, type HitoPedido } from "./components/RielPedido.js";
export { Plegado, type PlegadoProps } from "./components/Plegado.js";
export { TarjetaDecision, type AccionDecision, type TarjetaDecisionProps } from "./components/TarjetaDecision.js";
export { BarraGuardar, type BarraGuardarProps } from "./components/BarraGuardar.js";
export { ListaPorDia, type ListaPorDiaProps } from "./components/ListaPorDia.js";
export { FotoPlatillo, iconoDePlatillo, type FotoPlatilloProps } from "./components/FotoPlatillo.js";
export { EncuadreFoto } from "./components/EncuadreFoto.js";
export { MotoCarga } from "./components/MotoCarga.js";
export { ComandaPapel, type ComandaPapelProps, type RenglonComanda } from "./components/ComandaPapel.js";
export { EstadoError } from "./components/EstadoError.js";
export { EstadoCargando, type EstadoCargandoVariante } from "./components/EstadoCargando.js";
export { CargandoLogo, type CargandoLogoTamano } from "./components/CargandoLogo.js";
export { IconoDeCarga, RegionCargando } from "./components/CargandoDelegado.js";
export {
  CARGA_PERMANENCIA_MS,
  CARGA_RETARDO_MS,
  CARGA_TOPE_MS,
  useCargaRetenida,
  type CargaTamano,
} from "./lib/carga-coordinador.js";
export { ConfirmDialog, validarCampoConfirm, type ConfirmCampo, type ConfirmDialogProps, type ConfirmTono } from "./components/ConfirmDialog.js";
export { useConfirm, type OpcionesConfirmar, type OpcionesPedirTexto, type UseConfirm } from "./components/useConfirm.js";
export { FormDialog, type FormDialogPaso, type FormDialogProps } from "./components/FormDialog.js";
export { FormDialogElegante, type FormDialogEleganteProps } from "./components/FormDialogElegante.js";
export {
  DataTable,
  ordenarFilas,
  type DataTableColumna,
  type DataTableDireccion,
  type DataTableEstado,
  type DataTableOrden,
  type DataTableProps,
  type DataTableValorOrden,
} from "./components/DataTable.js";
export { PageHeader, GrupoNavContext, type PageHeaderAtras, type PageHeaderMiga, type PageHeaderProps } from "./components/PageHeader.js";
export { AvisoPagina, RanuraAvisosPagina } from "./components/AvisoPagina.js";
export { PageContainer, type PageContainerProps } from "./components/PageContainer.js";
export { Callout, CALLOUT_TONES, type CalloutProps, type CalloutTone } from "./components/Callout.js";
export type { BottomNavItem, CampanaMovilProps, PestanaNav, SidebarItem, SidebarSection, SidebarPiePildora, SidebarUser } from "./components/navegacion/tipos.js";
export { PestanasNav, PestanasNavContext } from "./components/navegacion/pestanas.js";
export * from "./components/piezas.js";
export { Anillo, Barras, BarrasH, Globo, Leyenda, Linea, Periodos, Progreso, type RotuloLinea, type PanelPeriodo, type ParteDona } from "./components/graficas-dibujo.js";
export {
  VerticalShell,
  VerticalShellEstado,
  useTituloBarra,
  useBarraDeConsola,
  useMarcoShell,
  VerticalNoEncontrado,
  RutaBoundary,
  construirMigas,
  VERTICAL_SHELL_MAIN_ID,
  type VerticalMiga,
  type VerticalNoEncontradoProps,
  type VerticalShellEstadoProps,
  type VerticalShellProps,
  useAtajoBuscar,
  type AccionRiel,
  type MedidorRiel,
} from "./components/VerticalShell.js";
export {
  ChatDatosDialog,
  formatChatCell,
  type ChatDatosDialogProps,
  type ChatDatosMensaje,
  type ChatDatosBloque,
  type ChatDatosColumna,
  type ChatDatosFuente,
  type ChatDatosCell,
  type ChatDatosSinIa,
  type ChatDatosOpcionSinIa,
} from "./components/ChatDatosDialog.js";
export * from "./components/copiloto/index.js";
export { NotificationBell, type NotificationBellProps } from "./components/NotificationBell.js";
export { CentroNotificaciones, type CentroNotificacionesProps, type CentroNotificacionItem, type CentroSeveridad } from "./components/CentroNotificaciones.js";

export { Button, buttonVariants, TEXTO_GUARDANDO, type ButtonProps } from "./components/ui/button.js";
export type { CardProps, CardTono, CardVariante } from "./components/ui/card.js";
export { Panel, Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent } from "./components/ui/card.js";
export { Badge, badgeVariants, type BadgeProps } from "./components/ui/badge.js";
export { StatusBadge, STATUS_TONES, statusTone, type StatusBadgeProps, type StatusTone } from "./components/ui/status-badge.js";
export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
} from "./components/ui/table.js";
export { Input } from "./components/ui/input.js";
export { Textarea, type TextareaProps } from "./components/ui/textarea.js";
export { NativeSelect, nativeSelectVariants, type NativeSelectProps } from "./components/ui/native-select.js";
export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
  Selector,
  valorComoTexto,
  type SelectorProps,
  type SelectTriggerProps,
} from "./components/ui/select.js";
export { TAMANOS_MODAL, CHIP_ICONO_MODAL, SUPERFICIE_FLOTANTE, type TamanoModal } from "./components/ui/superficies.js";
export { SelectorSucursal, type SelectorSucursalProps, type SelectorSucursalOpcion } from "./components/SelectorSucursal.js";
export { Checkbox, type CheckboxProps } from "./components/ui/checkbox.js";
export { Switch, type SwitchProps } from "./components/ui/switch.js";
export { FormField, type FormFieldControlProps, type FormFieldProps } from "./components/ui/form-field.js";
export { Label } from "./components/ui/label.js";
export { Separator } from "./components/ui/separator.js";
export { Tabs, TabsList, TabsTrigger, TabsContent, type TabsVariante } from "./components/ui/tabs.js";
export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "./components/ui/tooltip.js";
export { Skeleton } from "./components/ui/skeleton.js";
export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "./components/ui/dialog.js";
export {
  AlertDialog,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "./components/ui/alert-dialog.js";
export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetOverlay,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
} from "./components/ui/sheet.js";
export { Popover, PopoverTrigger, PopoverAnchor, PopoverClose, PopoverContent } from "./components/ui/popover.js";
export {
  Drawer,
  Modal,
  ANCHOS_SUPERPOSICION,
  HOJA_UMBRAL_CIERRE_PX,
  tamanoDrawerPara,
  type DrawerProps,
  type ModalProps,
  type TamanoDrawer,
  type TamanoModalPanel,
} from "./components/ui/drawer.js";
export { Avatar, AvatarImage, AvatarFallback } from "./components/ui/avatar.js";
export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
} from "./components/ui/dropdown-menu.js";
export { Toaster, toast, notify, DURACION_NOTIFY_MS, TOASTS_VISIBLES, type NotifyDeshacer, type NotifyOpciones } from "./components/ui/sonner.js";

// Seguimiento de solicitudes de derechos ARCO (citas, C-02).
export {
  SolicitudesArcoPanel,
  SOLICITUD_ARCO_DERECHO_LABEL,
  SOLICITUD_ARCO_ESTADO_LABEL,
  accionesDisponibles,
  type SolicitudArcoAccion,
  type SolicitudArcoDerecho,
  type SolicitudArcoEstado,
  type SolicitudArcoPlazo,
  type SolicitudArcoVista,
  type SolicitudesArcoPanelProps,
} from "./components/privacidad/SolicitudesArcoPanel.js";

// Experiencia de voz (orbe, transcripción, vista previa de llamada) -- contrato
// neutro de proveedor en components/voz/tipos.ts.
export {
  ESTADO_SESION_INICIAL,
  MODOS_ORB,
  sesionActiva,
  type ErrorSesionVoz,
  type LineaTranscripcion,
  type ModoOrb,
  type OpcionesIniciarSesionVoz,
  type VoiceSessionController,
  type VoiceSessionState,
} from "./components/voz/tipos.js";
export {
  crearMedidorVolumen,
  limitar01,
  medirStream,
  nivelDesdeMuestras,
  suavizarConAtaque,
  suavizarVolumen,
  type AnalizadorMinimo,
  type MedidorDeStream,
  type MedidorVolumen,
} from "./components/voz/medidor-volumen.js";
export { CampoPixeles } from "./components/voz/CampoPixeles.js";
export { TextoEscribiendose } from "./components/voz/TextoEscribiendose.js";
export { ETIQUETA_MODO_ORB, OrbeAgente, volumenObjetivo, type OrbeAgenteProps } from "./components/voz/OrbeAgente.js";
export { TranscripcionEnVivo, type TranscripcionEnVivoProps } from "./components/voz/TranscripcionEnVivo.js";
export { VistaPreviaLlamada, type VistaPreviaLlamadaProps } from "./components/voz/VistaPreviaLlamada.js";
export * from "./components/resumen-piezas.js";
export * from "./components/consola-kit.js";
export * from "./components/graficas-cfo.js";
// i18n ES/EN: proveedor, `t()` con claves tipadas, plurales y formato es-MX / en-US. La preferencia vive en lib/idioma.
export * from "./i18n/index.js";
// Rediseño estilo Skipper (14-dic-2026): navegacion superior por grupos, riel de acciones rapidas y buscador Ctrl K.
export { LogoNegocio, MarcaNegocio, inicialDe, type MarcaNegocioProps } from "./components/navegacion/MarcaNegocio.js";
export {
  BuscadorGlobal,
  filtrarPantallas,
  sinAcentos,
  BUSCAR_ESPERA_MS,
  BUSCAR_MINIMO,
  type BuscadorGlobalProps,
  type DestinoBusqueda,
  type GrupoRemoto,
  type RespuestaBusquedaRemota,
  type ResultadoBusqueda,
} from "./components/navegacion/BuscadorGlobal.js";
export { moverFocoConFlechas } from "./components/navegacion/foco.js";
export { BarraEnVivo, type BarraEnVivoProps, type CifraEnVivo } from "./components/vivo/BarraEnVivo.js";
