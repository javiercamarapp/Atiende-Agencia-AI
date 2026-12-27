import { useState } from "react";
import { Beer, Cake, Coffee, CupSoda, Drumstick, EggFried, Fish, Hamburger, IceCreamBowl, Pizza, Salad, Sandwich, Soup, Utensils, Wine, type LucideIcon } from "lucide-react";
import { sinAcentos } from "../lib/sin-acentos";
import { inicialDe } from "./navegacion/MarcaNegocio";

/** Palabras del nombre o de la categoría -> ícono. Gana la primera que aparezca; sin coincidencia va la inicial del platillo. */
const ICONOS: readonly (readonly [RegExp, LucideIcon])[] = [
  [/\b(cervezas?|micheladas?|caguamas?|beers?)\b/, Beer],
  [/\b(vinos?|tequilas?|mezcal(es)?|cocteles|coctel|licores?|wines?)\b/, Wine],
  [/\b(cafes?|coffee|te|tea)\b/, Coffee],
  [/\b(bebidas?|refrescos?|aguas?|jugos?|limonadas?|horchatas?|jamaicas?|malteadas?|licuados?|drinks?|sodas?)\b/, CupSoda],
  [/\b(helados?|nieves?|paletas?)\b/, IceCreamBowl],
  [/\b(postres?|pastel(es)?|flan(es)?|desserts?|pay)\b/, Cake],
  [/\b(pizzas?)\b/, Pizza],
  [/\b(hamburguesas?|burgers?)\b/, Hamburger],
  [/\b(tortas?|sandwich(es)?|baguettes?|lonches?)\b/, Sandwich],
  [/\b(sopas?|caldos?|consomes?|pozoles?|birrias?|soups?)\b/, Soup],
  [/\b(ensaladas?|salads?)\b/, Salad],
  [/\b(pescados?|camaron(es)?|mariscos?|ceviches?|aguachiles?|fish)\b/, Fish],
  [/\b(pollos?|alitas?|boneless|chicken)\b/, Drumstick],
  [/\b(desayunos?|huevos?|breakfast)\b/, EggFried],
];

export function iconoDePlatillo(nombre: string, categoria?: string | null): LucideIcon | null {
  // El nombre manda sobre la categoría: una limonada en «Desayunos» es bebida.
  for (const texto of [nombre, categoria ?? ""]) {
    const limpio = sinAcentos(texto);
    const hallado = ICONOS.find(([re]) => re.test(limpio));
    if (hallado) return hallado[1];
  }
  return null;
}

export interface FotoPlatilloProps {
  readonly src: string | null;
  readonly tamano?: 40 | 56 | 72;
  /** Con nombre, el lugar sin foto lleva el ícono de lo que es o su inicial; sin él, cubiertos. */
  readonly nombre?: string;
  readonly categoria?: string | null;
}

/** Foto real del catálogo. Sin foto, o si falla: ícono de lo que es o su inicial; nunca una imagen inventada. Decorativa: el nombre va al lado. */
export function FotoPlatillo({ src, tamano = 40, nombre, categoria }: FotoPlatilloProps) {
  const [rota, setRota] = useState<string | null>(null);
  const conFoto = src !== null && src !== "" && rota !== src;
  const Icono = nombre ? iconoDePlatillo(nombre, categoria) : Utensils;
  return (
    <span className="foto-platillo" data-tamano={tamano} data-testid="foto-platillo" data-con-foto={conFoto ? "" : undefined} aria-hidden="true">
      {conFoto ? <img src={src} width={tamano} height={tamano} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setRota(src)} /> : Icono ? <Icono /> : <b>{inicialDe(nombre!)}</b>}
    </span>
  );
}
