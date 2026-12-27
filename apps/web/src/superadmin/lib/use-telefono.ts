// Por debajo de 861 px, donde el dock sustituye a la barra.
import { useMediaQuery } from "../../lib/use-media-query.ts";

export const useTelefono = (): boolean => useMediaQuery("(max-width: 860px)");
