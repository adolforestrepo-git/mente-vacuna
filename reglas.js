// Reglas del juego, separadas del servidor para poder probarlas.
const META = 8;

// "¡Árbol!" y "arbol" cuentan como la misma respuesta (la ñ se respeta).
function normalizar(texto) {
  const limpio = texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?<!n)\p{M}|(?<=n)(?!\u0303)\p{M}/gu, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return limpio || texto.trim();
}

// respuestas: [{ id, texto }]  ->  [{ texto, ids }]
function agrupar(respuestas) {
  const grupos = new Map();
  for (const { id, texto } of respuestas) {
    const clave = normalizar(texto);
    if (!grupos.has(clave)) grupos.set(clave, { texto, ids: [] });
    grupos.get(clave).ids.push(id);
  }
  return [...grupos.values()];
}

// - Gana 1 punto cada jugador del grupo más grande; si hay empate, nadie.
// - Si exactamente un jugador dio una respuesta única, recibe la vaca púrpura.
//   Si hay varias respuestas únicas (o ninguna), la vaca no se mueve.
function puntuar(grupos, vacaActual) {
  const max = Math.max(0, ...grupos.map((g) => g.ids.length));
  const mayores = grupos.filter((g) => g.ids.length === max);
  const ganan = max > 1 && mayores.length === 1 ? [...mayores[0].ids] : [];
  const solos = grupos.filter((g) => g.ids.length === 1);
  const nuevaVaca = solos.length === 1 ? solos[0].ids[0] : null;
  return { ganan, nuevaVaca, vaca: nuevaVaca || vacaActual, empate: max > 1 && mayores.length > 1 };
}

module.exports = { META, normalizar, agrupar, puntuar };
