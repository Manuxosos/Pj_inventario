// ── Catálogos: listas de opciones para las entradas de datos ─────────────────
// Toda entrada que sea "una opción" (modelo, RAM, piso, área, proveedor…) se
// elige de una lista que administra el admin; el texto libre queda para
// comentarios, notas, descripciones e identificadores únicos.
//
// Tabla `catalogos` (ver database.js): tipo + valor, con `padre` cuando el
// valor depende de otro (piso → id del edificio, modelo de accesorio →
// categoría) y `meta` (jsonb) para datos extra de cada tipo. El valor es único
// por tipo + padre sin distinguir mayúsculas ni espacios.
//
// Las listas que ya tienen su propia tabla con lógica (ticket_tipos,
// edificios, correo_servicios/dominios, oficinas de Correos) NO se duplican
// acá. Tampoco los estados/categorías que la base valida con CHECK y que el
// código usa en su lógica (estado de equipo, periodicidad de gastos,
// jerarquías…): esos siguen siendo listas fijas.
//
// Para sumar un tipo nuevo (p. ej. los de la ficha del agente) basta con
// registrarlo con registrarTipo(); si no tiene `usos`, igual se puede
// administrar y validar, solo que no hay registros que contar ni renombrar.
const express = require('express');
const { emitir } = require('./eventos');

// Texto normalizado (espacios colapsados) y clave de comparación
const limpiar = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clave = (v) => limpiar(v).toLowerCase();
// Misma clave en SQL (debe coincidir con el índice único de database.js)
const sqlClave = (expr) => `lower(btrim(regexp_replace(${expr}, '\\s+', ' ', 'g')))`;

const CATEGORIAS_ACCESORIO = { audifonos: 'Audífonos', monitores: 'Monitores', celulares: 'Celulares' };
const padreOficina = '(SELECT o.edificio_id::text FROM correo_oficinas o WHERE o.id = t.oficina_id)';

// Cada tipo: nombre visible, grupo (para la pantalla de admin), de qué
// depende (padre) y dónde se usa (tabla.columna) para contar, renombrar y
// unificar. `similitud` decide cómo se agrupan variantes al proponer
// unificaciones ('texto' o 'capacidad').
const TIPOS = {
  marca_modelo: { nombre: 'Marca / modelo', grupo: 'Inventario', similitud: 'texto',
    usos: [{ tabla: 'equipos', col: 'marca_modelo', etiqueta: 'Equipos' }] },
  procesador: { nombre: 'Procesador', grupo: 'Inventario', similitud: 'texto',
    usos: [{ tabla: 'equipos', col: 'procesador', etiqueta: 'Equipos' }] },
  ram: { nombre: 'RAM', grupo: 'Inventario', similitud: 'capacidad',
    usos: [{ tabla: 'equipos', col: 'ram', etiqueta: 'Equipos' }] },
  disco: { nombre: 'Disco duro', grupo: 'Inventario', similitud: 'capacidad',
    usos: [{ tabla: 'equipos', col: 'disco_duro', etiqueta: 'Equipos' }] },
  so: { nombre: 'Sistema operativo', grupo: 'Inventario', similitud: 'texto', sinonimos: [[/windows/g, 'win']],
    usos: [{ tabla: 'equipos', col: 'so', etiqueta: 'Equipos' }] },
  responsable_it: { nombre: 'Responsable IT', grupo: 'Inventario', similitud: 'texto',
    usos: [{ tabla: 'equipos', col: 'team', etiqueta: 'Equipos' }] },
  piso: { nombre: 'Piso', grupo: 'Edificios', padre: 'edificio', similitud: 'texto',
    usos: [
      { tabla: 'equipos', col: 'piso', padre: 't.edificio_id::text', etiqueta: 'Equipos' },
      { tabla: 'tareas', col: 'piso', padre: 't.edificio_id::text', etiqueta: 'Tareas' },
      { tabla: 'correo_personas', col: 'piso', padre: padreOficina, etiqueta: 'Personas (Correos)' },
      { tabla: 'correo_equipos', col: 'piso', padre: padreOficina, etiqueta: 'Equipos de Correos' },
    ] },
  gasto_proveedor: { nombre: 'Proveedor de gastos', grupo: 'Gastos', similitud: 'texto',
    usos: [{ tabla: 'gastos', col: 'proveedor', etiqueta: 'Gastos' }] },
  accesorio_modelo: { nombre: 'Modelo de accesorio', grupo: 'Accesorios', padre: 'categoria', similitud: 'texto',
    usos: [{ tabla: 'accesorios_stock', col: 'modelo', padre: 't.categoria', etiqueta: 'Stock de accesorios' }] },
  area: { nombre: 'Área', grupo: 'Personas', similitud: 'texto',
    usos: [
      { tabla: 'correo_personas', col: 'area', etiqueta: 'Personas (Correos)' },
      { tabla: 'correo_equipos', col: 'area', etiqueta: 'Equipos de Correos' },
    ] },
  mesa: { nombre: 'Equipo / mesa', grupo: 'Personas', similitud: 'texto',
    usos: [{ tabla: 'correo_personas', col: 'equipo', etiqueta: 'Personas (Correos)' }] },
  proyecto: { nombre: 'Proyecto', grupo: 'Personas', similitud: 'texto',
    usos: [{ tabla: 'correo_equipos', col: 'proyecto', etiqueta: 'Equipos de Correos' }] },
  pais: { nombre: 'País', grupo: 'Personas', similitud: 'texto',
    usos: [
      { tabla: 'correo_oficinas', col: 'pais', etiqueta: 'Oficinas (Correos)' },
      { tabla: 'correo_servicios', col: 'pais', etiqueta: 'Dominios (Correos)' },
    ] },
};

const TIPO_VALIDO = /^[a-z][a-z0-9_]{1,40}$/;
function registrarTipo(tipo, def) {
  if (!TIPO_VALIDO.test(tipo)) throw new Error(`Tipo de catálogo inválido: ${tipo}`);
  TIPOS[tipo] = { similitud: 'texto', usos: [], grupo: 'Otros', ...def };
}
const defTipo = (tipo) => TIPOS[tipo] || { nombre: tipo, grupo: 'Otros', similitud: 'texto', usos: [] };

// Historial de los registros que cambian al renombrar o unificar
const HISTORIAL = {
  equipos: async (db, filas, col, nuevo, usuario, nota) => {
    for (const f of filas) {
      await db.query(
        `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, nota, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [f.id, f.id_activo || f.numero_serie || String(f.id), usuario.id ?? null, usuario.nombre || usuario.usuario || '', col, f.ant ?? '', nuevo, nota, f.edificio_id]);
    }
  },
  correo_personas: async (db, filas, col, nuevo, usuario, nota) => {
    for (const f of filas) {
      await db.query(
        `INSERT INTO correo_historial (persona_id, persona_nombre, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [f.id, f.nombre || '', usuario.id ?? null, usuario.nombre || usuario.usuario || '', col, f.ant ?? '', `${nuevo} (${nota})`]);
    }
  },
};
const COLS_HISTORIAL = { equipos: 't.id_activo, t.numero_serie, t.edificio_id', correo_personas: 't.nombre' };

// ── Similitud: agrupa variantes para proponer unificaciones ─────────────────
const sinTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
function claveSimilitud(tipo, valor) {
  const def = defTipo(tipo);
  let s = sinTildes(clave(valor));
  if (def.similitud === 'capacidad') {
    const m = /(\d+(?:[.,]\d+)?)\s*(tb|t\b|gb|g\b|mb)?/.exec(s);
    if (m) {
      const n = Math.round(parseFloat(m[1].replace(',', '.')));
      const u = m[2]?.startsWith('t') ? 'TB' : m[2] === 'mb' ? 'MB' : 'GB';
      return `${n}${u}`;
    }
  }
  for (const [rx, rep] of def.sinonimos || []) s = s.replace(rx, rep);
  return s.replace(/[^a-z0-9]/g, '');
}

// ── Lectura de valores en uso en los registros ──────────────────────────────
// Devuelve [{ valor (texto exacto guardado), padre, n, tabla }]
async function valoresEnUso(db, tipo) {
  const out = [];
  for (const u of defTipo(tipo).usos) {
    const { rows } = await db.query(
      `SELECT t.${u.col} AS valor, ${u.padre ? `${u.padre}` : `''`} AS padre, COUNT(*)::int AS n
       FROM ${u.tabla} t WHERE t.${u.col} IS NOT NULL AND btrim(t.${u.col}) <> '' GROUP BY 1, 2`);
    for (const r of rows) out.push({ valor: r.valor, padre: r.padre ?? '', n: r.n, tabla: u.tabla, etiqueta: u.etiqueta });
  }
  return out;
}

const ordenNatural = (a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });

// ── Siembra (una sola vez por tipo) ─────────────────────────────────────────
// Lee los valores distintos que ya hay en la base, agrupa las variantes de
// mayúsculas/espacios en un solo valor del catálogo (el más usado, limpio) y
// NO toca los registros. Un tipo ya sembrado no se vuelve a sembrar aunque
// el admin borre valores (quedan anotados en catalogos_sembrados).
async function sembrar(db) {
  let total = 0;
  for (const tipo of Object.keys(TIPOS)) {
    const { rowCount } = await db.query('SELECT 1 FROM catalogos_sembrados WHERE tipo = $1', [tipo]);
    if (rowCount) continue;
    const grupos = new Map(); // padre|clave -> { padre, variantes: Map(texto -> n) }
    for (const r of await valoresEnUso(db, tipo)) {
      const txt = limpiar(r.valor);
      const k = `${r.padre}|${clave(txt)}`;
      if (!grupos.has(k)) grupos.set(k, { padre: r.padre, variantes: new Map() });
      const g = grupos.get(k).variantes;
      g.set(txt, (g.get(txt) || 0) + r.n);
    }
    for (const v of defTipo(tipo).inicial || []) {
      const k = `|${clave(v)}`;
      if (!grupos.has(k)) grupos.set(k, { padre: '', variantes: new Map([[limpiar(v), 0]]) });
    }
    const filas = [...grupos.values()].map(g => ({ padre: g.padre, valor: [...g.variantes].sort((a, b) => b[1] - a[1])[0][0] }));
    filas.sort((a, b) => ordenNatural(a.padre, b.padre) || ordenNatural(a.valor, b.valor));
    let orden = 0;
    for (const f of filas) {
      const { rowCount: n } = await db.query(
        `INSERT INTO catalogos (tipo, valor, padre, orden) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [tipo, f.valor, f.padre, ++orden]);
      total += n;
    }
    await db.query('INSERT INTO catalogos_sembrados (tipo) VALUES ($1) ON CONFLICT DO NOTHING', [tipo]);
    if (filas.length) console.log(`Catálogo "${tipo}" sembrado con ${filas.length} valor(es) desde los datos actuales.`);
  }
  return total;
}

// ── Validación de un valor contra el catálogo ───────────────────────────────
// - vacío: se acepta (los campos parametrizados no son obligatorios);
// - igual (sin distinguir mayúsculas/espacios) al valor que ya tenía el
//   registro: se acepta tal cual, para no romper registros viejos;
// - si está en el catálogo activo: se guarda con la escritura del catálogo;
// - si no: error 400 con un mensaje claro.
function errorCatalogo(msg) { return Object.assign(new Error(msg), { status: 400, msg }); }

async function buscarValor(db, tipo, valor, padre = '') {
  const { rows: [fila] } = await db.query(
    `SELECT * FROM catalogos WHERE tipo = $1 AND padre = $2 AND ${sqlClave('valor')} = $3`,
    [tipo, String(padre ?? ''), clave(valor)]);
  return fila || null;
}

// `conservar`: si coincide con el catálogo, devuelve la escritura recibida
// (no la del catálogo), para no cambiar registros que ya la usan.
async function validarValor(db, tipo, valor, { padre = '', anterior, conservar = false } = {}) {
  const v = limpiar(valor);
  if (!v) return '';
  if (anterior != null && clave(anterior) === clave(v)) return valor;
  const fila = await buscarValor(db, tipo, v, padre);
  if (fila && fila.activo) return conservar ? valor : fila.valor;
  const def = defTipo(tipo);
  const motivo = fila ? 'está desactivado en' : 'no está en';
  throw errorCatalogo(`«${v}» ${motivo} el catálogo de ${def.nombre}${def.padre === 'edificio' ? ' de este edificio' : ''}. Elige un valor de la lista o pide al admin que lo agregue.`);
}

// Valida varios campos de un body. campos: [[campoBody, tipo, padre?]].
// `anterior` es el registro previo (al editar). Reemplaza en `body` el valor
// por la escritura del catálogo. Lanza { status: 400, msg } si alguno falla.
async function validarCampos(db, body, campos, anterior = null) {
  for (const [campo, tipo, padre] of campos) {
    if (body[campo] === undefined || body[campo] === null) continue;
    body[campo] = await validarValor(db, tipo, body[campo], { padre: padre ?? '', anterior: anterior ? anterior[campo] : undefined });
  }
}

// Campos de equipos que se validan (el piso depende del edificio)
const camposEquipo = (edificioId) => [
  ['marca_modelo', 'marca_modelo'], ['procesador', 'procesador'], ['ram', 'ram'], ['disco_duro', 'disco'],
  ['so', 'so'], ['team', 'responsable_it'], ['piso', 'piso', String(edificioId ?? '')],
];

// ¿Qué valores de un lote (importación) no están en el catálogo? Para la
// vista previa: no falla, solo informa. items: [{ campo, tipo, valor, padre, fila }]
async function desconocidos(db, items) {
  const cache = new Map();
  const out = new Map();
  for (const it of items) {
    const v = limpiar(it.valor);
    if (!v) continue;
    const k = `${it.tipo}|${it.padre ?? ''}|${clave(v)}`;
    if (!cache.has(k)) cache.set(k, await buscarValor(db, it.tipo, v, it.padre ?? ''));
    const fila = cache.get(k);
    if (fila && fila.activo) continue;
    if (!out.has(k)) out.set(k, { campo: it.campo, tipo: it.tipo, nombre: defTipo(it.tipo).nombre, valor: v, filas: [] });
    out.get(k).filas.push(it.fila);
  }
  return [...out.values()];
}

// ── Usos de un valor (para renombrar/desactivar) ────────────────────────────
const condPadre = (u, idx) => (u.padre ? ` AND (${u.padre}) IS NOT DISTINCT FROM $${idx}` : '');

async function usosDe(db, tipo, valor, padre) {
  const detalle = [];
  let total = 0;
  for (const u of defTipo(tipo).usos) {
    const params = [clave(valor)];
    if (u.padre) params.push(padre === '' ? null : padre);
    const { rows: [{ n }] } = await db.query(
      `SELECT COUNT(*)::int AS n FROM ${u.tabla} t WHERE ${sqlClave(`t.${u.col}`)} = $1${condPadre(u, 2)}`, params);
    if (n) detalle.push({ tabla: u.tabla, etiqueta: u.etiqueta, n });
    total += n;
  }
  return { total, detalle };
}

// Cambia en los registros los valores dados por `nuevo`. `porClave`: compara
// sin mayúsculas/espacios (renombrar); si no, por texto exacto (unificar).
async function reemplazarEnRegistros(db, tipo, padre, valores, nuevo, usuario, nota, porClave) {
  let total = 0;
  for (const u of defTipo(tipo).usos) {
    const lista = porClave ? [...new Set(valores.map(clave))] : valores;
    const params = [lista];
    if (u.padre) params.push(padre === '' ? null : padre);
    const cond = `${porClave ? sqlClave(`t.${u.col}`) : `t.${u.col}`} = ANY($1::text[])${condPadre(u, 2)} AND t.${u.col} IS DISTINCT FROM $${params.length + 1}`;
    params.push(nuevo);
    const extra = COLS_HISTORIAL[u.tabla] ? `, ${COLS_HISTORIAL[u.tabla]}` : '';
    const { rows } = await db.query(`SELECT t.id, t.${u.col} AS ant${extra} FROM ${u.tabla} t WHERE ${cond}`, params);
    if (!rows.length) continue;
    await db.query(`UPDATE ${u.tabla} SET ${u.col} = $1 WHERE id = ANY($2::int[])`, [nuevo, rows.map(r => r.id)]);
    if (HISTORIAL[u.tabla]) await HISTORIAL[u.tabla](db, rows, u.col, nuevo, usuario, nota);
    total += rows.length;
  }
  return total;
}

// ── Revisión de un tipo: valores fuera del catálogo y variantes a unificar ──
async function revision(db, tipo) {
  const enUso = await valoresEnUso(db, tipo);
  const { rows: cat } = await db.query('SELECT * FROM catalogos WHERE tipo = $1', [tipo]);
  const catPorClave = new Map(cat.map(c => [`${c.padre}|${clave(c.valor)}`, c]));

  // Usos por valor del catálogo (por clave) y fuera del catálogo
  const usos = {};
  const fuera = new Map();
  // Por valor exacto (para unificar): padre|texto -> n
  const exactos = new Map();
  for (const r of enUso) {
    const k = `${r.padre}|${clave(r.valor)}`;
    const c = catPorClave.get(k);
    if (c) usos[c.id] = (usos[c.id] || 0) + r.n;
    else {
      if (!fuera.has(k)) fuera.set(k, { valor: limpiar(r.valor), padre: r.padre, n: 0 });
      fuera.get(k).n += r.n;
    }
    const ke = `${r.padre}|${r.valor}`;
    exactos.set(ke, { valor: r.valor, padre: r.padre, n: (exactos.get(ke)?.n || 0) + r.n });
  }
  // Valores del catálogo sin uso también entran en los grupos (para fusionarlos)
  for (const c of cat) {
    const ke = `${c.padre}|${c.valor}`;
    if (!exactos.has(ke)) exactos.set(ke, { valor: c.valor, padre: c.padre, n: 0 });
  }

  // Grupos de variantes: misma clave de similitud dentro del mismo padre,
  // con más de una escritura distinta
  const grupos = new Map();
  for (const e of exactos.values()) {
    const k = `${e.padre}|${claveSimilitud(tipo, e.valor)}`;
    if (!grupos.has(k)) grupos.set(k, { padre: e.padre, variantes: [] });
    const c = catPorClave.get(`${e.padre}|${clave(e.valor)}`);
    grupos.get(k).variantes.push({ valor: e.valor, n: e.n, enCatalogo: !!c && c.valor === e.valor, activo: c ? c.activo : null });
  }
  const propuestas = [];
  for (const g of grupos.values()) {
    if (g.variantes.length < 2) continue;
    g.variantes.sort((a, b) => (b.enCatalogo && b.activo) - (a.enCatalogo && a.activo) || b.n - a.n);
    const destino = limpiar(g.variantes[0].valor);
    propuestas.push({ padre: g.padre, destino, variantes: g.variantes, registros: g.variantes.filter(v => v.valor !== destino).reduce((s, v) => s + v.n, 0) });
  }
  propuestas.sort((a, b) => b.registros - a.registros);
  return {
    usos,
    fuera: [...fuera.values()].sort((a, b) => b.n - a.n),
    grupos: propuestas,
  };
}

// ── Router /api/catalogos ───────────────────────────────────────────────────
function catalogosRouter({ pool, error500, requireRol }) {
  const r = express.Router();
  const soloAdmin = requireRol('admin');
  const fallo = (res, err) => {
    if (err.status) return res.status(err.status).json({ error: err.msg || err.message });
    if (err.code === '23505') return res.status(400).json({ error: 'Ese valor ya existe en el catálogo' });
    error500(res, err);
  };
  const tiposPublicos = () => Object.fromEntries(Object.entries(TIPOS).map(([k, d]) => [k, {
    nombre: d.nombre, grupo: d.grupo, padre: d.padre || null, descripcion: d.descripcion || '',
    usadoEn: [...new Set(d.usos.map(u => u.etiqueta))],
  }]));

  // GET /api/catalogos            → { tipos, valores: { tipo: [...] }, padres }
  // GET /api/catalogos?tipo=piso  → [...]
  // Cualquier usuario autenticado. Solo el admin ve los desactivados.
  r.get('/', async (req, res) => {
    try {
      const esAdmin = req.user?.rol === 'admin';
      const params = [];
      let q = 'SELECT id, tipo, valor, padre, orden, activo, meta FROM catalogos WHERE 1=1';
      if (!esAdmin) q += ' AND activo';
      if (req.query.tipo) { params.push(String(req.query.tipo)); q += ` AND tipo = $${params.length}`; }
      q += ' ORDER BY tipo, padre, orden, valor';
      const { rows } = await pool.query(q, params);
      if (req.query.tipo) return res.json(rows);
      const valores = {};
      for (const t of Object.keys(TIPOS)) valores[t] = [];
      for (const f of rows) (valores[f.tipo] ||= []).push(f);
      const { rows: eds } = await pool.query('SELECT id::text AS valor, nombre FROM edificios ORDER BY nombre');
      res.json({
        tipos: tiposPublicos(),
        valores,
        padres: { edificio: eds, categoria: Object.entries(CATEGORIAS_ACCESORIO).map(([valor, nombre]) => ({ valor, nombre })) },
      });
    } catch (err) { error500(res, err); }
  });

  // ── Solicitudes de valores nuevos (IT → admin) ────────────────────────────
  r.get('/solicitudes', requireRol('admin', 'it'), async (req, res) => {
    try {
      const params = [];
      let q = `SELECT s.*, e.nombre AS edificio_nombre FROM catalogo_solicitudes s LEFT JOIN edificios e ON e.id = s.edificio_id WHERE 1=1`;
      if (req.user.rol !== 'admin') { params.push(req.user.id); q += ` AND s.usuario_id = $${params.length}`; }
      if (req.query.estado) { params.push(String(req.query.estado)); q += ` AND s.estado = $${params.length}`; }
      q += ' ORDER BY (s.estado = \'pendiente\') DESC, s.created_at DESC LIMIT 200';
      const { rows } = await pool.query(q, params);
      res.json(rows.map(s => ({ ...s, tipo_nombre: defTipo(s.tipo).nombre })));
    } catch (err) { error500(res, err); }
  });

  r.post('/solicitudes', requireRol('admin', 'it'), async (req, res) => {
    try {
      const tipo = String(req.body.tipo || '');
      const valor = limpiar(req.body.valor);
      const padre = String(req.body.padre ?? '');
      if (!TIPOS[tipo]) return res.status(400).json({ error: 'Catálogo desconocido' });
      if (!valor) return res.status(400).json({ error: 'Escribe el valor que falta' });
      if (valor.length > 120) return res.status(400).json({ error: 'El valor es demasiado largo (máximo 120 caracteres)' });
      const ya = await buscarValor(pool, tipo, valor, padre);
      if (ya?.activo) return res.status(400).json({ error: `«${ya.valor}» ya está en la lista` });
      const { rows: [dup] } = await pool.query(
        `SELECT id FROM catalogo_solicitudes WHERE estado = 'pendiente' AND tipo = $1 AND padre = $2 AND ${sqlClave('valor')} = $3`,
        [tipo, padre, clave(valor)]);
      if (dup) return res.json({ id: dup.id, yaPedido: true });
      const { rows: [s] } = await pool.query(
        `INSERT INTO catalogo_solicitudes (tipo, padre, valor, nota, contexto, usuario_id, usuario_nombre, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [tipo, padre, valor, limpiar(req.body.nota).slice(0, 500), limpiar(req.body.contexto).slice(0, 200),
         req.user.id ?? null, req.user.nombre || req.user.usuario || '', req.user.edificio_id ?? null]);
      emitir('catalogo_solicitud', { solicitud_id: s.id, tipo, catalogo: defTipo(tipo).nombre, valor, nota: s.nota, contexto: s.contexto,
        edificio_id: s.edificio_id, usuario: s.usuario_nombre });
      res.status(201).json(s);
    } catch (err) { fallo(res, err); }
  });

  // PUT /solicitudes/:id { accion: 'aprobar'|'rechazar', valor?, respuesta? }
  r.put('/solicitudes/:id', soloAdmin, async (req, res) => {
    try {
      const { rows: [s] } = await pool.query('SELECT * FROM catalogo_solicitudes WHERE id = $1', [req.params.id]);
      if (!s) return res.status(404).json({ error: 'No encontrado' });
      if (s.estado !== 'pendiente') return res.status(400).json({ error: 'Esa solicitud ya se resolvió' });
      const accion = req.body.accion;
      if (!['aprobar', 'rechazar'].includes(accion)) return res.status(400).json({ error: 'Acción inválida' });
      let fila = null;
      if (accion === 'aprobar') {
        const valor = limpiar(req.body.valor || s.valor);
        if (!valor) return res.status(400).json({ error: 'Falta el valor' });
        fila = await buscarValor(pool, s.tipo, valor, s.padre);
        if (fila && !fila.activo) fila = (await pool.query('UPDATE catalogos SET activo = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *', [fila.id])).rows[0];
        if (!fila) {
          fila = (await pool.query(
            `INSERT INTO catalogos (tipo, valor, padre, orden)
             VALUES ($1,$2,$3,(SELECT COALESCE(MAX(orden),0)+1 FROM catalogos WHERE tipo = $1 AND padre = $3)) RETURNING *`,
            [s.tipo, valor, s.padre])).rows[0];
        }
      }
      await pool.query(
        `UPDATE catalogo_solicitudes SET estado = $1, resuelto_por = $2, resuelto_en = NOW(), respuesta = $3 WHERE id = $4`,
        [accion === 'aprobar' ? 'aprobada' : 'rechazada', req.user.nombre || req.user.usuario || '', limpiar(req.body.respuesta).slice(0, 500), s.id]);
      res.json({ ok: true, valor: fila });
    } catch (err) { fallo(res, err); }
  });

  // ── Administración (solo admin) ───────────────────────────────────────────
  // GET /revision?tipo= → usos por valor, valores en uso fuera del catálogo y
  // propuestas de unificación (vista previa: no cambia nada)
  r.get('/revision', soloAdmin, async (req, res) => {
    try {
      const tipo = String(req.query.tipo || '');
      if (!TIPO_VALIDO.test(tipo)) return res.status(400).json({ error: 'Catálogo desconocido' });
      res.json(await revision(pool, tipo));
    } catch (err) { error500(res, err); }
  });

  // POST /unificar { tipo, grupos: [{ padre, destino, valores: [texto exacto] }] }
  // Cambia en los registros cada variante por el destino, deja el destino en
  // el catálogo y quita del catálogo las variantes que quedaron sin uso.
  r.post('/unificar', soloAdmin, async (req, res) => {
    const tipo = String(req.body.tipo || '');
    const grupos = Array.isArray(req.body.grupos) ? req.body.grupos : [];
    if (!TIPOS[tipo]) return res.status(400).json({ error: 'Catálogo desconocido' });
    if (!grupos.length) return res.status(400).json({ error: 'No hay grupos para unificar' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let registros = 0, quitados = 0;
      for (const g of grupos) {
        const destino = limpiar(g.destino);
        const padre = String(g.padre ?? '');
        const valores = (Array.isArray(g.valores) ? g.valores : []).map(String).filter(v => v !== destino);
        if (!destino || !valores.length) continue;
        registros += await reemplazarEnRegistros(client, tipo, padre, valores, destino, req.user, 'Unificación de catálogo', false);
        let fila = await buscarValor(client, tipo, destino, padre);
        if (!fila) {
          fila = (await client.query(
            `INSERT INTO catalogos (tipo, valor, padre, orden) VALUES ($1,$2,$3,(SELECT COALESCE(MAX(orden),0)+1 FROM catalogos WHERE tipo = $1 AND padre = $3)) RETURNING *`,
            [tipo, destino, padre])).rows[0];
        } else {
          await client.query('UPDATE catalogos SET valor = $1, activo = TRUE, updated_at = NOW() WHERE id = $2', [destino, fila.id]);
        }
        // Variantes del catálogo (otra clave) que quedaron sin uso → fuera
        for (const v of valores) {
          const c = await buscarValor(client, tipo, v, padre);
          if (!c || c.id === fila.id) continue;
          const u = await usosDe(client, tipo, c.valor, padre);
          if (u.total === 0) { await client.query('DELETE FROM catalogos WHERE id = $1', [c.id]); quitados++; }
        }
      }
      await client.query('COMMIT');
      res.json({ ok: true, registros, quitados });
    } catch (err) { await client.query('ROLLBACK').catch(() => {}); fallo(res, err); }
    finally { client.release(); }
  });

  // PUT /orden { ids: [...] } — el orden de la lista es el de `ids`
  r.put('/orden', soloAdmin, async (req, res) => {
    const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
    if (!ids.length) return res.status(400).json({ error: 'Falta el orden' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [i, id] of ids.entries()) await client.query('UPDATE catalogos SET orden = $1, updated_at = NOW() WHERE id = $2', [i + 1, id]);
      await client.query('COMMIT');
      res.json({ ok: true });
    } catch (err) { await client.query('ROLLBACK').catch(() => {}); error500(res, err); }
    finally { client.release(); }
  });

  // POST / { tipo, valor, padre?, meta? } — si existía desactivado, se reactiva
  r.post('/', soloAdmin, async (req, res) => {
    try {
      const tipo = String(req.body.tipo || '');
      const valor = limpiar(req.body.valor);
      const padre = String(req.body.padre ?? '');
      if (!TIPO_VALIDO.test(tipo)) return res.status(400).json({ error: 'Catálogo inválido' });
      if (!valor) return res.status(400).json({ error: 'El valor no puede quedar vacío' });
      if (valor.length > 120) return res.status(400).json({ error: 'El valor es demasiado largo (máximo 120 caracteres)' });
      if (defTipo(tipo).padre && !padre) return res.status(400).json({ error: `Elige primero ${defTipo(tipo).padre === 'edificio' ? 'el edificio' : 'la categoría'}` });
      const ya = await buscarValor(pool, tipo, valor, padre);
      if (ya?.activo) return res.status(400).json({ error: `«${ya.valor}» ya está en la lista` });
      if (ya) {
        const { rows: [f] } = await pool.query('UPDATE catalogos SET activo = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *', [ya.id]);
        return res.json({ ...f, reactivado: true });
      }
      const meta = req.body.meta && typeof req.body.meta === 'object' ? req.body.meta : {};
      const { rows: [f] } = await pool.query(
        `INSERT INTO catalogos (tipo, valor, padre, meta, orden)
         VALUES ($1,$2,$3,$4,(SELECT COALESCE(MAX(orden),0)+1 FROM catalogos WHERE tipo = $1 AND padre = $3)) RETURNING *`,
        [tipo, valor, padre, meta]);
      res.status(201).json(f);
    } catch (err) { fallo(res, err); }
  });

  // GET /:id/usos — cuántos registros usan el valor (y dónde)
  r.get('/:id/usos', soloAdmin, async (req, res) => {
    try {
      const { rows: [f] } = await pool.query('SELECT * FROM catalogos WHERE id = $1', [req.params.id]);
      if (!f) return res.status(404).json({ error: 'No encontrado' });
      res.json(await usosDe(pool, f.tipo, f.valor, f.padre));
    } catch (err) { error500(res, err); }
  });

  // PUT /:id { valor?, activo?, meta?, aplicar? } — renombrar (con `aplicar`
  // también cambia los registros que usan el valor), activar/desactivar.
  // Renombrar a un valor que ya existe es fusionar: requiere `aplicar`.
  r.put('/:id', soloAdmin, async (req, res) => {
    const client = await pool.connect();
    try {
      const { rows: [f] } = await client.query('SELECT * FROM catalogos WHERE id = $1', [req.params.id]);
      if (!f) return res.status(404).json({ error: 'No encontrado' });
      await client.query('BEGIN');
      let resultado = { ok: true, registros: 0 };
      if (req.body.valor !== undefined && limpiar(req.body.valor) !== f.valor) {
        const nuevo = limpiar(req.body.valor);
        if (!nuevo) throw errorCatalogo('El valor no puede quedar vacío');
        if (nuevo.length > 120) throw errorCatalogo('El valor es demasiado largo (máximo 120 caracteres)');
        const otro = await buscarValor(client, f.tipo, nuevo, f.padre);
        if (otro && otro.id !== f.id) {
          if (!req.body.aplicar) throw errorCatalogo(`«${otro.valor}» ya existe: para fusionar ambos valores confirma que se actualicen los registros.`);
          resultado.registros = await reemplazarEnRegistros(client, f.tipo, f.padre, [f.valor], otro.valor, req.user, `Fusión de «${f.valor}» en «${otro.valor}»`, true);
          await client.query('UPDATE catalogos SET activo = TRUE, updated_at = NOW() WHERE id = $1', [otro.id]);
          await client.query('DELETE FROM catalogos WHERE id = $1', [f.id]);
          await client.query('COMMIT');
          return res.json({ ...resultado, fusionado: otro.id });
        }
        if (req.body.aplicar) {
          resultado.registros = await reemplazarEnRegistros(client, f.tipo, f.padre, [f.valor], nuevo, req.user, `Renombrado de «${f.valor}» a «${nuevo}»`, true);
        }
        await client.query('UPDATE catalogos SET valor = $1, updated_at = NOW() WHERE id = $2', [nuevo, f.id]);
      }
      if (typeof req.body.activo === 'boolean') await client.query('UPDATE catalogos SET activo = $1, updated_at = NOW() WHERE id = $2', [req.body.activo, f.id]);
      if (req.body.meta && typeof req.body.meta === 'object') await client.query('UPDATE catalogos SET meta = $1, updated_at = NOW() WHERE id = $2', [req.body.meta, f.id]);
      await client.query('COMMIT');
      res.json(resultado);
    } catch (err) { await client.query('ROLLBACK').catch(() => {}); fallo(res, err); }
    finally { client.release(); }
  });

  // DELETE /:id — si el valor está en uso no se borra: se desactiva (deja de
  // ofrecerse, pero los registros que lo tienen lo conservan)
  r.delete('/:id', soloAdmin, async (req, res) => {
    try {
      const { rows: [f] } = await pool.query('SELECT * FROM catalogos WHERE id = $1', [req.params.id]);
      if (!f) return res.status(404).json({ error: 'No encontrado' });
      const u = await usosDe(pool, f.tipo, f.valor, f.padre);
      if (u.total > 0) {
        await pool.query('UPDATE catalogos SET activo = FALSE, updated_at = NOW() WHERE id = $1', [f.id]);
        return res.json({ ok: true, desactivado: true, usos: u.total });
      }
      await pool.query('DELETE FROM catalogos WHERE id = $1', [f.id]);
      res.json({ ok: true, borrado: true });
    } catch (err) { error500(res, err); }
  });

  return r;
}

module.exports = {
  TIPOS, registrarTipo, sembrar, validarValor, validarCampos, camposEquipo, desconocidos,
  catalogosRouter, limpiar, clave, claveSimilitud, revision, usosDe, reemplazarEnRegistros,
};
