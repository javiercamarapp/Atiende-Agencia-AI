/**
 * `fetch` falso para la sintesis de la cascada en modo texto: responde audio vacio, sin red ni costo (la prueba ciega mide al LLM, no al TTS).
 * Vive en voice-core, la capa de transporte: el dominio de restaurantes no construye Request/Response (frontera-de-capas.spec.ts).
 */
export const fetchSinAudio: typeof fetch = async () => new Response(new Uint8Array(0), { status: 200, headers: { "content-type": "audio/pcm" } });
