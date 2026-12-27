# verify-restaurantes-zona-horaria

Prueba, en un PostgreSQL local, que la migración 203 (`voz_zona_horaria` y `cfo_zonas` sin recorrer `pg_timezone_names`) responde lo mismo que las
funciones que reemplaza: todas las zonas del catálogo, la nula, la vacía, las inexistentes y las mal escritas, con el corte del día de negocio. También
comprueba que una zona de México ya no recorre el catálogo y que nadie puede ejecutar las funciones directamente.

```bash
scripts/verify-restaurantes-zona-horaria/run.sh
```
