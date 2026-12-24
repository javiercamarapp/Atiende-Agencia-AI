// Compacta SQL sin cambiar su significado: quita comentarios `--`, sangrias y espacios alrededor de signos, y NUNCA toca lo que esta entre comillas simples o
// dobles. Los cuerpos entre dollar-quotes son codigo plpgsql/sql de este mismo generador, asi que se compactan igual. Cada sentencia queda en su linea.
// `esquema`: se omite ese prefijo fuera de los literales (el SQL debe fijar `search_path` con el en la misma transaccion).
export function compactarSql(sql: string, esquema?: string): string {
  const prefijo = esquema ? new RegExp(`(?<![\\w.])${esquema}\\.(?=[a-z])`, "g") : null;
  const trozos = sql.match(/--[^\n]*|E?'(?:[^']|'')*'|"[^"]*"|[^'"-]+|-/g) ?? [];
  let salida = "";
  for (const t of trozos) {
    if (t.startsWith("--")) continue;
    if (t.endsWith("'") || t.startsWith('"')) salida += /'$/.test(salida) ? ` ${t}` : t;
    else {
      const x = (prefijo ? t.replace(prefijo, "") : t).replace(/;[ \t]*\n\s*/g, ";\uE000").replace(/\s+/g, " ").replace(/ ?([,()=<>|+*/[\]]) ?/g, "$1").replace(/\uE000/g, "\n");
      salida += /\s$/.test(salida) ? x.replace(/^ /, "") : x;
    }
  }
  // Un literal pegado a la palabra anterior (`interval'1 day'`) es SQL valido; dos palabras nunca se juntan porque entre ellas siempre queda un espacio.
  return salida.replace(/\n{2,}/g, "\n").trim();
}
