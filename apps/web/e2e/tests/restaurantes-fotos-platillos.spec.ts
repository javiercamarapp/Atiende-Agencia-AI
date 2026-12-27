// Fotos de platillos en el navegador: varias a la vez, emparejadas por nombre, recortadas a un cuadro de 640 y sin los datos que el teléfono guarda dentro.
import { dialogo } from "../helpers/dialogos.ts";
import { expect, test } from "../helpers/fixtures.ts";
import { restaurantes } from "../mock-api/fixtures/restaurantes.ts";

const PRODUCTOS = `/restaurantes/${restaurantes.orgSlug}/productos`;

test("sube dos fotos emparejadas; la que no se reconoce no se guarda; luego se quita una", async ({ page, iniciarSesion, mock, vigilante }) => {
  await iniciarSesion("restaurantes", "owner");
  await page.goto(PRODUCTOS);
  await page.getByRole("button", { name: "Subir fotos" }).click();
  const d = dialogo(page, "Fotos de platillos");
  const hacer = async (ancho: number, alto: number) => {
    const b64 = await page.evaluate(([w, h]) => {
      const c = document.createElement("canvas");
      c.width = w!;
      c.height = h!;
      c.getContext("2d")!.fillRect(0, 0, w! / 2, h! / 2);
      return c.toDataURL("image/jpeg").split(",")[1]!;
    }, [ancho, alto]);
    const jpeg = Buffer.from(b64, "base64");
    // EXIF de mentira justo después del inicio, como lo pone un teléfono.
    return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 14]), Buffer.from("Exif\0\0UBICAR"), jpeg.subarray(2)]);
  };
  await d.getByTestId("fotos-entrada").setInputFiles([
    { name: "tacos-al-pastor-orden.jpg", mimeType: "image/jpeg", buffer: await hacer(1200, 800) },
    { name: "agua horchata.jpg", mimeType: "image/jpeg", buffer: await hacer(700, 1100) },
    { name: "IMG_2231.jpg", mimeType: "image/jpeg", buffer: await hacer(900, 900) },
  ]);
  const filas = d.getByTestId("foto-fila");
  await expect(filas).toHaveCount(3);
  await expect(filas.nth(0)).toContainText("Tacos al pastor (orden)");
  await expect(filas.nth(1)).toContainText("revisa que sea este platillo");
  await expect(filas.nth(2)).toContainText("Falta decir de qué platillo es");
  await filas.nth(0).getByRole("slider").fill("100");
  await mock.limpiarRegistro();
  await d.getByRole("button", { name: "Guardar 2 fotos" }).click();
  await expect(filas).toHaveCount(1);

  const subidas = await mock.buscar({ metodo: "POST", ruta: "/foto" });
  expect(subidas).toHaveLength(2);
  for (const s of subidas) {
    const bytes = Buffer.from((s.cuerpo as { contenidoBase64: string }).contenidoBase64, "base64");
    expect(bytes.includes("UBICAR")).toBe(false);
    expect(bytes.length).toBeLessThan(400 * 1024);
    const lados = await page.evaluate(async (b) => {
      const i = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b}`)).blob());
      return [i.width, i.height];
    }, bytes.toString("base64"));
    expect(lados).toEqual([640, 640]);
  }

  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();
  await page.getByRole("button", { name: "Cambiar la foto de Horchata" }).click();
  await dialogo(page, "Foto de Horchata").getByRole("button", { name: "Quitar foto" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Quitar foto" }).click();
  await expect(page.getByRole("button", { name: "Poner foto a Horchata" })).toBeVisible();
  vigilante.verificar();
});

test("caja ve el catálogo, pero no se le ofrece subir fotos", async ({ page, iniciarSesion }) => {
  await iniciarSesion("restaurantes", "staff");
  await page.goto(PRODUCTOS);
  await expect(page.getByText("Tacos al pastor (orden)")).toBeVisible();
  await expect(page.getByRole("button", { name: /Subir fotos|Poner foto/ })).toHaveCount(0);
});
