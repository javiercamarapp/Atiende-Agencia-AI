# verify-restaurantes-velocidad

Prueba, en un PostgreSQL local, que las migraciones 224, 225 y 226 responden lo mismo que las reglas que reemplazan:

- Las reglas de `cfo_renglones` escritas dentro de las consultas contra la función original, con renglones bien y mal formados, y que las cuatro copias sean idénticas.
- `cfo_cortesias` y `cfo_ventas_hora` contra las mismas cifras sacadas de `cfo_pedidos_base`.
- `cfo_cobertura` contra el mínimo y el máximo de todos los pedidos.
- `agente_propuestas_detectar`: las cinco propuestas esperadas, sin repetir al correr otra vez.
- Permisos (usuario ajeno, `anon`, sesión de usuario en una función de sistema) y uso de los índices nuevos.

```bash
scripts/verify-restaurantes-velocidad/run.sh
```
