// Elegir un día en un `CampoFecha` como lo haría una persona: abrir el calendario y tocar el día (del mes que se ve).
import { act } from "react";
import { click, flushMicrotasks } from "./render.tsx";

export async function elegirDia(campo: Element | null, dia: string): Promise<void> {
  if (!campo) throw new Error(`no existe el campo donde elegir ${dia}`);
  click(campo);
  await act(async () => {
    await flushMicrotasks();
  });
  const boton = document.body.querySelector(`[data-dia="${dia}"]`);
  if (!boton) throw new Error(`el calendario no enseña ${dia}`);
  click(boton);
  await act(async () => {
    await flushMicrotasks();
  });
}
