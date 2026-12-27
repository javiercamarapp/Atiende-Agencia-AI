// El pedido abierto a pagina completa vive en la direccion (?pedido=id): «Atrás» regresa a la lista y recargar no lo pierde.
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

const PARAM = "pedido";

export function usePedidoAbierto() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const con = (id: string | null) => {
    const sig = new URLSearchParams(params);
    if (id === null) sig.delete(PARAM);
    else sig.set(PARAM, id);
    return sig;
  };
  return {
    detalleId: params.get(PARAM),
    /** Desde la lista: agrega una entrada al historial del navegador. */
    abrir: (id: string) => setParams(con(id), { state: { desdeLista: true } }),
    /** De un pedido a otro dentro del detalle: «Atrás» sigue regresando a la lista. */
    cambiar: (id: string) => setParams(con(id), { replace: true, state: state as unknown }),
    /** «Volver»: deshace la entrada que se agrego al abrir; si se llego por enlace directo, solo quita el pedido. */
    cerrar: () => {
      if ((state as { desdeLista?: boolean } | null)?.desdeLista) navigate(-1);
      else setParams(con(null), { replace: true });
    },
  };
}
