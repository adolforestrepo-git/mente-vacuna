const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { normalizar, agrupar, puntuar } = require('./reglas');

const ronda = (textos, vaca = null) =>
  puntuar(agrupar(textos.map((texto, i) => ({ id: 'j' + i, texto }))), vaca);

test('ignora mayúsculas, tildes y signos, pero respeta la ñ', () => {
  assert.equal(normalizar(' ¡ÁRBOL! '), 'arbol');
  assert.notEqual(normalizar('año'), normalizar('ano'));
  assert.equal(normalizar('pingüino'), 'pinguino');
  assert.equal(normalizar('🐮'), '🐮');
});
const juntas = (a, b) => agrupar([{ id: 1, texto: a }, { id: 2, texto: b }]).length === 1;
test('une pequeñas diferencias de escritura', () => {
  for (const [a, b] of [
    ['la granja', 'Granja'], ['un perro', 'perros'], ['árboles', 'arbol'], ['luz', 'luces'], ['pez', 'los peces'],
    ['coche', 'coches'], ['país', 'países'], ['rey', 'reyes'], ['autobús', 'autobuses'], ['dulce', 'dulces'],
    ['vaca', 'baca'], ['huevo', 'uebo'], ['zapato', 'sapato'], ['queso', 'keso'], ['lluvia', 'yubia'], ['pizza', 'piza'],
    ['Coca-Cola', 'cocacola'], ['jugo de naranja', 'jugo naranja'], ['sal y pimienta', 'pimienta y sal'],
    ['dos', '2'], ['chocolate', 'chcoolate'], ['hamburguesa', 'amburgesa'], ['elefante', 'elefnate'],
    ['helado', 'heladoo'], ['refrigerador', 'refrijerador'], ['perro 🐶', 'perro'], ['pingüino', 'pinguinos'],
  ]) assert.ok(juntas(a, b), a + ' = ' + b);
});
test('no une respuestas distintas', () => {
  for (const [a, b] of [
    ['gato', 'pato'], ['perro', 'perra'], ['hermano', 'hermana'], ['playa', 'plaza'], ['plata', 'planta'],
    ['1990', '1991'], ['dos', 'doce'], ['pera', 'perro'], ['casa roja', 'casa rota'], ['mesa', 'mes'],
    ['perro', 'perrito'], ['rojo', 'roja'], ['sol', 'sal'], ['oro', 'loro'], ['cocina', 'oficina'], ['año', 'ano'],
    ['pan', 'pan con queso'], ['lunes', 'luna'], ['martes', 'marzo'], ['té', 'tú'], ['🐮', '🐶'],
  ]) assert.ok(!juntas(a, b), a + ' ≠ ' + b);
});

test('mayoría puntúa y el único distinto recibe la vaca', () => {
  const r = ronda(['Perro', 'perro', 'gato']);
  assert.deepEqual(r.ganan, ['j0', 'j1']);
  assert.equal(r.vaca, 'j2');
});
test('varios distintos: la vaca no se mueve', () => {
  assert.equal(ronda(['a', 'a', 'b', 'c'], 'j0').vaca, 'j0');
});
test('empate: nadie puntúa, pero el único distinto recibe la vaca', () => {
  const r = ronda(['a', 'a', 'b', 'b', 'c']);
  assert.deepEqual(r.ganan, []);
  assert.equal(r.vaca, 'j4');
});
test('todos distintos: ni puntos ni vaca', () => {
  const r = ronda(['a', 'b', 'c']);
  assert.deepEqual([r.ganan, r.vaca], [[], null]);
});

test('partida completa por la red', async (t) => {
  const url = 'http://127.0.0.1:3987';
  const p = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, PORT: '3987', ADMIN_PIN: '1234' } });
  t.after(() => p.kill());
  await new Promise((r) => p.stdout.once('data', r));
  const pide = async (accion, datos, h = {}) => {
    const r = await fetch(`${url}/api/${accion}`, datos ? { method: 'POST', headers: h, body: JSON.stringify(datos) } : { headers: h });
    return { codigo: r.status, ...(await r.json()) };
  };
  const admin = { 'X-Sesion': (await pide('acceder', { pin: '1234' })).sesion };
  assert.equal((await pide('crear', { nombre: 'x' }, { 'X-Sesion': '1234' })).codigo, 403);
  for (let i = 0; i < 5; i++) assert.equal((await pide('acceder', { pin: '9' })).error, 'PIN incorrecto.');
  assert.match((await pide('acceder', { pin: '1234' })).error, /Demasiados/); // bloqueado; la sesión abierta sigue
  assert.equal((await pide('crear', { nombre: 'Casa', pin: '12' }, admin)).codigo, 400);
  await pide('crear', { nombre: 'Casa', pin: '0427' }, admin);
  assert.match((await pide('entrar', { nombre: 'Colado', pin: '0000' })).error, /PIN de la sala/);
  assert.match((await pide('entrar', { nombre: 'Colado' })).error, /PIN de la sala/);
  const tk = [];
  for (const nombre of ['Ana', 'Beto', 'Caro']) tk.push({ 'X-Token': (await pide('entrar', { nombre, pin: '0427' })).token });
  assert.match((await pide('entrar', { nombre: 'ana', pin: '0427' })).error, /en uso/);
  const fuera = JSON.stringify(await pide('estado'));
  assert.ok(!/Ana|0427/.test(fuera), 'desde fuera no se ven jugadores ni PIN');
  assert.ok(!JSON.stringify(await pide('estado', null, tk[0])).includes('0427'));

  const jugar = async (n, textos) => {
    await pide('siguiente', { ronda: n - 1 }, admin);
    for (let i = 0; i < 3; i++) {
      const antes = await pide('estado', null, tk[2]);
      assert.equal(antes.sala.fase, 'respondiendo');
      if (i) assert.ok(!JSON.stringify(antes).includes(textos[0]), 'no filtra respuestas');
      assert.equal((await pide('responder', { respuesta: textos[i], ronda: n }, tk[i])).codigo, 200);
    }
    return (await pide('estado', null, admin)).sala;
  };
  let s = await jugar(1, ['zorro', 'raposa', 'gato']);
  assert.equal(s.resultado.ganan.length, 0);
  const [a, b, c] = s.jugadores.map((j) => j.id);
  await pide('unir', { a, b }, admin);
  s = (await pide('estado', null, admin)).sala;
  assert.deepEqual(s.resultado.ganan, [a, b]);
  assert.equal(s.vaca, c);
  await pide('separar', { id: a }, admin);
  assert.equal((await pide('estado', null, admin)).sala.resultado.grupos.length, 3);
  await pide('unir', { a, b }, admin);
  for (let n = 2; n <= 7; n++) s = await jugar(n, ['zorro', 'zorro', 'gato']);
  s = await jugar(8, ['zorro', 'gato', 'zorro']); // Ana 8; Beto recibe la vaca
  assert.equal(s.vaca, b);
  assert.deepEqual(s.resultado.ganadores, [a]);
  await pide('siguiente', { ronda: 8 }, admin);
  await pide('siguiente', { ronda: 8 }, admin); // doble clic
  s = (await pide('estado', null, admin)).sala;
  assert.deepEqual([s.ronda, s.vaca, s.jugadores.map((j) => j.puntos)], [1, null, [0, 0, 0]]);

  // Con 8 puntos y la vaca no se gana.
  for (let n = 1; n <= 7; n++) {
    if (n === 1) for (let i = 0; i < 3; i++) await pide('responder', { respuesta: ['sol', 'mar', 'sol'][i], ronda: 1 }, tk[i]);
    else s = await jugar(n, ['zorro', 'zorro', 'zorro']);
  }
  s = await jugar(8, ['luna', 'luna', 'luna']);
  assert.deepEqual(s.resultado.ganadores, [a, c]);
  assert.equal(s.vaca, b);
  await pide('expulsar', { id: b }, admin);
  assert.equal((await pide('estado', null, admin)).sala.vaca, null);

  // Límite de intentos; el administrador puede seguir entrando sin PIN.
  for (let i = 0; i < 20; i++) await pide('entrar', { nombre: 'x', pin: '1111' });
  assert.match((await pide('entrar', { nombre: 'x', pin: '0427' })).error, /Demasiados/);
  assert.equal((await pide('entrar', { nombre: 'Jefe' }, admin)).codigo, 200);
});
