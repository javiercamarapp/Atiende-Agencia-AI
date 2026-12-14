import { useEffect, useRef } from "react";
import { mountParticleGlobe } from "./particle-globe.ts";

type Shape = "sphere" | "torus" | "octahedron" | "cube" | "helix" | "double-ring";

export const LOGIN_STORIES: Record<string, {
  title: string;
  description: string;
  steps: readonly string[];
  shape: Shape;
}> = {
  restaurantes: {
    title: "Cada pedido. Toda tu operación.",
    description: "Conversaciones, pedidos y clientes en un mismo lugar. Tu equipo tiene el contexto para llevar cada servicio hasta el final.",
    steps: ["Atención", "Operación", "Clientes"],
    shape: "sphere",
  },
};

export function LoginArtwork({ vertical }: { readonly vertical: string }) {
  const story = LOGIN_STORIES[vertical] ?? LOGIN_STORIES.restaurantes!;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof matchMedia !== "function") return;
    return mountParticleGlobe(canvas, "sphere", true);
  }, [story.shape]);
  return <div className="login-artwork" data-shape="sphere" aria-hidden="true">
    <canvas ref={canvasRef} className="login-particles" />
    <div className="login-artwork-floor" />
  </div>;
}
