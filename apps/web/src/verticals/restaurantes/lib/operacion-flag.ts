// Interruptor del panel del operador (Cola, Nuevo pedido, Viajes, Turno). Encendido desde que las 14 rutas del contrato tienen logica real y pruebas contra
// Postgres. Una base sin las migraciones 090-092 y 198 muestra «no disponible aun» en cada pantalla. En `false` las pantallas salen del menu.
export const OPERACION_PANEL_ACTIVO = true;
