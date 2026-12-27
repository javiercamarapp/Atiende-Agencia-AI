// Elige fechas en `CampoFecha` como una persona: abre el campo, pasa de mes con las flechas y toca el día. Sirve para una fecha o un rango.
import { act } from "react";
import { click, flushMicrotasks } from "./render.tsx";

export async function elegirFechas(campo: Element, ...dias: readonly string[]): Promise<void> {
  await act(async () => {
    click(campo);
    await flushMicrotasks();
  });
  for (const dia of dias) {
    for (let i = 0; i < 60; i++) {
      const visible = document.querySelector<HTMLElement>("[data-dia]")!.dataset.dia!.slice(0, 7);
      if (visible === dia.slice(0, 7)) break;
      const flecha = document.querySelector(`[aria-label="${visible > dia.slice(0, 7) ? "Mes anterior" : "Mes siguiente"}"]`)!;
      await act(async () => click(flecha));
    }
    await act(async () => {
      click(document.querySelector(`[data-dia="${dia}"]`)!);
      await flushMicrotasks();
    });
  }
}
