// Mente Vacuna: servidor sin dependencias. Una sola sala, guardada en memoria.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID, randomInt } = require('crypto');
const { META, agrupar, agruparExacto, variantes, puntuar } = require('./reglas');

const PORT = Number(process.env.PORT) || 3000;
const PIN = process.env.ADMIN_PIN || String(randomInt(1000, 10000));
const MIN_JUGADORES = 3;
const MAX_FALLOS = 5; // PIN incorrectos permitidos por minuto, entre todos

// El PIN se cambia por una sesión: el límite nunca afecta a quien ya entró.
const sesiones = new Set();
let fallos = [];
const MAX_FALLOS_SALA = 20; // más alto: varios jugadores pueden equivocarse a la vez
let fallosSala = [];

// sala = { nombre, pin, fase: 'espera'|'respondiendo'|'revelado', ronda, vaca, grupos, jugadores }
// jugador = { id, token, nombre, puntos, respuesta }
let sala = null;

// Se omiten los adaptadores virtuales (WSL, Docker...), que no sirven desde el móvil.
const direcciones = () =>
  Object.entries(os.networkInterfaces())
    .filter(([n]) => !/vethernet|wsl|docker|virtual|vmware|^br-|^veth/i.test(n))
    .flatMap(([, lista]) => lista)
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => `http://${i.address}:${PORT}`);

class Aviso extends Error {}
const exigir = (condicion, mensaje) => { if (!condicion) throw new Aviso(mensaje); };
const texto = (valor, max) => String(valor ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const respuestasDe = (ids) =>
  sala.jugadores.filter((j) => j.respuesta && ids.includes(j.id)).map((j) => ({ id: j.id, texto: j.respuesta }));

function revelar() {
  sala.grupos = agrupar(respuestasDe(sala.jugadores.map((j) => j.id)));
  sala.fase = 'revelado';
}

function revelarSiEstanTodos() {
  if (sala.fase === 'respondiendo' && sala.jugadores.length && sala.jugadores.every((j) => j.respuesta)) revelar();
}

// Los puntos de la ronda se suman al pasar a la siguiente; hasta entonces se
// calculan al vuelo, y así el administrador puede corregir los grupos.
function resultado() {
  if (!sala || sala.fase !== 'revelado') return null;
  const r = puntuar(sala.grupos, sala.vaca);
  const puntos = (j) => j.puntos + (r.ganan.includes(j.id) ? 1 : 0);
  const ganadores = sala.jugadores.filter((j) => puntos(j) >= META && j.id !== r.vaca).map((j) => j.id);
  return { ...r, puntos, ganadores };
}

function estado(token, esAdmin) {
  const base = { admin: esAdmin, meta: META, minimo: MIN_JUGADORES, urls: esAdmin ? direcciones() : [] };
  if (!sala) return { ...base, sala: null, yo: null };
  const yo = sala.jugadores.find((j) => j.token === token);
  // Quien no ha entrado solo ve que la sala existe.
  if (!yo && !esAdmin) return { ...base, sala: { nombre: sala.nombre, fase: 'espera', ronda: 0, vaca: null, jugadores: [], resultado: null }, yo: null };
  const r = resultado();
  return {
    ...base,
    yo: yo ? { id: yo.id, nombre: yo.nombre, respuesta: yo.respuesta } : null,
    sala: {
      nombre: sala.nombre, pin: esAdmin ? sala.pin : undefined, fase: sala.fase, ronda: sala.ronda,
      vaca: r ? r.vaca : sala.vaca,
      jugadores: sala.jugadores.map((j) => ({
        id: j.id, nombre: j.nombre, puntos: r ? r.puntos(j) : j.puntos, listo: Boolean(j.respuesta),
      })),
      resultado: r && {
        grupos: sala.grupos.map((g) => ({ ids: g.ids, variantes: variantes(respuestasDe(g.ids)) })), ganan: r.ganan, nuevaVaca: r.nuevaVaca, empate: r.empate, ganadores: r.ganadores,
      },
    },
  };
}

const acciones = {
  acceder({ pin }) {
    fallos = fallos.filter((t) => Date.now() - t < 60000);
    exigir(fallos.length < MAX_FALLOS, 'Demasiados intentos. Espera un minuto.');
    if (String(pin) !== PIN) {
      fallos.push(Date.now());
      throw new Aviso('PIN incorrecto.');
    }
    const sesion = randomUUID();
    sesiones.add(sesion);
    return { sesion };
  },
  entrar({ nombre, pin }, yo, esAdmin) {
    exigir(sala, 'Todavía no hay sala.');
    if (!esAdmin) {
      fallosSala = fallosSala.filter((t) => Date.now() - t < 60000);
      exigir(fallosSala.length < MAX_FALLOS_SALA, 'Demasiados intentos. Espera un minuto.');
      if (texto(pin, 10) !== sala.pin) {
        fallosSala.push(Date.now());
        throw new Aviso('El PIN de la sala no es correcto.');
      }
    }
    const n = texto(nombre, 20);
    exigir(n, 'Escribe tu nombre.');
    exigir(!sala.jugadores.some((j) => j.nombre.toLowerCase() === n.toLowerCase()), 'Ese nombre ya está en uso.');
    const j = { id: randomUUID().slice(0, 8), token: randomUUID(), nombre: n, puntos: 0, respuesta: '' };
    sala.jugadores.push(j);
    return { token: j.token };
  },
  responder({ respuesta, ronda }, yo) {
    exigir(yo, 'Entra primero en la sala.');
    exigir(sala.fase === 'respondiendo' && ronda === sala.ronda, 'Esta ronda ya se cerró.');
    const r = texto(respuesta, 60);
    exigir(r, 'Escribe una respuesta.');
    yo.respuesta = r;
    revelarSiEstanTodos();
  },
};

const accionesAdmin = {
  crear({ nombre, pin }) {
    exigir(!sala, 'Ya hay una sala abierta.');
    const p = texto(pin, 10) || String(randomInt(10000)).padStart(4, '0');
    exigir(/^\d{4}$/.test(p), 'El PIN debe tener 4 números.');
    fallosSala = [];
    sala = { nombre: texto(nombre, 40) || 'Mente Vacuna', pin: p, fase: 'espera', ronda: 0, vaca: null, grupos: [], jugadores: [] };
  },
  cerrar() { sala = null; },
  siguiente({ ronda }) {
    exigir(sala, 'No hay sala.');
    if (ronda !== sala.ronda || sala.fase === 'respondiendo') return; // doble clic
    exigir(sala.jugadores.length >= MIN_JUGADORES, `Hacen falta al menos ${MIN_JUGADORES} jugadores.`);
    const r = resultado();
    if (r && r.ganadores.length) {
      sala.jugadores.forEach((j) => { j.puntos = 0; });
      sala.vaca = null;
      sala.ronda = 0;
    } else if (r) {
      sala.jugadores.forEach((j) => { j.puntos = r.puntos(j); });
      sala.vaca = r.vaca;
    }
    sala.jugadores.forEach((j) => { j.respuesta = ''; });
    sala.grupos = [];
    sala.ronda += 1;
    sala.fase = 'respondiendo';
  },
  revelar() {
    exigir(sala?.fase === 'respondiendo', 'No hay una ronda en curso.');
    exigir(sala.jugadores.some((j) => j.respuesta), 'Aún no hay respuestas.');
    revelar();
  },
  unir({ a, b }) {
    exigir(sala?.fase === 'revelado', 'No hay respuestas que unir.');
    // Cada grupo se identifica por uno de sus jugadores.
    const ga = sala.grupos.find((g) => g.ids.includes(a));
    const gb = sala.grupos.find((g) => g.ids.includes(b));
    exigir(ga && gb && ga !== gb, 'Elige dos respuestas distintas.');
    ga.ids.push(...gb.ids);
    sala.grupos = sala.grupos.filter((g) => g !== gb);
  },
  separar({ id }) {
    exigir(sala?.fase === 'revelado', 'No hay respuestas que separar.');
    sala.grupos = sala.grupos.flatMap((g) => (g.ids.includes(id) ? agruparExacto(respuestasDe(g.ids)) : [g]));
  },
  reagrupar() {
    exigir(sala?.fase === 'revelado', 'No hay respuestas que agrupar.');
    revelar();
  },
  expulsar({ id }) {
    exigir(sala, 'No hay sala.');
    sala.jugadores = sala.jugadores.filter((j) => j.id !== id);
    sala.grupos.forEach((g) => { g.ids = g.ids.filter((x) => x !== id); });
    sala.grupos = sala.grupos.filter((g) => g.ids.length);
    if (sala.vaca === id) sala.vaca = null;
    revelarSiEstanTodos();
  },
};

async function leerCuerpo(req) {
  let datos = '';
  for await (const trozo of req) {
    datos += trozo;
    exigir(datos.length < 5000, 'Mensaje demasiado largo.');
  }
  try { return Object(JSON.parse(datos || '{}')); } catch { throw new Aviso('Datos no válidos.'); }
}

const servidor = http.createServer(async (req, res) => {
  const json = (codigo, datos) => {
    res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(datos));
  };
  try {
    const ruta = req.url.split('?')[0];
    const esAdmin = sesiones.has(req.headers['x-sesion']);
    const token = req.headers['x-token'];

    if (req.method === 'GET' && (ruta === '/' || ruta === '/admin')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    }
    if (req.method === 'GET' && ruta === '/api/estado') return json(200, estado(token, esAdmin));
    if (req.method === 'POST' && ruta.startsWith('/api/')) {
      const nombre = ruta.slice(5);
      const cuerpo = await leerCuerpo(req);
      if (Object.hasOwn(acciones, nombre)) {
        const yo = sala?.jugadores.find((j) => j.token === token);
        return json(200, acciones[nombre](cuerpo, yo, esAdmin) || {});
      }
      if (Object.hasOwn(accionesAdmin, nombre)) {
        if (!esAdmin) return json(403, { error: 'Entra como administrador.' });
        return json(200, accionesAdmin[nombre](cuerpo) || {});
      }
    }
    json(404, { error: 'No encontrado.' });
  } catch (e) {
    if (e instanceof Aviso) return json(400, { error: e.message });
    console.error(e);
    json(500, { error: 'Error del servidor.' });
  }
});

servidor.listen(PORT, () => {
  console.log('\n  MENTE VACUNA\n');
  console.log(`  Administrador: http://localhost:${PORT}/admin   PIN: ${PIN}`);
  console.log('  Jugadores (misma WiFi):');
  direcciones().forEach((u) => console.log(`    ${u}`));
  console.log('\n  Ctrl+C para terminar.\n');
});
