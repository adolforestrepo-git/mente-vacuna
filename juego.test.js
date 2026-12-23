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
  await pide('crear', { nombre: 'Casa' }, admin);
  const tk = [];
  for (const nombre of ['Ana', 'Beto', 'Caro']) tk.push({ 'X-Token': (await pide('entrar', { nombre })).token });
  assert.equal((await pide('entrar', { nombre: 'ana' })).codigo, 400);

  const jugar = async (n, textos) => {
    await pide('siguiente', { ronda: n - 1 }, admin);
    for (let i = 0; i < 3; i++) {
      const antes = await pide('estado', null, tk[2]);
      assert.equal(antes.sala.fase, 'respondiendo');
      if (i) assert.ok(!JSON.stringify(antes).includes(textos[0]), 'no filtra respuestas');
      assert.equal((await pide('responder', { respuesta: textos[i], ronda: n }, tk[i])).codigo, 200);
    }
    return (await pide('estado')).sala;
  };
  let s = await jugar(1, ['zorro', 'Zorros', 'gato']);
  assert.equal(s.resultado.ganan.length, 0);
  const [a, b, c] = s.jugadores.map((j) => j.id);
  await pide('unir', { a, b }, admin);
  s = (await pide('estado')).sala;
  assert.deepEqual(s.resultado.ganan, [a, b]);
  assert.equal(s.vaca, c);
  for (let n = 2; n <= 7; n++) s = await jugar(n, ['zorro', 'zorro', 'gato']);
  s = await jugar(8, ['zorro', 'gato', 'zorro']); // Ana 8; Beto recibe la vaca
  assert.equal(s.vaca, b);
  assert.deepEqual(s.resultado.ganadores, [a]);
  await pide('siguiente', { ronda: 8 }, admin);
  await pide('siguiente', { ronda: 8 }, admin); // doble clic
  s = (await pide('estado')).sala;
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
  assert.equal((await pide('estado')).sala.vaca, null);
});
