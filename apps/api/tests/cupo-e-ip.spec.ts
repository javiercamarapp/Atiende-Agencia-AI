// Reparto de lugares por clave (una cuenta no ocupa los de las demas) e identidad de red para los topes por IP.
import { describe, expect, it } from "vitest";
import { CupoOcupadoError, CupoPorClave } from "../src/cupo-por-clave.ts";
import { ipParaTope, requestActor } from "../src/http-security.ts";

const pendiente = () => {
  let ok!: () => void;
  const p = new Promise<void>((r) => (ok = r));
  return { p, ok };
};

describe("CupoPorClave", () => {
  it("el excedente de una clave hace fila y otra clave pasa de largo", async () => {
    const cupo = new CupoPorClave({ porClave: 1 });
    const a = pendiente();
    const primero = cupo.usar("a", 1_000, () => a.p.then(() => "a1"));
    const segundo = cupo.usar("a", 1_000, async () => "a2");
    await expect(cupo.usar("b", 10, async () => "b1")).resolves.toBe("b1");
    a.ok();
    await expect(Promise.all([primero, segundo])).resolves.toEqual(["a1", "a2"]);
  });
  it("sin lugar a tiempo: 503 reintentable, y el lugar se devuelve aunque el trabajo falle", async () => {
    const cupo = new CupoPorClave({ porClave: 5, total: 1 });
    const a = pendiente();
    const largo = cupo.usar("a", 10, () => a.p);
    await expect(cupo.usar("b", 10, async () => "x")).rejects.toBeInstanceOf(CupoOcupadoError);
    a.ok();
    await largo;
    await expect(cupo.usar("a", 10, async () => Promise.reject(new Error("falla")))).rejects.toThrow("falla");
    await expect(cupo.usar("b", 10, async () => "x")).resolves.toBe("x");
  });
});

describe("ipParaTope", () => {
  it("las direcciones de un mismo /64 comparten contador y las de otro no", () => {
    expect(ipParaTope("2001:db8:1:2:aaaa::1")).toBe(ipParaTope("2001:0DB8:1:2:ffff:1:2:3"));
    expect(ipParaTope("2001:db8:1:2::1")).not.toBe(ipParaTope("2001:db8:1:3::1"));
    expect(ipParaTope("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipParaTope("::1")).toBe("0:0:0:0::/64");
  });
  it("IPv4 completa, tambien en su forma mapeada; lo que no es IP se deja igual", () => {
    expect(ipParaTope("203.0.113.7")).toBe("203.0.113.7");
    expect(ipParaTope("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipParaTope("unknown")).toBe("unknown");
    const req = (ip: string) => new Request("http://x", { headers: { "x-forwarded-for": `9.9.9.9, ${ip}` } });
    expect(requestActor(req("2001:db8:1:2::9"), "u")).toBe(requestActor(req("2001:db8:1:2::a"), "u"));
  });
});
