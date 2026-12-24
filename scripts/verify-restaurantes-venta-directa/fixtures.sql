-- Un día (20-nov-2026, 14:00 en Mérida): WhatsApp con platillo $200, importado sin detalle $300, teléfono $100, Rappi $1,000, Uber $2,000 y un Rappi cancelado $400.
insert into core.organization (id, vertical, name, slug, status) values ('00000000-0000-0000-0000-0000000200d1', 'restaurantes', 'Prueba', 'prueba-200', 'active');
insert into core.staff_user (id, email, full_name) values ('00000000-0000-0000-0000-0000000200a1', 'duenio@prueba.mx', 'Dueño');
insert into core.membership (user_id, organization_id, platform_role, vertical_role) values ('00000000-0000-0000-0000-0000000200a1', '00000000-0000-0000-0000-0000000200d1', 'owner', 'owner');
insert into core.property (id, organization_id, vertical, name) values ('00000000-0000-0000-0000-0000000200e1', '00000000-0000-0000-0000-0000000200d1', 'restaurantes', 'Centro');
insert into restaurantes.branch_detail (property_id, slug, organization_id, zona_horaria) values ('00000000-0000-0000-0000-0000000200e1', 'centro', '00000000-0000-0000-0000-0000000200d1', 'America/Merida');
insert into restaurantes.orders (organization_id, property_id, customer_name, customer_phone, total, status, source, canal, created_at, items)
select '00000000-0000-0000-0000-0000000200d1', '00000000-0000-0000-0000-0000000200e1', 'x', '', t, e, s, 'recoger', '2026-11-20T20:00:00Z', i::jsonb
  from (values
    (200, 'entregado', 'whatsapp', '[{"id":"taco","name":"Taco","price":100,"quantity":1},{"id":"agua","name":"Agua","price":100,"quantity":1}]'),
    (300, 'entregado', 'whatsapp', '[{"id":"h1","name":"Pedido histórico (WhatsApp)","price":300,"quantity":1}]'),
    (100, 'entregado', 'voice', '[{"id":"taco","name":"Taco","price":100,"quantity":1}]'),
    (1000, 'entregado', 'rappi', '[{"id":"r1","name":"Kilo","price":1000,"quantity":1}]'),
    (2000, 'entregado', 'uber', '[{"id":"u1","name":"Pepito","price":2000,"quantity":1}]'),
    (400, 'cancelado', 'rappi', '[{"id":"r1","name":"Kilo","price":400,"quantity":1}]')
  ) v(t, e, s, i);
