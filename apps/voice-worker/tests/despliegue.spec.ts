// Despliegue en Fly.io: fly.toml (region, una maquina siempre encendida, health check del latido) y `scripts/voz/desplegar-worker.sh` contra un `fly` FALSO
// (no hay cuenta: nunca se ejecuto contra Fly). Se afirma el ORDEN de las llamadas y que ningun valor secreto aparece en argumentos ni en la salida.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ESCALERA_VOZ, MENSAJE_IDS } from "@atiende/voice-core";
import { ESCALONES_VOZ, MENSAJES_PREGRABADOS, leerArchivoEnv, lineasSecretos, reportePreflight, revisarPreflight } from "../../../scripts/voz/preflight.ts";

const RAIZ = join(import.meta.dirname, "../../..");
const SCRIPT = join(RAIZ, "scripts/voz/desplegar-worker.sh");
const FLY_TOML = readFileSync(join(RAIZ, "apps/voice-worker/fly.toml"), "utf8");
const DOCKERFILE = readFileSync(join(RAIZ, "apps/voice-worker/Dockerfile"), "utf8");

describe("fly.toml", () => {
  it("region Dallas, sin servicio HTTP publico (no se detiene ni escala: una sola maquina siempre encendida) y reinicio siempre", () => {
    expect(FLY_TOML).toMatch(/^primary_region = "dfw"$/m);
    expect(FLY_TOML).not.toMatch(/^\[http_service\]/m);
    expect(FLY_TOML).not.toMatch(/^\[\[services\]\]/m);
    expect(FLY_TOML).not.toMatch(/auto_stop_machines|min_machines_running/);
    expect(FLY_TOML).toMatch(/\[\[restart\]\]\s+policy = "always"/);
  });
  it("maquina minima (shared-cpu-1x, 1 GB) y puerto/ruta de salud iguales a los del worker", () => {
    expect(FLY_TOML).toMatch(/size = "shared-cpu-1x"/);
    expect(FLY_TOML).toMatch(/memory = "1gb"/);
    expect(FLY_TOML).toMatch(/PORT = "8080"/);
    expect(FLY_TOML).toMatch(/\[checks\.salud\][\s\S]*type = "http"[\s\S]*port = 8080[\s\S]*path = "\/salud"/);
    expect(DOCKERFILE).toContain("EXPOSE 8080");
    expect(DOCKERFILE).toContain("/salud");
  });
  it("los audios pregrabados viajan en la imagen y la receta no lleva secretos", () => {
    expect(DOCKERFILE).toMatch(/COPY --from=bundle \/repo\/apps\/voice-worker\/assets \.\/assets/);
    const sinComentarios = FLY_TOML.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(sinComentarios).not.toMatch(/SECRET|API_KEY|TOKEN/i);
    expect(DOCKERFILE).not.toMatch(/API_KEY=|SECRET=/);
  });
});

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const fila = (branchSlug: string, secretoEnv: string, extra: Record<string, unknown> = {}) => ({ orgSlug: "los-taquitos-de-pm", organizationId: UUID_A, propertyId: UUID_B, branchSlug, secretoEnv, ...extra });

function entorno(extra: Record<string, string | undefined> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "voz-desplegar-"));
  const assets = join(dir, "assets");
  mkdirSync(assets);
  for (const id of MENSAJE_IDS) writeFileSync(join(assets, `${id}.wav`), "RIFF....WAVEfmt ");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const registro = join(dir, "fly.log");
  const stdinLog = join(dir, "stdin.log");
  writeFileSync(join(bin, "fly"), `#!/usr/bin/env bash\necho "fly $*" >> "${registro}"\nif [ "$1" = "secrets" ]; then cat >> "${stdinLog}"; fi\nif [ "$1" = "apps" ] && [ "$2" = "create" ]; then touch "${dir}/app-creada"; fi
if [ "$1" = "status" ] && [ -n "\${FLY_FALSO_SIN_APP:-}" ] && [ ! -f "${dir}/app-creada" ]; then exit 1; fi\nexit 0\n`);
  chmodSync(join(bin, "fly"), 0o755);
  const env: Record<string, string> = {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    HOME: dir,
    VOZ_ASSETS_DIR: assets,
    LIVEKIT_URL: "wss://x.livekit.invalid",
    LIVEKIT_API_KEY: "VALOR-LK-KEY",
    LIVEKIT_API_SECRET: "VALOR-LK-SECRET",
    ATIENDE_API_URL: "https://api.invalid",
    INTERNAL_SECRET: "VALOR-INTERNO",
    OPENROUTER_API_KEY: "VALOR-OPENROUTER",
    ELEVENLABS_API_KEY: "VALOR-ELEVEN",
    DEEPGRAM_API_KEY: "VALOR-DEEPGRAM",
    VOICE_DNIS_MAP: JSON.stringify({ "+52 999 111 0001": fila("fco-montejo", "VOICE_SECRET_FCO", { numerosSucursal: ["+52 999 222 0001"] }) }),
    VOICE_SECRET_FCO: "VALOR-SUCURSAL",
  };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return { dir, env, registro, stdinLog, correr: (...args: string[]) => spawnSync("bash", [SCRIPT, ...args], { env, encoding: "utf8", cwd: RAIZ }) };
}
const leer = (ruta: string): string => {
  try {
    return readFileSync(ruta, "utf8");
  } catch {
    return "";
  }
};

describe("scripts/voz/desplegar-worker.sh", () => {
  it("la lista de pregrabados del script es EXACTAMENTE la de MENSAJE_IDS", () => {
    expect([...MENSAJES_PREGRABADOS]).toEqual([...MENSAJE_IDS]);
    expect([...ESCALONES_VOZ]).toEqual([...ESCALERA_VOZ]);
  });

  it("por omision es un ENSAYO: valida y lista nombres de secretos, no llama a fly y no imprime ningun valor", () => {
    const t = entorno();
    const r = t.correr();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("ENSAYO");
    expect(r.stdout).toContain("VOICE_SECRET_FCO");
    expect(r.stdout + r.stderr).not.toMatch(/VALOR-/);
    expect(leer(t.registro)).toBe("");
    expect(entorno().correr("--dry-run").stdout).toBe(r.stdout);
  });

  it("stack cascada-v2 por omision: el ensayo lista las llaves de ElevenLabs, Deepgram y OpenRouter y las banderas de la cascada (encendidas aunque no vengan), y NO pide GEMINI_API_KEY", () => {
    const r = entorno().correr();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("stack cascada-v2");
    const lista = /Secretos que se cargarian \((\d+)\): (.*)/.exec(r.stdout);
    expect(lista?.[2]?.split(" ")).toEqual(["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "ATIENDE_API_URL", "INTERNAL_SECRET", "VOICE_DNIS_MAP", "OPENROUTER_API_KEY", "ELEVENLABS_API_KEY", "DEEPGRAM_API_KEY", "VOZ_CASCADA_V2_HABILITADA", "VOZ_CEREBRO_DOS_NIVELES", "VOZ_ESCALERA", "VOICE_SECRET_FCO"]);
    expect(lista?.[1]).toBe("13");
    expect(r.stdout).toMatch(/Pasos:[\s\S]*fly secrets import[\s\S]*fly deploy/);
  });

  it("cascada-v2: sin la llave de ElevenLabs u OpenRouter, o con una bandera APAGADA, falla antes de tocar Fly y lo dice por nombre", () => {
    const t = entorno({ ELEVENLABS_API_KEY: undefined, OPENROUTER_API_KEY: "", VOZ_CASCADA_V2_HABILITADA: "0", VOZ_CEREBRO_DOS_NIVELES: "no", VOZ_ESCALERA: "gemini-3.8-live,cascada-v2" });
    const r = t.correr("--ejecutar");
    expect(r.status).toBe(1);
    for (const n of ["ELEVENLABS_API_KEY", "OPENROUTER_API_KEY", "VOZ_CASCADA_V2_HABILITADA", "VOZ_CEREBRO_DOS_NIVELES", "VOZ_ESCALERA"]) expect(r.stderr).toContain(n);
    expect(r.stdout + r.stderr).not.toMatch(/VALOR-/);
    expect(leer(t.registro)).toBe("");
  });

  it("--sucursales=7 exige una fila de VOICE_DNIS_MAP por sucursal; en desborde cada fila necesita numerosSucursal", () => {
    const corta = entorno().correr("--sucursales=7");
    expect(corta.status).toBe(1);
    expect(corta.stderr).toContain("se esperan 7");
    const mapa: Record<string, unknown> = {};
    const secretos: Record<string, string> = {};
    for (let i = 1; i <= 7; i++) {
      mapa[`+52999111000${i}`] = fila(`sucursal-${i}`, `VOICE_SECRET_S${i}`, { modoEntrada: "desborde", numerosSucursal: i === 7 ? [] : [`+52999222000${i}`] });
      secretos[`VOICE_SECRET_S${i}`] = `VALOR-S${i}`;
    }
    const sinLinea = entorno({ ...secretos, VOICE_DNIS_MAP: JSON.stringify(mapa) }).correr("--sucursales=7");
    expect(sinLinea.status).toBe(1);
    expect(sinLinea.stderr).toContain("sucursal-7 no trae numerosSucursal");
    (mapa["+529991110007"] as { numerosSucursal: string[] }).numerosSucursal = ["+529992220007"];
    const completa = entorno({ ...secretos, VOICE_DNIS_MAP: JSON.stringify(mapa) }).correr("--sucursales=7");
    expect(completa.status).toBe(0);
    expect(completa.stdout).toContain("Sucursales en VOICE_DNIS_MAP (7)");
    expect(completa.stdout + completa.stderr).not.toMatch(/VALOR-|9991110007/);
  });

  it("--archivo-env: lee las llaves de un archivo (el entorno gana) y no imprime sus valores", () => {
    const t = entorno({ ELEVENLABS_API_KEY: undefined, VOICE_SECRET_FCO: undefined });
    const archivo = join(t.dir, "voz.env");
    writeFileSync(archivo, '# llaves de voz\nexport ELEVENLABS_API_KEY="VALOR-ARCHIVO-EL"\nVOICE_SECRET_FCO=VALOR-ARCHIVO-SUC\nOPENROUTER_API_KEY=VALOR-ARCHIVO-OR\n');
    const ensayo = t.correr(`--archivo-env=${archivo}`);
    expect(ensayo.status).toBe(0);
    expect(ensayo.stdout + ensayo.stderr).not.toMatch(/VALOR-/);
    expect(t.correr("--ejecutar", `--archivo-env=${archivo}`).status).toBe(0);
    const stdin = leer(t.stdinLog);
    expect(stdin).toContain('ELEVENLABS_API_KEY="VALOR-ARCHIVO-EL"');
    expect(stdin).toContain('VOICE_SECRET_FCO="VALOR-ARCHIVO-SUC"');
    expect(stdin).toContain('OPENROUTER_API_KEY="VALOR-OPENROUTER"');
    expect(t.correr("--archivo-env=/no/existe.env").status).toBe(2);
  });

  it("--stack=gemini conserva el camino anterior: exige GEMINI_API_KEY y no sube las llaves ni las banderas de la cascada v2", () => {
    const sinLlave = entorno().correr("--stack=gemini");
    expect(sinLlave.status).toBe(1);
    expect(sinLlave.stderr).toContain("GEMINI_API_KEY");
    const t = entorno({ GEMINI_API_KEY: "VALOR-GEMINI", VOZ_STACK: "gemini" });
    expect(t.correr("--ejecutar").status).toBe(0);
    const stdin = leer(t.stdinLog);
    expect(stdin).toContain('GEMINI_API_KEY="VALOR-GEMINI"');
    expect(stdin).toContain("OPENROUTER_API_KEY=");
    expect(stdin).not.toMatch(/ELEVENLABS|DEEPGRAM|VOZ_CASCADA|VOZ_ESCALERA|VOZ_CEREBRO/);
    expect(entorno().correr("--stack=otro").status).toBe(2);
  });

  it("falta una variable: sale con error y nombra SOLO la variable (tambien el secreto de sucursal que nombra VOICE_DNIS_MAP)", () => {
    const t = entorno({ LIVEKIT_API_SECRET: undefined, VOICE_SECRET_FCO: undefined });
    const r = t.correr("--ejecutar");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("LIVEKIT_API_SECRET");
    expect(r.stderr).toContain("VOICE_SECRET_FCO: sin valor (secreto de la sucursal fco-montejo");
    expect(r.stderr).not.toMatch(/VALOR-/);
    expect(leer(t.registro)).toBe("");
  });

  it("VOICE_DNIS_MAP invalido: error claro sin llamar a fly", () => {
    const t = entorno({ VOICE_DNIS_MAP: "{no es json" });
    const r = t.correr("--ejecutar");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("VOICE_DNIS_MAP");
    expect(leer(t.registro)).toBe("");
  });

  it("sin los 15 pregrabados no despliega (el worker no contestaria) y dice cuales faltan", () => {
    const t = entorno();
    writeFileSync(join(t.env.VOZ_ASSETS_DIR!, "handoff.wav"), "");
    const r = t.correr("--ejecutar");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("handoff.wav");
    expect(leer(t.registro)).toBe("");
  });

  it("--ejecutar: crea la app si no existe, sube los secretos por ENTRADA ESTANDAR (nunca por argumentos), despliega con una sola maquina y escala a 1, en ese orden", () => {
    const t = entorno({ FLY_FALSO_SIN_APP: "1", VOICE_TOPE_MENSUAL_USD: "50", VOZ_CIERRE_SERVIDOR: "1" });
    const r = t.correr("--ejecutar");
    expect(r.status).toBe(0);
    const llamadas = leer(t.registro).trim().split("\n");
    expect(llamadas.map((l) => l.split(" ").slice(0, 3).join(" "))).toEqual(["fly status -a", "fly apps create", "fly secrets import", "fly deploy --config", "fly scale count", "fly status -a"]);
    expect(llamadas[0]).toContain("atiende-voice-worker");
    const deploy = llamadas.find((l) => l.startsWith("fly deploy"))!;
    expect(deploy).toContain("--ha=false");
    expect(deploy).toContain("--config apps/voice-worker/fly.toml");
    expect(deploy).toContain("--dockerfile apps/voice-worker/Dockerfile");
    expect(deploy).toContain("--ignorefile apps/voice-worker/Dockerfile.dockerignore");
    // Ningun valor en argumentos ni en la salida; los nombres y valores viajaron por stdin.
    expect(leer(t.registro)).not.toMatch(/VALOR-/);
    expect(r.stdout + r.stderr).not.toMatch(/VALOR-/);
    const stdin = leer(t.stdinLog);
    for (const n of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "ATIENDE_API_URL", "INTERNAL_SECRET", "VOICE_DNIS_MAP", "VOICE_SECRET_FCO", "OPENROUTER_API_KEY", "ELEVENLABS_API_KEY", "DEEPGRAM_API_KEY", "VOICE_TOPE_MENSUAL_USD", "VOZ_CIERRE_SERVIDOR"]) expect(stdin).toContain(`${n}=`);
    expect(stdin).toContain('VOICE_SECRET_FCO="VALOR-SUCURSAL"');
    expect(stdin).toContain('VOZ_CASCADA_V2_HABILITADA="1"');
    expect(stdin).toContain('VOZ_ESCALERA="cascada-v2,cascada-openrouter"');
    expect(stdin).toContain('VOZ_CEREBRO_DOS_NIVELES="1"');
    expect(stdin).not.toContain("GEMINI_API_KEY");
    expect(stdin).not.toContain("VOZ_RUIDO");
    expect(llamadas.find((l) => l.startsWith("fly secrets"))).toContain("--stage");
  });

  it("si la app ya existe no la vuelve a crear; sin `fly` instalado falla con instrucciones", () => {
    const t = entorno();
    expect(t.correr("--ejecutar").status).toBe(0);
    expect(leer(t.registro)).not.toContain("apps create");
    const sinFly = entorno({ FLY_BIN: "fly-no-existe" });
    const r = sinFly.correr("--ejecutar");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("fly");
  });

  it("un argumento desconocido se rechaza", () => {
    expect(entorno().correr("--borrar-todo").status).toBe(2);
  });
});

describe("scripts/voz/preflight.ts (funciones puras)", () => {
  const ENV: Record<string, string> = { LIVEKIT_URL: "wss://x.livekit.invalid", LIVEKIT_API_KEY: "VALOR-1", LIVEKIT_API_SECRET: "VALOR-2", ATIENDE_API_URL: "https://api.invalid", INTERNAL_SECRET: "VALOR-3", OPENROUTER_API_KEY: "VALOR-4", ELEVENLABS_API_KEY: "VALOR-5", VOICE_SECRET_A: "VALOR-6", VOICE_DNIS_MAP: JSON.stringify({ "+529991110001": fila("a", "VOICE_SECRET_A") }) };
  const opts = { stack: "cascada-v2" as const, sucursalesEsperadas: null, pregrabadosFaltantes: [] };

  it("dice claro cada cosa que falta: pregrabados, secreto de sucursal sin variable, secreto compartido entre dos sucursales y DNIS mal formado", () => {
    const mapa = { "+529991110001": fila("a", "VOICE_SECRET_A"), "+529991110002": fila("b", "VOICE_SECRET_A"), "+529991110003": fila("c", "VOICE_SECRET_C"), "123": fila("d", "VOICE_SECRET_A"), "+529991110005": { ...fila("e", "VOICE_SECRET_A"), propertyId: "no-uuid" } };
    const r = revisarPreflight({ ...ENV, VOICE_DNIS_MAP: JSON.stringify(mapa) }, { ...opts, pregrabadosFaltantes: ["handoff.wav"] });
    const todo = r.faltan.join("\n");
    expect(r.ok).toBe(false);
    expect(todo).toContain("Pregrabados: faltan 1 de 15");
    expect(todo).toContain("VOICE_SECRET_C: sin valor (secreto de la sucursal c");
    expect(todo).toContain("VOICE_SECRET_A ya es el secreto de otra sucursal");
    expect(todo).toContain("numero puente invalido");
    expect(todo).toContain("falta o es invalido propertyId");
    expect(reportePreflight(r)).not.toMatch(/VALOR-|Secretos que se cargarian/);
  });

  it("los avisos no impiden desplegar: sin Deepgram, sin tope mensual, Krisp encendido y fila sin numerosSucursal fuera de desborde", () => {
    const r = revisarPreflight({ ...ENV, VOZ_RUIDO: "krisp-telefonia" }, opts);
    expect(r.ok).toBe(true);
    const avisos = r.avisos.join("\n");
    for (const n of ["DEEPGRAM_API_KEY", "VOICE_TOPE_MENSUAL_USD", "VOZ_RUIDO", "numerosSucursal"]) expect(avisos).toContain(n);
    expect(revisarPreflight({ ...ENV, VOZ_RUIDO: "viva" }, opts).ok).toBe(false);
    expect(revisarPreflight({ ...ENV, VOICE_TOPE_MENSUAL_USD: "abc" }, opts).ok).toBe(false);
  });

  it("los valores solo salen por lineasSecretos (JSON por linea) y el reporte nunca los trae", () => {
    const r = revisarPreflight({ ...ENV, VOZ_LLM_PROVEEDORES_ZDR: "google-vertex,azure" }, opts);
    expect(lineasSecretos(r).trim().split("\n")).toHaveLength(r.secretos.length);
    expect(lineasSecretos(r)).toContain(`VOICE_DNIS_MAP=${JSON.stringify(ENV.VOICE_DNIS_MAP)}`);
    expect(lineasSecretos(r)).toContain('VOZ_LLM_PROVEEDORES_ZDR="google-vertex,azure"');
    expect(reportePreflight(r)).not.toMatch(/VALOR-|9991110001/);
  });

  it("leerArchivoEnv: NOMBRE=valor, export, comillas y comentarios", () => {
    expect(leerArchivoEnv("# c\nexport A=\"1 2\"\nB='x=y'\n\nC=3\nbasura\n")).toEqual({ A: "1 2", B: "x=y", C: "3" });
  });
});
