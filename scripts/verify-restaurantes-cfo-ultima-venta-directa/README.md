# verify-restaurantes-cfo-ultima-venta-directa

Prueba, en un PostgreSQL local, que la migración 204 (`cfo_cobertura`) toma el primer y el último día de la venta directa: un pedido de Rappi más reciente no los
mueve, una sucursal solo de plataforma responde sin fechas, y ni otra organización ni un visitante pueden leerla.

```bash
scripts/verify-restaurantes-cfo-ultima-venta-directa/run.sh
```
