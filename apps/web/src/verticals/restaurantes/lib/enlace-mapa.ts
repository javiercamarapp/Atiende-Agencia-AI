/** Sitios de mapas que se abren desde la ficha. Lo guardado en un domicilio pudo venir del cliente: cualquier otra dirección se muestra como texto, no como enlace. */
const SITIO_DE_MAPAS = /^(?:maps\.app\.goo\.gl|maps\.google\.com(?:\.mx)?|(?:www\.|ul\.)?waze\.com|maps\.apple\.com|maps\.apple)$/;

export function esEnlaceDeMapa(crudo: string): boolean {
  let url: URL;
  try {
    url = new URL(crudo);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return false;
  if (SITIO_DE_MAPAS.test(url.hostname)) return true;
  return /^(?:(?:www\.)?google\.com(?:\.mx)?|goo\.gl)$/.test(url.hostname) && /^\/maps(?:\/|$)/i.test(url.pathname);
}
