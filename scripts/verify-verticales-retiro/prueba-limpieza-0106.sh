#!/usr/bin/env bash
# Prueba MANUAL, contra un Postgres local efimero (initdb/pg_ctl), de la limpieza de datos de la migracion 0106 y del drop de la 0107
# con datos sembrados ANTES de aplicarlas (el gate generico, run-gate.mjs, aplica todas las migraciones antes de sembrar y no puede
# ejercitarlo). Datos 100 % ficticios.
#
# Que comprueba:
#   1. La 0106 borra propiedades, membresias y snapshots de las 5 organizaciones demo retiradas, deja intactas sus bitacoras
#      inmutables (purge_run_log, impersonation_session, impersonation_audit_log) y la cabeza de la cadena, y las deja 'suspended'.
#   2. No toca nada de las organizaciones de restaurantes (los-taquitos-de-pm, demo-restaurantes).
#   3. La 0106 y la 0107 son idempotentes (una segunda corrida no falla ni cambia nada).
#   4. Tras la 0107 los 4 esquemas ya no existen.
#
# Uso:  scripts/verify-verticales-retiro/prueba-limpieza-0106.sh
set -euo pipefail
for bin in initdb pg_ctl psql; do command -v "$bin" >/dev/null || { echo "falta $bin en PATH" >&2; exit 1; }; done
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
W="$(mktemp -d)"; PORT=55441
trap 'pg_ctl -D "$W/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$W"' EXIT
initdb -D "$W/data" -U postgres --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$W/data" -l "$W/log" -o "-p $PORT -k $W" start >/dev/null
P=(psql -X -q -h "$W" -p "$PORT" -U postgres -v ON_ERROR_STOP=1)
"${P[@]}" -d postgres -c "create database prueba" >/dev/null
P+=(-d prueba)
export PGOPTIONS="-c client_min_messages=warning"
"${P[@]}" -f "$HERE/bootstrap.sql" >/dev/null
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do
  case "$(basename "$f")" in *_0106_limpieza_orgs_demo_retiradas.sql|*_0107_retiro_esquemas_verticales.sql) continue ;; esac
  "${P[@]}" -f "$f" >/dev/null
done

"${P[@]}" <<'SQL' >/dev/null
set session_replication_role = replica; -- solo para sembrar las bitacoras inmutables sin pasar por sus funciones
insert into core.organization (id, vertical, name, slug) values
 ('00000000-0000-0000-0000-00000000aa01', 'hoteles', 'Demo Hoteles', 'demo-hoteles'),
 ('00000000-0000-0000-0000-00000000aa02', 'citas', 'Demo Citas', 'demo-citas'),
 ('00000000-0000-0000-0000-00000000aa03', 'despachos', 'Demo Despachos', 'demo-despachos'),
 ('00000000-0000-0000-0000-00000000aa04', 'licitaciones', 'Demo Licitaciones', 'demo-licitaciones'),
 ('00000000-0000-0000-0000-00000000aa05', 'rentas', 'Demo Rentas', 'demo-rentas'),
 ('00000000-0000-0000-0000-00000000aa06', 'restaurantes', 'Taquitos', 'los-taquitos-de-pm'),
 ('00000000-0000-0000-0000-00000000aa07', 'restaurantes', 'Demo Restaurantes', 'demo-restaurantes');
insert into core.staff_user (id, email, full_name) values ('00000000-0000-0000-0000-00000000bb01', 'prueba-0106@example.com', 'Prueba');
insert into core.property (id, organization_id, vertical, name)
  select ('00000000-0000-0000-0000-0000000cc0' || right(o.id::text, 2))::uuid, o.id, o.vertical, 'P ' || o.slug from core.organization o;
insert into core.membership (user_id, organization_id, platform_role, vertical_role)
  select '00000000-0000-0000-0000-00000000bb01', o.id, 'owner', 'owner' from core.organization o;
insert into core.billing_snapshot_monthly (organization_id, mes, vertical, org_status, sucursales_activas, mrr_razon)
  select o.id, date '2026-11-01', o.vertical, 'active', 1, 'sin_plan' from core.organization o;
insert into core.purge_run_log (organization_id, data_class, status) select o.id, 'x', 'ok' from core.organization o;
insert into core.impersonation_session (actor_user_id, organization_id, reason, expires_at)
  select '00000000-0000-0000-0000-00000000bb01', o.id, 'Revision de soporte de prueba', now() + interval '10 minutes' from core.organization o;
insert into core.impersonation_audit_log (session_id, event_type, actor_user_id, organization_id, seq, hash) overriding system value
  select s.id, 'start', s.actor_user_id, s.organization_id, row_number() over (), 'h' from core.impersonation_session s;
insert into core.impersonation_chain_head (organization_id, hash) select o.id, 'h' from core.organization o;
insert into hoteles.room_type (organization_id, property_id, name) values ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000cc001', 'Doble');
insert into restaurantes.categories (organization_id, name, slug) values ('00000000-0000-0000-0000-00000000aa06', 'Tacos', 'tacos');
set session_replication_role = origin;
SQL

for vez in 1 2; do
  "${P[@]}" -f "$REPO_ROOT/supabase/migrations/20240101001080_0106_limpieza_orgs_demo_retiradas.sql" >/dev/null
done
resultado="$("${P[@]}" -At <<'SQL'
select
  -- retiradas: sin propiedades, membresias ni snapshots; con sus bitacoras y su cabeza de cadena; suspendidas
  (select count(*) from core.property p join core.organization o on o.id = p.organization_id where o.slug like 'demo-%' and o.vertical <> 'restaurantes') = 0
  and (select count(*) from core.membership m join core.organization o on o.id = m.organization_id where o.vertical <> 'restaurantes') = 0
  and (select count(*) from core.billing_snapshot_monthly b join core.organization o on o.id = b.organization_id where o.vertical <> 'restaurantes') = 0
  and (select count(*) from core.purge_run_log b join core.organization o on o.id = b.organization_id where o.vertical <> 'restaurantes') = 5
  and (select count(*) from core.impersonation_session b join core.organization o on o.id = b.organization_id where o.vertical <> 'restaurantes') = 5
  and (select count(*) from core.impersonation_audit_log b join core.organization o on o.id = b.organization_id where o.vertical <> 'restaurantes') = 5
  and (select count(*) from core.impersonation_chain_head b join core.organization o on o.id = b.organization_id where o.vertical <> 'restaurantes') = 5
  and (select count(*) from core.organization where vertical <> 'restaurantes' and status = 'suspended') = 5
  and (select count(*) from hoteles.room_type) = 0
  -- restaurantes intactos
  and (select count(*) from core.property p join core.organization o on o.id = p.organization_id where o.vertical = 'restaurantes') = 2
  and (select count(*) from core.membership m join core.organization o on o.id = m.organization_id where o.vertical = 'restaurantes') = 2
  and (select count(*) from core.billing_snapshot_monthly b join core.organization o on o.id = b.organization_id where o.vertical = 'restaurantes') = 2
  and (select count(*) from restaurantes.categories) = 1
  and (select count(*) from core.organization where vertical = 'restaurantes' and status = 'suspended') = 0;
SQL
)"
[ "$resultado" = t ] && echo "[PASS] 0106: limpia las 5 demo retiradas, conserva auditoria y no toca restaurantes (dos corridas)" || { echo "[FAIL] 0106: resultado inesperado ($resultado)"; exit 1; }

for vez in 1 2; do
  "${P[@]}" -f "$REPO_ROOT/supabase/migrations/20240101001090_0107_retiro_esquemas_verticales.sql" >/dev/null
done
n="$("${P[@]}" -At -c "select count(*) from pg_namespace where nspname in ('hoteles', 'despachos', 'licitaciones', 'citas')")"
[ "$n" = 0 ] && echo "[PASS] 0107: los 4 esquemas ya no existen (dos corridas)" || { echo "[FAIL] 0107: quedan $n esquemas"; exit 1; }
echo "=== prueba-limpieza-0106: OK ==="
