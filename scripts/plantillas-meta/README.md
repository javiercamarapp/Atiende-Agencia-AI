# plantillas-meta

Prepara las plantillas de WhatsApp para mandarlas a revisión de Meta. **No usa red ni token y no envía nada.**

```bash
node --experimental-strip-types scripts/plantillas-meta/generar.ts              # escribe los dos archivos
node --experimental-strip-types scripts/plantillas-meta/generar.ts --verificar  # solo comprueba que estén al día
```

- Fuente del texto: `apps/api/src/mensajeria/plantillas-meta.ts`. Reglas de Meta: `apps/api/src/mensajeria/reglas-plantillas-meta.ts`.
- Escribe `plantillas.json` (cuerpo exacto de cada `POST /{WABA_ID}/message_templates`) y `docs/PLANTILLAS-META.md` (hoja legible y pasos para el dueño).
- Si una plantilla incumple una regla, no escribe nada y termina con código 1.

Pruebas: `apps/api/tests/plantillas-meta.spec.ts` y `apps/api/tests/plantillas-meta-envios.spec.ts`. Después de la aprobación, `scripts/verificar-meta-whatsapp/` lee el estado en Meta.
