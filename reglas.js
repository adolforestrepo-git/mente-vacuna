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

// Palabras que no cambian la respuesta: "la granja" = "granja", "mi casa" = "casa".
const RELLENO = new Set('el la los las lo un una unos unas de del al y mi mis tu tus su sus'.split(' '));
const NUMEROS = {
  cero: '0', uno: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8',
  nueve: '9', diez: '10', once: '11', doce: '12', trece: '13', catorce: '14', quince: '15',
  veinte: '20', treinta: '30', cincuenta: '50', cien: '100', mil: '1000',
};

// Reduce una palabra a cómo suena y sin plural: "vacas" y "baca" -> "baka".
function raiz(palabra) {
  if (NUMEROS[palabra]) return NUMEROS[palabra];
  if (/\d/.test(palabra)) return palabra;
  const sonido = palabra
    .replace(/ph/g, 'f').replace(/sh|ch/g, 'č')
    .replace(/qu(?=[ei])/g, 'k').replace(/c(?=[ei])/g, 's').replace(/[cq]/g, 'k')
    .replace(/g(?=[ei])/g, 'j').replace(/gu(?=[ei])/g, 'g')
    .replace(/z/g, 's').replace(/v/g, 'b').replace(/ll/g, 'y').replace(/h/g, '')
    .replace(/x/g, 'ks').replace(/n(?=[bp])/g, 'm')
    .replace(/^rr/, 'r').replace(/(.)\1{2,}/gu, '$1$1').replace(/([^r])\1/gu, '$1');
  // Quita "s" y "es" finales, dejando al menos 3 letras.
  return sonido.replace(/^(.{3,}?)[es]+$/u, '$1').replace(/y$/, 'i') || palabra;
}

function raices(texto) {
  const palabras = normalizar(texto).split(' ');
  const utiles = palabras.filter((p) => !RELLENO.has(p));
  return (utiles.length ? utiles : palabras).map(raiz);
}

// Letras de diferencia; intercambiar dos vecinas cuenta como una.
function distancia(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Erratas: solo en palabras largas, porque en las cortas una letra cambia el
// significado (gato/pato). Tampoco une números ni masculino con femenino.
function palabraParecida(a, b) {
  if (a === b) return true;
  const corta = Math.min(a.length, b.length);
  if (corta < 6 || a[0] !== b[0] || /\d/.test(a + b)) return false;
  if (a.slice(0, -1) === b.slice(0, -1) && /[ao]$/.test(a) && /[ao]$/.test(b)) return false;
  return distancia(a, b) <= (corta >= 10 ? 2 : 1);
}

function parecidas(a, b) {
  if (a.join('') === b.join('')) return true; // "coca cola" = "cocacola"
  if (a.length !== b.length) return false;
  const [x, y] = [[...a].sort(), [...b].sort()]; // "sal y pimienta" = "pimienta y sal"
  return x.every((p, i) => p === y[i]) || a.every((p, i) => palabraParecida(p, b[i]));
}

// respuestas: [{ id, texto }]  ->  [{ ids }]
function agruparPor(respuestas, clave) {
  const grupos = new Map();
  for (const { id, texto } of respuestas) {
    const k = clave(texto);
    if (!grupos.has(k)) grupos.set(k, { texto, ids: [] });
    grupos.get(k).ids.push(id);
  }
  return [...grupos.values()];
}

// Primero las idénticas; luego cada variante se suma al grupo más numeroso que
// se le parezca, para que no dependa del orden de llegada.
function agrupar(respuestas) {
  const grupos = [];
  const exactos = agruparPor(respuestas, (t) => raices(t).join(' ')).sort((a, b) => b.ids.length - a.ids.length);
  for (const { texto, ids } of exactos) {
    const clave = raices(texto);
    const igual = grupos.find((g) => parecidas(g.clave, clave));
    if (igual) igual.ids.push(...ids);
    else grupos.push({ clave, ids });
  }
  return grupos.map(({ ids }) => ({ ids }));
}

// Separa por escritura exacta (salvo mayúsculas, tildes y signos).
const agruparExacto = (respuestas) => agruparPor(respuestas, normalizar).map(({ ids }) => ({ ids }));

// Distintas formas en que se escribió la respuesta, la más usada primero.
const variantes = (respuestas) =>
  agruparPor(respuestas, normalizar).sort((a, b) => b.ids.length - a.ids.length).map((g) => g.texto);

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

module.exports = { META, normalizar, agrupar, agruparExacto, variantes, puntuar };
