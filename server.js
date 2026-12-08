const express   = require('express');
const cors      = require('cors');
const path      = require('path');
const fs        = require('fs');
const bcrypt    = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
require('dotenv').config();

const { pool, initPromise } = require('./database');
const { login, verificarToken, esSuperAdmin, PERMISOS_AREA, permisoDef, nivelCorreos, usuarioActual } = require('./auth');
const { construirWorkbookInventario } = require('./excelInventario');
const personasReg = require('./personas');
const fichaAgente = require('./fichaAgente');
const activos = require('./activos');
const catalogos = require('./catalogos');
const { construirWorkbookGastos } = require('./excelGastos');
const { construirWorkbookBajas } = require('./excelBajas');
const { emitir } = require('./eventos');
const telegramAvisos = require('./telegramAvisos');
const action1 = require('./action1');

const app = express();

const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',').map(s => s.trim());
app.use(cors({ origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins }));
// La foto del documento de identidad (ficha del agente) se sube en base64 y
// tiene su propio límite (8 MB), que se aplica en esa ruta después del login.
const jsonNormal = express.json({ limit: '1mb' });
const RUTA_DOCUMENTO = /^\/api\/fichas\/\d+\/documentos\/?$/;
app.use((req, res, next) => (req.method === 'POST' && RUTA_DOCUMENTO.test(req.path) ? next() : jsonNormal(req, res, next)));

// ── Middleware de roles ───────────────────────────────────────────────────────
function requireRol(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.rol)) {
      return res.status(403).json({ error: 'No tienes permisos para esta acción' });
    }
    next();
  };
}

// Permiso de "Botón Mágico" (wipe remoto): admin siempre, o una cuenta
// puntual marcada con puede_wipe. Se revisa siempre contra la base de datos
// en el momento, no contra el JWT (que puede durar hasta 8hs desactualizado),
// porque esto dispara un borrado irreversible de un equipo real.
async function requirePuedeWipe(req, res, next) {
  try {
    const { rows } = await pool.query('SELECT rol, puede_wipe, activo FROM usuarios WHERE id = $1', [req.user.id]);
    const u = rows[0];
    if (!u || !u.activo || (u.rol !== 'admin' && !u.puede_wipe)) {
      return res.status(403).json({ error: 'No tienes permisos para esta acción' });
    }
    next();
  } catch (err) {
    error500(res, err);
  }
}

// ── Alcance por edificio (Fase 2) ─────────────────────────────────────────────
// Punto único de decisión de a qué edificio limitar cada consulta. Un usuario
// con edificio_id fijo (IT, o un observador limitado a un edificio) siempre
// queda filtrado a ese edificio, sin excepción — el parámetro ?edificio= se
// ignora en ese caso. Un usuario con edificio_id = NULL (admin, observador
// global) ve todos por defecto, o uno específico si lo pide con ?edificio=ID.
function scopeEdificio(req) {
  if (req.user.edificio_id != null) return req.user.edificio_id;
  const q = parseInt(req.query.edificio);
  return Number.isInteger(q) ? q : null;
}

// ── Helper parámetros pg ──────────────────────────────────────────────────────
function mkParams() {
  const params = [];
  const add = v => { params.push(v); return `$${params.length}`; };
  return { params, add };
}

// Errores 500 (imprevistos): se loguean con detalle en el servidor pero al
// cliente se le devuelve un mensaje genérico, para no filtrar nombres de
// tablas/columnas u otros detalles internos de Postgres.
function error500(res, err) {
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor' });
}

const ACCESORIO_COLS  = ['cargador','mouse','audifonos','monitor','estuche','adaptador_tplink'];
const EQUIPO_FIELDS   = [
  'id_activo','cargador','id_ex','team','marca_modelo','procesador',
  'ram','disco_duro','so','numero_serie','usuario','estado',
  'observacion','responsable','audifonos','mouse','monitor',
  'adaptador_tplink','estuche','piso',
];

// ── Login (público) ───────────────────────────────────────────────────────────
// Limita intentos de login por IP para frenar fuerza bruta contra las cuentas
// de la app. Nginx corre delante como proxy y solo agrega X-Real-IP (no
// X-Forwarded-For), por eso se usa un keyGenerator propio en vez de req.ip.
const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.headers['x-real-ip'] || req.ip),
  message: { error: 'Demasiados intentos de inicio de sesión. Prueba de nuevo en unos minutos.' },
});

app.post('/api/login', loginLimiter, async (req, res) => {
  try {
    const { usuario, password } = req.body;
    const token = await login(usuario, password);
    if (!token) return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    res.json({ token });
  } catch (err) {
    if (err.bloqueado) return res.status(423).json({ error: err.message });
    error500(res, err);
  }
});

// ── Rutas protegidas (requieren token) ────────────────────────────────────────
app.use('/api', verificarToken);

// El encargado de credenciales (rol "credenciales") solo trabaja sus
// tickets: cargar los accesos de CRM, CROCO y VOISO de los agentes nuevos.
// Todo lo demás de la API le queda cerrado (el router de tickets además
// le filtra solo los tickets de credenciales).
app.use('/api', (req, res, next) => {
  if (req.user?.rol !== 'credenciales') return next();
  if (req.path === '/cola' || req.path.startsWith('/cola/')) return next();
  res.status(403).json({ error: 'Tu usuario solo gestiona credenciales de agentes' });
});

// El observador ve todo lo del admin (en su edificio si tiene uno fijo) pero
// no cambia nada: cualquier escritura se rechaza aquí, antes de cada ruta.
const LECTURA = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use('/api', (req, res, next) => {
  if (req.user?.rol !== 'observador' || LECTURA.has(req.method)) return next();
  // Excepción puntual: "Botón Mágico" permite que una cuenta observadora
  // marcada con puede_wipe dispare un wipe (POST) — requirePuedeWipe valida
  // el permiso real contra la base antes de hacer nada.
  if (req.path === '/boton-magico/wipe') return next();
  res.status(403).json({ error: 'Tu rol es de solo lectura.' });
});
// Pantallas del admin que el observador puede mirar (solo GET)
function leerAdmin(req, res, next) {
  const rol = req.user?.rol;
  if (rol === 'admin' || (rol === 'observador' && LECTURA.has(req.method))) return next();
  return res.status(403).json({ error: 'No tienes permisos para esta acción' });
}

// Construye el WHERE + params de equipos a partir de los filtros de la
// query string. Se comparte entre GET /api/equipos y GET /api/exportar
// para que "exportar" respete exactamente los mismos filtros aplicados.
function buildEquiposQuery(query, edificioId) {
  const { piso, estado, estadoIn, search, ram, modelo, accesorio, responsable } = query;
  const { params, add } = mkParams();
  let q = 'SELECT * FROM equipos WHERE eliminado_en IS NULL';

  if (edificioId != null) q += ` AND edificio_id = ${add(edificioId)}`;
  if (piso)   q += ` AND piso = ${add(piso)}`;
  if (estado) q += ` AND estado = ${add(estado)}`;
  if (responsable) q += ` AND UPPER(TRIM(responsable)) = ${add(responsable.trim().toUpperCase())}`;
  if (estadoIn) {
    const vals = estadoIn.split(',').map(s => s.trim()).filter(Boolean);
    if (vals.length) q += ` AND estado IN (${vals.map(v => add(v)).join(',')})`;
  }
  if (ram) {
    // "16GB" agrupa todas las formas en que el Excel escribe esa capacidad
    // ("16 GB", "16.00GB", "16 GB RAM"...): se compara el primer número.
    // Debe coincidir con grupoRam() de frontend/src/semantica.js.
    const gb = /^(\d+)GB$/.exec(ram);
    if (gb) q += ` AND ROUND(SUBSTRING(REPLACE(ram, ',', '.') FROM '(\\d+(?:\\.\\d+)?)')::numeric) = ${add(parseInt(gb[1]))}`;
    else    q += ` AND ram = ${add(ram)}`;
  }
  if (modelo) q += ` AND marca_modelo = ${add(modelo)}`;
  if (accesorio && ACCESORIO_COLS.includes(accesorio)) {
    q += ` AND (${accesorio} = 'Si' OR ${accesorio} = 'Si 2')`;
  }
  if (search) {
    const s = `%${search}%`;
    q += ` AND (id_activo ILIKE ${add(s)} OR id_activo_anterior ILIKE ${add(s)} OR numero_serie ILIKE ${add(s)} OR marca_modelo ILIKE ${add(s)} OR team ILIKE ${add(s)} OR responsable ILIKE ${add(s)})`;
  }
  q += ' ORDER BY piso, id_activo';
  return { q, params };
}

// GET /api/equipos
app.get('/api/equipos', async (req, res) => {
  try {
    const { q, params } = buildEquiposQuery(req.query, scopeEdificio(req));
    // Cada equipo trae a la persona enlazada (registro de Correos): nombre
    // real y área. El correo solo lo ven el gerente y los gestores de correos.
    const conCorreo = ['gerente', 'gestor'].includes(nivelCorreos(await usuarioActual(req.user?.id)));
    const { rows } = await pool.query(
      `SELECT e.*, p.nombre AS persona_nombre, p.area AS persona_area, p.jerarquia AS persona_jerarquia
              ${conCorreo ? `, (SELECT c.direccion FROM correo_cuentas c WHERE c.persona_id = p.id AND COALESCE(c.direccion,'') <> '' ORDER BY c.id LIMIT 1) AS persona_correo` : ''}
         FROM (${q.replace(/ ORDER BY .*$/, '')}) e
         LEFT JOIN correo_personas p ON p.id = e.persona_id
        ORDER BY e.piso, e.id_activo`, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// ── Alertas de consistencia del registro ────────────────────────────────
// Regla: no existe un correo sin un agente, y todo agente está en un
// edificio real. Lo que no cumple queda como alerta en Hoy, Edificios y
// Agentes hasta que se corrige (en Correos → Revisor).
app.get('/api/registro/alertas', async (req, res) => {
  try {
    const { rows: sinEd } = await pool.query(
      `SELECT COALESCE(o.nombre, 'Sin edificio') AS oficina, COUNT(*)::int AS n,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM correo_cuentas c WHERE c.persona_id = p.id))::int AS con_correo
         FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id
        WHERE o.edificio_id IS NULL AND p.estado NOT IN ('candidato', 'no_tomado')
          AND NOT EXISTS (SELECT 1 FROM equipos q WHERE q.persona_id = p.id AND q.eliminado_en IS NULL)
        GROUP BY 1 ORDER BY 2 DESC`);
    const { rows: [{ libres }] } = await pool.query('SELECT COUNT(*)::int AS libres FROM correo_cuentas WHERE persona_id IS NULL');
    // Con edificio fijo (IT) solo cuenta lo de su edificio: la gente sin
    // edificio y los buzones libres los corrige el gerente o un gestor de
    // correos, que ven todos los edificios.
    const global = ['gerente', 'gestor'].includes(nivelCorreos(await usuarioActual(req.user.id)));
    const scope = !global && req.user.edificio_id != null ? req.user.edificio_id : null;
    const { rows: eqs } = await pool.query(
      `SELECT responsable FROM equipos WHERE eliminado_en IS NULL AND persona_id IS NULL AND TRIM(COALESCE(responsable,'')) <> ''
       ${scope != null ? 'AND edificio_id = $1' : ''}`, scope != null ? [scope] : []);
    const { rows: ign } = await pool.query('SELECT clave FROM responsables_ignorados');
    const ignorados = new Set(ign.map(x => x.clave));
    const sinRegistro = new Set(eqs.map(e => personasReg.claveResponsable(e.responsable)).filter(k => k && !ignorados.has(k)));
    res.json({
      personasSinEdificio: scope != null ? { total: 0, conCorreo: 0, porOficina: [] }
        : { total: sinEd.reduce((s, x) => s + x.n, 0), conCorreo: sinEd.reduce((s, x) => s + x.con_correo, 0), porOficina: sinEd },
      correosSinPersona: scope != null ? 0 : libres,
      inventarioSinPersona: sinRegistro.size,
    });
  } catch (err) { error500(res, err); }
});

// ── Agentes (registro único) ─────────────────────────────────────────────
// GET /api/agentes-registro — todos los agentes con su ID y sus equipos (del
// edificio activo). Lo usan el formulario de equipo y Tickets para elegir al
// agente; el equipo es algo que el agente tiene, no una identidad aparte.
app.get('/api/agentes-registro', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const { rows: personas } = await pool.query(
      'SELECT id, nombre, area, jerarquia, nombre_interno, estado FROM correo_personas ORDER BY nombre');
    const params = [];
    let qe = `SELECT id, id_activo, marca_modelo, numero_serie, responsable, persona_id, piso, edificio_id, estado
                FROM equipos WHERE eliminado_en IS NULL`;
    if (scope != null) { params.push(scope); qe += ' AND edificio_id = $1'; }
    const { rows: equipos } = await pool.query(qe + ' ORDER BY id_activo', params);
    res.json({
      agentes: personas.map(p => ({ ...p, codigo: personasReg.codigoAgente(p.id) })),
      equipos,
    });
  } catch (err) { error500(res, err); }
});

// POST /api/agentes-registro { responsable, nombre } — registra como agente a
// un responsable del inventario que no estaba en el registro y le asigna
// todos sus equipos. Queda en el historial de Correos.
app.post('/api/agentes-registro', requireRol('admin', 'it'), async (req, res) => {
  const texto = String(req.body.responsable || '').trim();
  const nombre = String(req.body.nombre || texto).trim().toLowerCase().replace(/(^|[\s'.-])\p{L}/gu, m => m.toUpperCase());
  if (!nombre) return res.status(400).json({ error: 'Falta el nombre del agente' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const clave = personasReg.claveResponsable(texto);
    const interno = texto && personasReg.claveResponsable(nombre) !== clave ? texto : '';
    const { rows: [p] } = await client.query(
      `INSERT INTO correo_personas (nombre, jerarquia, nombre_interno, orden)
       VALUES ($1,'Agente',$2,(SELECT COALESCE(MAX(orden),0)+1 FROM correo_personas)) RETURNING id, nombre, area, jerarquia, nombre_interno`,
      [nombre, interno]);
    let ids = [];
    if (clave) {
      const { rows: eqs } = await client.query(
        `SELECT id, responsable FROM equipos WHERE eliminado_en IS NULL AND persona_id IS NULL AND TRIM(COALESCE(responsable,'')) <> ''`);
      ids = eqs.filter(e => personasReg.claveResponsable(e.responsable) === clave).map(e => e.id);
      if (ids.length) await client.query('UPDATE equipos SET persona_id = $1 WHERE id = ANY($2::int[])', [p.id, ids]);
    }
    await client.query(
      `INSERT INTO correo_historial (persona_id, persona_nombre, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo)
       VALUES ($1,$2,$3,$4,'creacion','',$5)`,
      [p.id, p.nombre, req.user.id, req.user.nombre || req.user.usuario,
       `Agente ${personasReg.codigoAgente(p.id)} registrado${texto ? ` desde el inventario (${texto}, ${ids.length} equipos)` : ''}`]);
    await client.query('COMMIT');
    res.status(201).json({ ...p, codigo: personasReg.codigoAgente(p.id), equipos: ids.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    error500(res, err);
  } finally { client.release(); }
});

// ── Estandarizar IDs de activo (solo admin) ─────────────────────────────
// GET: vista previa — siglas por edificio, modelos con su tipo deducido y
// cuántos equipos cambian de ID. POST: aplica (tipos corregidos por modelo
// + renumeración), todo en una transacción y con historial.
app.get('/api/activos/estandarizar', leerAdmin, async (req, res) => {
  try {
    const { rows: edificios } = await pool.query('SELECT id, nombre, sigla FROM edificios ORDER BY nombre');
    const pend = await activos.pendientes(pool);
    const modelos = new Map();
    for (const eq of pend) {
      const k = activos.normModelo(eq.marca_modelo) || '(sin modelo)';
      if (!modelos.has(k)) modelos.set(k, { modelo: k, tipo: activos.TIPOS_EQUIPO[eq.tipo] ? eq.tipo : activos.inferirTipo(eq.marca_modelo), equipos: 0 });
      modelos.get(k).equipos++;
    }
    const { rows: [{ total }] } = await pool.query('SELECT COUNT(*)::int AS total FROM equipos WHERE eliminado_en IS NULL');
    res.json({
      total, pendientes: pend.length, tipos: activos.TIPOS_EQUIPO, edificios,
      modelos: [...modelos.values()].sort((a, b) => b.equipos - a.equipos),
      ejemplos: pend.slice(0, 8).map(e => ({ actual: e.id_activo, edificio: e.edificio, sigla: e.sigla })),
    });
  } catch (err) { error500(res, err); }
});

app.post('/api/activos/estandarizar', requireRol('admin'), async (req, res) => {
  const tiposPorModelo = req.body?.tipos || {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pend = await activos.pendientes(client);
    for (const eq of pend) {
      const t = tiposPorModelo[activos.normModelo(eq.marca_modelo) || '(sin modelo)'];
      const tipo = activos.TIPOS_EQUIPO[t] ? t : (activos.TIPOS_EQUIPO[eq.tipo] ? eq.tipo : activos.inferirTipo(eq.marca_modelo));
      if (tipo !== eq.tipo) await client.query('UPDATE equipos SET tipo = $1 WHERE id = $2', [tipo, eq.id]);
    }
    let n = 0;
    for (const eq of pend) {
      if (await activos.asignarIdActivo(client, eq.id, req.user, 'Estandarización de IDs de activo')) n++;
    }
    await client.query('COMMIT');
    res.json({ ok: true, renumerados: n });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    error500(res, err);
  } finally { client.release(); }
});

// GET /api/equipos/papelera — equipos eliminados (solo admin)
// IMPORTANTE: debe ir antes de /api/equipos/:id para que Express no
// interprete "papelera" como un id
app.get('/api/equipos/papelera', leerAdmin, async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const { params, add } = mkParams();
    // Un equipo dado de baja (ver tabla "bajas") también queda con
    // eliminado_en, pero no pertenece a la Papelera — es definitivo, no un
    // borrado por error que tenga sentido poder restaurar desde acá.
    let q = `SELECT * FROM equipos WHERE eliminado_en IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM bajas WHERE bajas.equipo_id = equipos.id)`;
    if (scope != null) q += ` AND edificio_id = ${add(scope)}`;
    q += ' ORDER BY eliminado_en DESC';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/equipos/:id
app.get('/api/equipos/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM equipos WHERE id = $1', [req.params.id]);
    const equipo = rows[0];
    const scope = scopeEdificio(req);
    if (!equipo || (scope != null && equipo.edificio_id !== scope)) {
      return res.status(404).json({ error: 'No encontrado' });
    }
    res.json(equipo);
  } catch (err) {
    error500(res, err);
  }
});

// POST /api/equipos — solo admin e IT
app.post('/api/equipos', requireRol('admin', 'it'), async (req, res) => {
  try {
    const edificioId = req.user.edificio_id != null ? req.user.edificio_id : parseInt(req.body.edificio_id);
    if (!Number.isInteger(edificioId)) {
      return res.status(400).json({ error: 'Debe especificar el edificio' });
    }
    // El agente se elige por su ID (persona_id); el texto del responsable sale de él
    const agente = await personasReg.agenteElegido(pool, req.body.persona_id, req.body.responsable);
    if (agente !== undefined) req.body.responsable = agente?.responsable ?? '';
    // Marca/modelo, procesador, RAM, disco, SO, responsable IT y piso salen de sus catálogos
    await catalogos.validarCampos(pool, req.body, catalogos.camposEquipo(edificioId));
    const vals = EQUIPO_FIELDS.map(f => {
      const v = req.body[f] ?? '';
      return (f === 'numero_serie' && v === '') ? null : v;
    });
    const placeholders = vals.map((_, i) => `$${i + 1}`).join(',');
    const { rows } = await pool.query(
      `INSERT INTO equipos (${EQUIPO_FIELDS.join(',')}, edificio_id) VALUES (${placeholders}, $${vals.length + 1}) RETURNING id`,
      [...vals, edificioId]
    );
    const newId = rows[0].id;
    // Tipo de dispositivo e ID de activo estándar los pone el sistema
    await pool.query('UPDATE equipos SET tipo = $1 WHERE id = $2',
      [activos.TIPOS_EQUIPO[req.body.tipo] ? req.body.tipo : activos.inferirTipo(req.body.marca_modelo), newId]);
    await activos.asignarIdActivo(pool, newId, req.user, 'ID asignado al registrar el equipo');
    await pool.query('UPDATE equipos SET persona_id = $1 WHERE id = $2',
      [agente !== undefined ? (agente?.persona.id ?? null) : await personasReg.personaDeResponsable(pool, req.body.responsable), newId]);
    const label = req.body.id_activo || req.body.numero_serie || String(newId);
    await pool.query(
      `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
       VALUES ($1,$2,$3,$4,'creacion','','Equipo registrado',$5)`,
      [newId, label, req.user.id, req.user.nombre || req.user.usuario, edificioId]
    );
    res.status(201).json({ id: newId });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Ya existe un equipo con ese número de serie' });
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

// PUT /api/equipos/:id — solo admin e IT
app.put('/api/equipos/:id', requireRol('admin', 'it'), async (req, res) => {
  try {
    const { rows: [old] } = await pool.query('SELECT * FROM equipos WHERE id = $1 AND eliminado_en IS NULL', [req.params.id]);
    const scope = scopeEdificio(req);
    if (!old || (scope != null && old.edificio_id !== scope)) {
      return res.status(404).json({ error: 'No encontrado' });
    }
    const agente = await personasReg.agenteElegido(pool, req.body.persona_id, req.body.responsable);
    if (agente !== undefined) req.body.responsable = agente?.responsable ?? '';
    // El ID de activo no se escribe a mano: lo asigna el sistema
    req.body.id_activo = old.id_activo;
    // Campos de catálogo: un valor viejo que no se tocó se acepta tal cual
    await catalogos.validarCampos(pool, req.body, catalogos.camposEquipo(old.edificio_id), old);

    const vals = EQUIPO_FIELDS.map(f => {
      const v = req.body[f] ?? '';
      return (f === 'numero_serie' && v === '') ? null : v;
    });
    vals.push(req.params.id);
    const sets = EQUIPO_FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ');
    await pool.query(`UPDATE equipos SET ${sets} WHERE id = $${EQUIPO_FIELDS.length + 1}`, vals);
    // El equipo queda asignado al agente elegido; si solo vino texto, se
    // vuelve a enlazar por nombre cuando cambió
    if (agente !== undefined) {
      await pool.query('UPDATE equipos SET persona_id = $1 WHERE id = $2', [agente?.persona.id ?? null, req.params.id]);
    } else if (personasReg.claveResponsable(old.responsable) !== personasReg.claveResponsable(req.body.responsable)) {
      await pool.query('UPDATE equipos SET persona_id = $1 WHERE id = $2', [await personasReg.personaDeResponsable(pool, req.body.responsable), req.params.id]);
    }

    // Cambio de tipo de dispositivo → el ID se corrige solo
    if (req.body.tipo !== undefined && activos.TIPOS_EQUIPO[req.body.tipo] && req.body.tipo !== old.tipo) {
      await pool.query('UPDATE equipos SET tipo = $1 WHERE id = $2', [req.body.tipo, req.params.id]);
      await pool.query(
        `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
         VALUES ($1,$2,$3,$4,'tipo',$5,$6,$7)`,
        [req.params.id, old.id_activo || old.numero_serie || req.params.id, req.user.id, req.user.nombre || req.user.usuario,
         activos.TIPOS_EQUIPO[old.tipo] || old.tipo, activos.TIPOS_EQUIPO[req.body.tipo], old.edificio_id]);
    }
    await activos.asignarIdActivo(pool, req.params.id, req.user, 'Por cambio de tipo de dispositivo');

    // Registrar cambios en historial
    const label = old.id_activo || old.numero_serie || req.params.id;
    for (let i = 0; i < EQUIPO_FIELDS.length; i++) {
      const campo = EQUIPO_FIELDS[i];
      const ant   = String(old[campo] ?? '');
      const nuevo = String(vals[i] ?? '');
      if (ant !== nuevo) {
        await pool.query(
          `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [req.params.id, label, req.user.id, req.user.nombre || req.user.usuario, campo, ant, nuevo, old.edificio_id]
        );
      }
    }
    res.json({ ok: true });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Ya existe un equipo con ese número de serie' });
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

// DELETE /api/equipos/:id — admin e IT (borrado suave, va a la papelera)
app.delete('/api/equipos/:id', requireRol('admin', 'it'), async (req, res) => {
  try {
    const { rows: [eq] } = await pool.query('SELECT * FROM equipos WHERE id = $1', [req.params.id]);
    const scope = scopeEdificio(req);
    if (!eq || (scope != null && eq.edificio_id !== scope)) {
      return res.status(404).json({ error: 'No encontrado' });
    }
    await pool.query('UPDATE equipos SET eliminado_en = NOW() WHERE id = $1', [req.params.id]);
    const label = eq.id_activo || eq.numero_serie || String(eq.id);
    await pool.query(
      `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
       VALUES ($1,$2,$3,$4,'eliminacion','','Movido a la papelera',$5)`,
      [req.params.id, label, req.user.id, req.user.nombre || req.user.usuario, eq.edificio_id]
    );
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// PUT /api/equipos/:id/restaurar — solo admin
app.put('/api/equipos/:id/restaurar', requireRol('admin'), async (req, res) => {
  try {
    const { rows: [eq] } = await pool.query('SELECT * FROM equipos WHERE id = $1', [req.params.id]);
    const scope = scopeEdificio(req);
    if (!eq || (scope != null && eq.edificio_id !== scope)) {
      return res.status(404).json({ error: 'No encontrado' });
    }
    await pool.query('UPDATE equipos SET eliminado_en = NULL WHERE id = $1', [req.params.id]);
    await activos.asignarIdActivo(pool, req.params.id, req.user, 'Al restaurar desde la papelera');
    const label = eq.id_activo || eq.numero_serie || String(eq.id);
    await pool.query(
      `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
       VALUES ($1,$2,$3,$4,'restauracion','','Restaurado desde la papelera',$5)`,
      [req.params.id, label, req.user.id, req.user.nombre || req.user.usuario, eq.edificio_id]
    );
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// DELETE /api/equipos/:id/definitivo — borrado permanente, solo admin, solo desde la papelera
app.delete('/api/equipos/:id/definitivo', requireRol('admin'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [req.params.id];
    let q = 'DELETE FROM equipos WHERE id = $1 AND eliminado_en IS NOT NULL';
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    q += ' RETURNING id';
    const { rows } = await pool.query(q, params);
    if (!rows[0]) return res.status(404).json({ error: 'El equipo no está en la papelera' });
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/opciones
app.get('/api/opciones', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = scope != null ? [scope] : [];
    const cond = scope != null ? 'AND edificio_id = $1' : '';
    const [p, e] = await Promise.all([
      pool.query(`SELECT DISTINCT piso FROM equipos WHERE piso != '' ${cond} ORDER BY piso`, params),
      pool.query(`SELECT DISTINCT estado FROM equipos WHERE estado != '' ${cond} ORDER BY estado`, params),
    ]);
    res.json({ pisos: p.rows.map(r => r.piso), estados: e.rows.map(r => r.estado) });
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/exportar — admin y observador
app.get('/api/exportar', requireRol('admin', 'observador'), async (req, res) => {
  try {
    const { q, params } = buildEquiposQuery(req.query, scopeEdificio(req));
    const { rows: equipos } = await pool.query(q, params);
    const wb = construirWorkbookInventario(equipos);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="inventario_${new Date().toISOString().slice(0,10)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    error500(res, err);
  }
});

// ── Historial de equipos ──────────────────────────────────────────────────────
// ?desde / ?hasta (YYYY-MM-DD) son opcionales — sin ellos, el comportamiento
// de siempre (últimos N). Con ellos, es la base del historial ampliado que
// se abre desde "Actividad reciente" en Reportes; se permite un límite más
// alto porque ahí se busca un rango concreto, no un feed corto.
app.get('/api/historial', async (req, res) => {
  try {
    const { desde, hasta } = req.query;
    const hayRango = /^\d{4}-\d{2}-\d{2}$/.test(desde || '') || /^\d{4}-\d{2}-\d{2}$/.test(hasta || '');
    const limit = Math.min(parseInt(req.query.limit) || 100, hayRango ? 2000 : 200);
    const scope = scopeEdificio(req);
    const { params, add } = mkParams();
    let cond = 'WHERE 1=1';
    if (scope != null) cond += ` AND h.edificio_id = ${add(scope)}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(desde)) cond += ` AND h.created_at >= ${add(desde)}::date`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(hasta)) cond += ` AND h.created_at < (${add(hasta)}::date + INTERVAL '1 day')`;
    const { rows } = await pool.query(
      `SELECT h.*, e.piso AS equipo_piso, e.marca_modelo AS equipo_modelo, e.numero_serie AS equipo_serie
       FROM historial_equipos h
       LEFT JOIN equipos e ON e.id = h.equipo_id
       ${cond}
       ORDER BY h.created_at DESC LIMIT ${add(limit)}`,
      params
    );
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/historial/rango — fecha del registro más antiguo (para que el
// historial ampliado sepa hasta cuándo puede retroceder el filtro de fechas)
app.get('/api/historial/rango', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const { params, add } = mkParams();
    let cond = '';
    if (scope != null) { cond = `WHERE edificio_id = ${add(scope)}`; }
    const { rows } = await pool.query(
      `SELECT MIN(created_at) AS desde FROM historial_equipos ${cond}`, params
    );
    res.json({ desde: rows[0]?.desde || null });
  } catch (err) {
    error500(res, err);
  }
});

app.get('/api/historial/equipo/:id', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [req.params.id];
    let q = 'SELECT * FROM historial_equipos WHERE equipo_id = $1';
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    q += ' ORDER BY created_at DESC';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

app.put('/api/historial/:id/nota', requireRol('admin', 'it'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [req.body.nota || '', req.params.id];
    let q = 'UPDATE historial_equipos SET nota = $1 WHERE id = $2';
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    q += ' RETURNING id';
    const { rows } = await pool.query(q, params);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// ── Tareas IT ─────────────────────────────────────────────────────────────────
app.get('/api/tareas', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [];
    let q = 'SELECT * FROM tareas';
    if (scope != null) { params.push(scope); q += ` WHERE edificio_id = $${params.length}`; }
    q += ' ORDER BY created_at DESC';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

app.post('/api/tareas', requireRol('admin', 'it'), async (req, res) => {
  try {
    const edificioId = req.user.edificio_id != null ? req.user.edificio_id : parseInt(req.body.edificio_id);
    if (!Number.isInteger(edificioId)) {
      return res.status(400).json({ error: 'Debe especificar el edificio' });
    }
    if (!req.body.titulo) return res.status(400).json({ error: 'El título es obligatorio' });
    await catalogos.validarCampos(pool, req.body, [['piso', 'piso', String(edificioId)]]);
    const { titulo, descripcion, estado, piso, fecha_limite, asignado_id, asignado_nombre } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO tareas (titulo, descripcion, estado, piso, fecha_limite, asignado_id, asignado_nombre, creado_id, creado_nombre, edificio_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [titulo, descripcion || '', estado || 'Pendiente', piso || '', fecha_limite || null,
       asignado_id || null, asignado_nombre || '',
       req.user.id, req.user.nombre || req.user.usuario, edificioId]
    );
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

app.put('/api/tareas/:id', requireRol('admin', 'it'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const { rows: [vieja] } = await pool.query('SELECT * FROM tareas WHERE id = $1', [req.params.id]);
    if (!vieja || (scope != null && vieja.edificio_id !== scope)) return res.status(404).json({ error: 'No encontrado' });
    await catalogos.validarCampos(pool, req.body, [['piso', 'piso', String(vieja.edificio_id)]], vieja);
    const { titulo, descripcion, estado, piso, fecha_limite, asignado_id, asignado_nombre } = req.body;
    const params = [titulo, descripcion || '', estado, piso || '', fecha_limite || null, asignado_id || null, asignado_nombre || '', req.params.id];
    let q = `UPDATE tareas SET titulo=$1, descripcion=$2, estado=$3, piso=$4, fecha_limite=$5, asignado_id=$6, asignado_nombre=$7 WHERE id=$8`;
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    q += ' RETURNING id';
    const { rows } = await pool.query(q, params);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

app.delete('/api/tareas/:id', requireRol('admin'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [req.params.id];
    let q = 'DELETE FROM tareas WHERE id = $1';
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    await pool.query(q, params);
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// ── Tickets: bitácora de servicios ya realizados por IT (no es una cola de
// pendientes como Tareas: se crea ya resuelto, con quién y cuándo). ────────────
// Estandarizados: el IT elige la acción del catálogo (ticket_tipos), la
// persona y su equipo, y marca los pasos del procedimiento que siguió. La
// descripción se arma sola. Los tickets viejos (texto libre) se siguen viendo.
const TICKET_CATEGORIAS = ['accesorio', 'instalacion', 'reparacion', 'soporte', 'otro'];
const TICKET_RESULTADOS = { resuelto: 'Resuelto', escalado: 'Escalado', seguimiento: 'Requiere seguimiento' };

app.get('/api/tickets', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [];
    let q = `SELECT t.*, tt.nombre AS tipo_nombre, p.nombre AS persona_nombre, p.area AS persona_area,
                    e.id_activo AS equipo_activo, e.marca_modelo AS equipo_modelo, e.piso AS equipo_piso, e.responsable AS equipo_responsable,
                    ed.nombre AS edificio_nombre
               FROM tickets t
               LEFT JOIN ticket_tipos tt ON tt.id = t.tipo_id
               LEFT JOIN correo_personas p ON p.id = t.persona_id
               LEFT JOIN equipos e ON e.id = t.equipo_id
               LEFT JOIN edificios ed ON ed.id = t.edificio_id`;
    if (scope != null) { params.push(scope); q += ` WHERE t.edificio_id = $${params.length}`; }
    q += ' ORDER BY t.created_at DESC';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/tickets/catalogo — acciones con su procedimiento (para los pasos),
// las personas y los equipos del edificio para elegir a quién se atendió.
app.get('/api/tickets/catalogo', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const { rows: tipos } = await pool.query(
      `SELECT tt.*, sp.titulo AS proc_titulo, sp.codigo AS proc_codigo, sp.contenido AS proc_contenido
         FROM ticket_tipos tt LEFT JOIN seguridad_procedimientos sp ON sp.id = tt.procedimiento_id
        ORDER BY tt.orden, tt.id`);
    const params = [];
    let qe = `SELECT id, id_activo, marca_modelo, numero_serie, responsable, persona_id, piso, edificio_id, estado
                FROM equipos WHERE eliminado_en IS NULL`;
    if (scope != null) { params.push(scope); qe += ` AND edificio_id = $1`; }
    const { rows: equipos } = await pool.query(qe + ' ORDER BY id_activo', params);
    const { rows: personasDb } = await pool.query(
      'SELECT id, nombre, area, jerarquia, nombre_interno, estado FROM correo_personas ORDER BY nombre');
    const personas = personasDb.map(p => ({ ...p, codigo: personasReg.codigoAgente(p.id) }));
    const { rows: procedimientos } = req.user.rol === 'admin'
      ? await pool.query('SELECT id, titulo, codigo FROM seguridad_procedimientos ORDER BY orden, id')
      : { rows: [] };
    res.json({ tipos, equipos, personas, procedimientos, resultados: TICKET_RESULTADOS });
  } catch (err) {
    error500(res, err);
  }
});

const ACCIONES_TIPO = ['', 'entrega', 'cambio'];
function datosTipo(b) {
  const nombre = String(b.nombre || '').trim();
  if (!nombre) return { error: 'El nombre es obligatorio' };
  if (!TICKET_CATEGORIAS.includes(b.categoria)) return { error: 'Categoría inválida' };
  const accesorio = ACCESORIO_COLS.includes(b.accesorio) ? b.accesorio : null;
  const accion = ACCIONES_TIPO.includes(b.accion) ? b.accion : '';
  return { v: [b.categoria, nombre, b.procedimiento_id ? Number(b.procedimiento_id) : null, accesorio, accion,
    !!b.pide_equipo || !!accesorio, !!b.pide_nota, b.activo !== false] };
}

app.post('/api/tickets/tipos', requireRol('admin'), async (req, res) => {
  const d = datosTipo(req.body);
  if (d.error) return res.status(400).json({ error: d.error });
  try {
    const { rows: [t] } = await pool.query(
      `INSERT INTO ticket_tipos (categoria, nombre, procedimiento_id, accesorio, accion, pide_equipo, pide_nota, activo, orden)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,(SELECT COALESCE(MAX(orden),0)+1 FROM ticket_tipos)) RETURNING *`, d.v);
    res.status(201).json(t);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Ya existe una acción con ese nombre' });
    error500(res, err);
  }
});

app.put('/api/tickets/tipos/:id', requireRol('admin'), async (req, res) => {
  const d = datosTipo(req.body);
  if (d.error) return res.status(400).json({ error: d.error });
  try {
    const { rows: [t] } = await pool.query(
      `UPDATE ticket_tipos SET categoria=$1, nombre=$2, procedimiento_id=$3, accesorio=$4, accion=$5, pide_equipo=$6, pide_nota=$7, activo=$8
        WHERE id=$9 RETURNING *`, [...d.v, req.params.id]);
    if (!t) return res.status(404).json({ error: 'No encontrado' });
    res.json(t);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Ya existe una acción con ese nombre' });
    error500(res, err);
  }
});

app.post('/api/tickets', requireRol('admin', 'it'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { rows: [tipo] } = await client.query('SELECT * FROM ticket_tipos WHERE id = $1 AND activo', [parseInt(req.body.tipo_id)]);
    if (!tipo) return res.status(400).json({ error: 'Elige qué hiciste' });
    const resultado = TICKET_RESULTADOS[req.body.resultado] ? req.body.resultado : 'resuelto';
    const nota = String(req.body.nota || '').trim().slice(0, 500);
    const pasos = Array.isArray(req.body.pasos) ? req.body.pasos.map(x => String(x).slice(0, 200)).slice(0, 40) : [];
    if (tipo.pide_nota && !nota) return res.status(400).json({ error: 'Esta acción necesita un detalle corto' });

    const scope = scopeEdificio(req);
    let equipo = null;
    if (req.body.equipo_id) {
      ({ rows: [equipo] } = await client.query('SELECT * FROM equipos WHERE id = $1 AND eliminado_en IS NULL', [parseInt(req.body.equipo_id)]));
      if (!equipo || (scope != null && equipo.edificio_id !== scope)) return res.status(400).json({ error: 'El equipo no existe en este edificio' });
    }
    if (tipo.pide_equipo && !equipo) return res.status(400).json({ error: 'Elige el equipo' });
    // Todo ticket es de un agente (su ID); el equipo tiene que ser suyo
    const personaId = parseInt(req.body.persona_id);
    const { rows: [persona] } = Number.isInteger(personaId)
      ? await client.query('SELECT id, nombre FROM correo_personas WHERE id = $1', [personaId]) : { rows: [] };
    if (!persona) return res.status(400).json({ error: 'Elige el agente' });
    if (equipo && equipo.persona_id !== persona.id) {
      return res.status(400).json({ error: 'Ese equipo no está asignado a este agente. Asígnalo primero en Inventario.' });
    }
    const edificioId = equipo?.edificio_id ?? (req.user.edificio_id != null ? req.user.edificio_id : parseInt(req.body.edificio_id));
    if (!Number.isInteger(edificioId)) return res.status(400).json({ error: 'Debe especificar el edificio' });

    // Descripción armada sola: acción · persona · equipo · piso
    const quien = `${personasReg.codigoAgente(persona.id)} ${persona.nombre}`;
    const descripcion = [tipo.nombre, quien, equipo && (equipo.id_activo || equipo.numero_serie), equipo?.piso, nota]
      .filter(Boolean).join(' · ');

    await client.query('BEGIN');
    const { rows: [t] } = await client.query(
      `INSERT INTO tickets (categoria, descripcion, usuario_id, usuario_nombre, edificio_id, tipo_id, persona_id, equipo_id, resultado, pasos, nota)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [tipo.categoria, descripcion, req.user.id, req.user.nombre || req.user.usuario, edificioId,
       tipo.id, persona.id, equipo?.id ?? null, resultado, JSON.stringify(pasos), nota]);
    // Una entrega de accesorio queda registrada en el equipo (con historial)
    let actualizado = null;
    if (equipo && tipo.accesorio && tipo.accion === 'entrega' && resultado === 'resuelto'
        && ACCESORIO_COLS.includes(tipo.accesorio) && !/^si/i.test(String(equipo[tipo.accesorio] || ''))) {
      await client.query(`UPDATE equipos SET ${tipo.accesorio} = 'Si' WHERE id = $1`, [equipo.id]);
      await client.query(
        `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6,'Si',$7)`,
        [equipo.id, equipo.id_activo || equipo.numero_serie || String(equipo.id), req.user.id, req.user.nombre || req.user.usuario,
         tipo.accesorio, String(equipo[tipo.accesorio] ?? ''), equipo.edificio_id]);
      actualizado = tipo.accesorio;
    }
    await client.query('COMMIT');
    res.status(201).json({ ...t, equipo_actualizado: actualizado });
    emitir('ticket_creado', {
      ticket_id: t.id, edificio_id: edificioId, edificio: null, tipo: tipo.nombre, agente: quien,
      equipo: equipo ? (equipo.id_activo || equipo.numero_serie || null) : null,
      resultado: TICKET_RESULTADOS[resultado], usuario: req.user.nombre || req.user.usuario,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    error500(res, err);
  } finally {
    client.release();
  }
});

app.delete('/api/tickets/:id', requireRol('admin'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [req.params.id];
    let q = 'DELETE FROM tickets WHERE id = $1';
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    q += ' RETURNING id';
    const { rows } = await pool.query(q, params);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// ── Gastos mensuales de IT (compras, suscripciones) ─────────────────────────
const GASTO_PERIODICIDADES = ['mensual', 'anual', 'unico', 'segun_necesidad'];
const GASTO_ESTADOS = ['activo', 'cancelado', 'pendiente'];
const GASTO_CATEGORIAS = ['internet', 'software', 'hardware', 'accesorios', 'mantenimiento', 'otro'];

function buildGastosQuery(query, edificioId) {
  const { params, add } = mkParams();
  let q = `SELECT g.*, e.nombre AS edificio_nombre FROM gastos g JOIN edificios e ON e.id = g.edificio_id WHERE 1=1`;
  if (edificioId != null) q += ` AND g.edificio_id = ${add(edificioId)}`;
  if (query.mes && /^\d{4}-\d{2}$/.test(query.mes)) {
    q += ` AND to_char(g.fecha, 'YYYY-MM') = ${add(query.mes)}`;
  }
  q += ' ORDER BY g.fecha DESC, g.id DESC';
  return { q, params };
}

function validarGasto(body) {
  if (!body.fecha) return 'La fecha es obligatoria';
  if (!body.concepto?.trim()) return 'El concepto es obligatorio';
  const monto = parseFloat(body.monto);
  if (!Number.isFinite(monto) || monto < 0) return 'El monto debe ser un número mayor o igual a 0';
  if (!GASTO_PERIODICIDADES.includes(body.periodicidad)) return 'Periodicidad inválida';
  if (!GASTO_ESTADOS.includes(body.estado)) return 'Estado inválido';
  if (!GASTO_CATEGORIAS.includes(body.categoria)) return 'Categoría inválida';
  if (body.cantidad != null && body.cantidad !== '' && !Number.isInteger(parseInt(body.cantidad))) {
    return 'La cantidad debe ser un número entero';
  }
  return null;
}

app.get('/api/gastos', async (req, res) => {
  try {
    const { q, params } = buildGastosQuery(req.query, scopeEdificio(req));
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

app.post('/api/gastos', requireRol('admin', 'it'), async (req, res) => {
  try {
    const edificioId = req.user.edificio_id != null ? req.user.edificio_id : parseInt(req.body.edificio_id);
    if (!Number.isInteger(edificioId)) {
      return res.status(400).json({ error: 'Debe especificar el edificio' });
    }
    const error = validarGasto(req.body);
    if (error) return res.status(400).json({ error });
    await catalogos.validarCampos(pool, req.body, [['proveedor', 'gasto_proveedor']]);
    const { fecha, concepto, proveedor, cantidad, monto, periodicidad, estado, categoria } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO gastos (edificio_id, fecha, concepto, proveedor, cantidad, monto, periodicidad, estado, categoria, usuario_id, usuario_nombre)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [edificioId, fecha, concepto.trim(), (proveedor || '').trim(), cantidad || null, monto, periodicidad, estado, categoria,
       req.user.id, req.user.nombre || req.user.usuario]
    );
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

app.put('/api/gastos/:id', requireRol('admin', 'it'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const error = validarGasto(req.body);
    if (error) return res.status(400).json({ error });
    const { rows: [viejo] } = await pool.query('SELECT proveedor FROM gastos WHERE id = $1', [req.params.id]);
    await catalogos.validarCampos(pool, req.body, [['proveedor', 'gasto_proveedor']], viejo || null);
    const { fecha, concepto, proveedor, cantidad, monto, periodicidad, estado, categoria } = req.body;
    const params = [fecha, concepto.trim(), (proveedor || '').trim(), cantidad || null, monto, periodicidad, estado, categoria, req.params.id];
    let q = `UPDATE gastos SET fecha=$1, concepto=$2, proveedor=$3, cantidad=$4, monto=$5, periodicidad=$6, estado=$7, categoria=$8 WHERE id=$9`;
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    q += ' RETURNING id';
    const { rows } = await pool.query(q, params);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

app.delete('/api/gastos/:id', requireRol('admin'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [req.params.id];
    let q = 'DELETE FROM gastos WHERE id = $1';
    if (scope != null) { params.push(scope); q += ` AND edificio_id = $${params.length}`; }
    q += ' RETURNING id';
    const { rows } = await pool.query(q, params);
    if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/gastos/exportar — admin y observador, mismos filtros que la lista
app.get('/api/gastos/exportar', requireRol('admin', 'observador'), async (req, res) => {
  try {
    const { q, params } = buildGastosQuery(req.query, scopeEdificio(req));
    const { rows: gastos } = await pool.query(q, params);
    const wb = construirWorkbookGastos(gastos);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="gastos_${new Date().toISOString().slice(0,10)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/gastos/resumen-mensual — total gastado por mes, últimos 12 meses
// (para el gráfico de evolución; independiente del filtro de mes de la tabla)
app.get('/api/gastos/resumen-mensual', async (req, res) => {
  try {
    const { params, add } = mkParams();
    let q = `
      SELECT to_char(fecha, 'YYYY-MM') AS mes, SUM(monto)::float AS total
      FROM gastos
      WHERE fecha >= date_trunc('month', CURRENT_DATE) - INTERVAL '11 months'
    `;
    const scope = scopeEdificio(req);
    if (scope != null) q += ` AND edificio_id = ${add(scope)}`;
    q += ' GROUP BY mes ORDER BY mes ASC';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/gastos/pendientes — gastos "mensual" cargados en meses anteriores
// que todavía no tienen su registro del mes actual (mismo edificio + concepto)
app.get('/api/gastos/pendientes', async (req, res) => {
  try {
    const { params, add } = mkParams();
    let q = `
      WITH recurrentes AS (
        SELECT DISTINCT ON (edificio_id, concepto) edificio_id, concepto, proveedor, monto, categoria
        FROM gastos
        WHERE periodicidad = 'mensual' AND to_char(fecha, 'YYYY-MM') < to_char(CURRENT_DATE, 'YYYY-MM')
        ORDER BY edificio_id, concepto, fecha DESC
      )
      SELECT r.*, e.nombre AS edificio_nombre
      FROM recurrentes r
      JOIN edificios e ON e.id = r.edificio_id
      WHERE NOT EXISTS (
        SELECT 1 FROM gastos g2
        WHERE g2.edificio_id = r.edificio_id AND g2.concepto = r.concepto
          AND to_char(g2.fecha, 'YYYY-MM') = to_char(CURRENT_DATE, 'YYYY-MM')
      )
    `;
    const scope = scopeEdificio(req);
    if (scope != null) q += ` AND r.edificio_id = ${add(scope)}`;
    q += ' ORDER BY e.nombre, r.concepto';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// ── Bajas: equipos/accesorios dañados sin opción de reparación ────────────────
const BAJA_CATEGORIAS = ['laptop', 'audifonos', 'monitores', 'celulares', 'otro'];

function buildBajasQuery(query, edificioId) {
  const { params, add } = mkParams();
  let q = `SELECT b.*, e.nombre AS edificio_nombre FROM bajas b JOIN edificios e ON e.id = b.edificio_id WHERE 1=1`;
  if (edificioId != null) q += ` AND b.edificio_id = ${add(edificioId)}`;
  if (query.mes && /^\d{4}-\d{2}$/.test(query.mes)) {
    q += ` AND to_char(b.fecha, 'YYYY-MM') = ${add(query.mes)}`;
  }
  q += ' ORDER BY b.fecha DESC, b.id DESC';
  return { q, params };
}

function validarBaja(body) {
  if (!body.fecha) return 'La fecha es obligatoria';
  if (!body.descripcion?.trim()) return 'La descripción es obligatoria';
  if (!BAJA_CATEGORIAS.includes(body.categoria)) return 'Categoría inválida';
  const cantidad = parseInt(body.cantidad);
  if (!Number.isInteger(cantidad) || cantidad < 1) return 'La cantidad debe ser un número entero mayor a 0';
  return null;
}

app.get('/api/bajas', async (req, res) => {
  try {
    const { q, params } = buildBajasQuery(req.query, scopeEdificio(req));
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// POST /api/bajas — registra una baja. Si viene equipo_id (un equipo ya
// cargado, con número de serie), además lo retira del inventario activo
// (igual que un borrado, pero separado de la Papelera). Sin equipo_id, es
// algo encontrado dañado que nunca estuvo en el sistema (accesorio suelto o
// un equipo que nadie había cargado).
app.post('/api/bajas', requireRol('admin', 'it'), async (req, res) => {
  const client = await pool.connect();
  try {
    const error = validarBaja(req.body);
    if (error) { client.release(); return res.status(400).json({ error }); }
    const { fecha, categoria, descripcion, cantidad, motivo, equipo_id } = req.body;
    const numero_serie = req.body.numero_serie || '';
    const scope = req.user.edificio_id;

    let edificioId = scope != null ? scope : parseInt(req.body.edificio_id);
    let equipo = null;
    if (equipo_id) {
      const { rows } = await client.query('SELECT id, edificio_id, numero_serie FROM equipos WHERE id = $1 AND eliminado_en IS NULL', [equipo_id]);
      equipo = rows[0];
      if (!equipo) return res.status(404).json({ error: 'El equipo no existe o ya fue dado de baja' });
      if (scope != null && equipo.edificio_id !== scope) {
        return res.status(403).json({ error: 'Ese equipo no pertenece a tu edificio' });
      }
      edificioId = equipo.edificio_id;
    }
    if (!Number.isInteger(edificioId)) {
      return res.status(400).json({ error: 'Debe especificar el edificio' });
    }

    await client.query('BEGIN');
    const { rows: [nueva] } = await client.query(
      `INSERT INTO bajas (edificio_id, fecha, categoria, descripcion, numero_serie, cantidad, motivo, equipo_id, usuario_id, usuario_nombre)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [edificioId, fecha, categoria, descripcion.trim(), equipo?.numero_serie || numero_serie, cantidad, (motivo || '').trim(),
       equipo_id || null, req.user.id, req.user.nombre || req.user.usuario]
    );
    if (equipo) {
      await client.query('UPDATE equipos SET eliminado_en = NOW() WHERE id = $1', [equipo.id]);
    }
    await client.query('COMMIT');
    res.status(201).json({ id: nueva.id });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    error500(res, err);
  } finally {
    client.release();
  }
});

// DELETE /api/bajas/:id — solo admin, para deshacer un registro cargado por
// error. Si estaba vinculado a un equipo, lo restaura al inventario activo.
app.delete('/api/bajas/:id', requireRol('admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [baja] } = await client.query('SELECT * FROM bajas WHERE id = $1', [req.params.id]);
    if (!baja) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'No encontrado' }); }
    await client.query('DELETE FROM bajas WHERE id = $1', [req.params.id]);
    if (baja.equipo_id) {
      await client.query('UPDATE equipos SET eliminado_en = NULL WHERE id = $1', [baja.equipo_id]);
      await activos.asignarIdActivo(client, baja.equipo_id, req.user, 'Al deshacer la baja');
    }
    await client.query('COMMIT');
    res.json({ ok: true, equipoRestaurado: !!baja.equipo_id });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    error500(res, err);
  } finally {
    client.release();
  }
});

// GET /api/bajas/resumen-mensual — total de unidades dadas de baja por mes,
// últimos 12 meses (mismo patrón que /api/gastos/resumen-mensual)
app.get('/api/bajas/resumen-mensual', async (req, res) => {
  try {
    const { params, add } = mkParams();
    let q = `
      SELECT to_char(fecha, 'YYYY-MM') AS mes, SUM(cantidad)::int AS total
      FROM bajas
      WHERE fecha >= date_trunc('month', CURRENT_DATE) - INTERVAL '11 months'
    `;
    const scope = scopeEdificio(req);
    if (scope != null) q += ` AND edificio_id = ${add(scope)}`;
    q += ' GROUP BY mes ORDER BY mes ASC';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/bajas/exportar — admin y observador, mismos filtros que la lista
app.get('/api/bajas/exportar', requireRol('admin', 'observador'), async (req, res) => {
  try {
    const { q, params } = buildBajasQuery(req.query, scopeEdificio(req));
    const { rows: bajas } = await pool.query(q, params);
    const wb = construirWorkbookBajas(bajas);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="bajas_${new Date().toISOString().slice(0,10)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    error500(res, err);
  }
});

// ── Botón Mágico: estado en vivo de Action1 + wipe remoto ─────────────────────
// Reservado a admin y a cuentas con puede_wipe=true (ver requirePuedeWipe).
// El frontend nunca habla directo con Action1: todo pasa por acá, para que
// las credenciales nunca salgan del servidor y cada wipe quede auditado.
function normalizarSerie(s) {
  return (s || '').trim().toUpperCase();
}

// GET /api/boton-magico/estado — cruza nuestro inventario con los equipos
// gestionados en Action1 (por número de serie), para ver su estado en vivo.
app.get('/api/boton-magico/estado', requirePuedeWipe, async (req, res) => {
  try {
    if (!action1.configurado()) {
      return res.status(503).json({ error: 'El Botón Mágico no está configurado en este servidor (faltan variables de entorno).' });
    }
    const scope = scopeEdificio(req);
    const { params, add } = mkParams();
    let q = `SELECT eq.*, e.nombre AS edificio_nombre FROM equipos eq JOIN edificios e ON e.id = eq.edificio_id WHERE eq.eliminado_en IS NULL`;
    if (scope != null) q += ` AND eq.edificio_id = ${add(scope)}`;
    q += ' ORDER BY e.nombre, eq.marca_modelo';
    const { rows: equipos } = await pool.query(q, params);

    const endpoints = await action1.listarEndpoints();
    const porSerie = new Map();
    for (const ep of endpoints) {
      const key = normalizarSerie(ep.serial);
      if (key) porSerie.set(key, ep);
    }

    const serialesCoincididos = new Set();
    const resultado = equipos.map(eq => {
      const key = normalizarSerie(eq.numero_serie);
      const ep = key ? porSerie.get(key) : null;
      if (ep) serialesCoincididos.add(key);
      return {
        equipo_id: eq.id, id_activo: eq.id_activo, marca_modelo: eq.marca_modelo,
        numero_serie: eq.numero_serie, responsable: eq.responsable,
        edificio_id: eq.edificio_id, edificio_nombre: eq.edificio_nombre,
        // Se manda el objeto completo que devuelve el servicio (fields=*):
        // así la ficha del equipo puede mostrar software instalado, parches
        // pendientes, vulnerabilidades, etc. sin tener que listar acá cada
        // campo a mano.
        action1: ep || null,
      };
    });

    // Endpoints que el servicio reporta pero no calzaron con ningún número de
    // serie de nuestro inventario — sirve para detectar a mano diferencias de
    // formato (mayúsculas ya se normalizan, pero no guiones, espacios de más,
    // o que el inventario tenga cargado un dato distinto al de la BIOS real).
    const sinCoincidencia = endpoints
      .filter(ep => {
        const key = normalizarSerie(ep.serial);
        return key && !serialesCoincididos.has(key);
      })
      .map(ep => ({ nombre: ep.name || ep.device_name, serial: ep.serial, status: ep.status }));

    res.json({ equipos: resultado, sin_coincidencia: sinCoincidencia });
  } catch (err) {
    error500(res, err);
  }
});

// POST /api/boton-magico/wipe — dispara el wipe remoto. body:
// { modo: 'equipo', equipo_id, confirmacion } — confirmacion debe ser EXACTAMENTE
//   el número de serie del equipo.
// { modo: 'edificio', edificio_id, confirmacion } — confirmacion debe ser EXACTAMENTE
//   el nombre del edificio; se dispara sobre todos sus equipos con agente de Action1.
app.post('/api/boton-magico/wipe', requirePuedeWipe, async (req, res) => {
  try {
    if (!action1.configurado()) {
      return res.status(503).json({ error: 'El Botón Mágico no está configurado en este servidor (faltan variables de entorno).' });
    }
    const { modo, confirmacion } = req.body;
    const scope = scopeEdificio(req);
    let equiposObjetivo, nombreLote;

    if (modo === 'equipo') {
      const equipoId = parseInt(req.body.equipo_id);
      if (!Number.isInteger(equipoId)) return res.status(400).json({ error: 'Falta equipo_id' });
      const params = [equipoId];
      let q = 'SELECT * FROM equipos WHERE id = $1 AND eliminado_en IS NULL';
      if (scope != null) { params.push(scope); q += ' AND edificio_id = $2'; }
      const { rows } = await pool.query(q, params);
      if (!rows[0]) return res.status(404).json({ error: 'Equipo no encontrado' });
      if (confirmacion !== rows[0].numero_serie) {
        return res.status(400).json({ error: 'La confirmación no coincide con el número de serie del equipo.' });
      }
      equiposObjetivo = rows;
      nombreLote = `Wipe equipo ${rows[0].id_activo || rows[0].numero_serie}`;
    } else if (modo === 'edificio') {
      const edificioId = parseInt(req.body.edificio_id);
      if (!Number.isInteger(edificioId)) return res.status(400).json({ error: 'Falta edificio_id' });
      if (scope != null && scope !== edificioId) {
        return res.status(403).json({ error: 'No tienes permisos sobre ese edificio' });
      }
      const { rows: edRows } = await pool.query('SELECT * FROM edificios WHERE id = $1', [edificioId]);
      if (!edRows[0]) return res.status(404).json({ error: 'Edificio no encontrado' });
      if (confirmacion !== edRows[0].nombre) {
        return res.status(400).json({ error: 'La confirmación no coincide con el nombre del edificio.' });
      }
      const { rows } = await pool.query('SELECT * FROM equipos WHERE edificio_id = $1 AND eliminado_en IS NULL', [edificioId]);
      equiposObjetivo = rows;
      nombreLote = `Wipe edificio ${edRows[0].nombre}`;
    } else {
      return res.status(400).json({ error: 'modo inválido (debe ser "equipo" o "edificio")' });
    }

    const endpoints = await action1.listarEndpoints();
    const porSerie = new Map();
    for (const ep of endpoints) {
      const key = normalizarSerie(ep.serial);
      if (key) porSerie.set(key, ep);
    }

    const conAgente = [];
    const sinAgente = [];
    for (const eq of equiposObjetivo) {
      const ep = eq.numero_serie ? porSerie.get(normalizarSerie(eq.numero_serie)) : null;
      if (ep) conAgente.push({ equipo: eq, endpoint: ep });
      else sinAgente.push({ equipo_id: eq.id, id_activo: eq.id_activo, numero_serie: eq.numero_serie });
    }

    if (conAgente.length === 0) {
      return res.status(400).json({ error: 'Ninguno de los equipos seleccionados tiene el agente de wipe remoto instalado.' });
    }

    const loteId = conAgente.length > 1 ? require('crypto').randomUUID() : null;
    const usuarioNombre = req.user.nombre || req.user.usuario;

    let instanceId = null, errorDisparo = null;
    try {
      const r = await action1.dispararWipe(conAgente.map(c => c.endpoint.id), nombreLote);
      instanceId = r?.id || null;
    } catch (err) {
      errorDisparo = err.message;
    }

    for (const { equipo, endpoint } of conAgente) {
      await pool.query(
        `INSERT INTO wipes (edificio_id, equipo_id, numero_serie, endpoint_id, nombre_equipo, lote_id, action1_instance_id, estado, detalle_error, usuario_id, usuario_nombre)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [equipo.edificio_id, equipo.id, equipo.numero_serie, endpoint.id, endpoint.name || endpoint.device_name,
         loteId, instanceId, errorDisparo ? 'error' : 'disparado', errorDisparo,
         req.user.id, usuarioNombre]
      );
    }

    if (errorDisparo) {
      return res.status(502).json({ error: `El servicio de wipe remoto rechazó la ejecución: ${errorDisparo}`, sinAgente });
    }
    res.json({
      ok: true, disparados: conAgente.length, sinAgente, instance_id: instanceId,
      equipos: conAgente.map(c => ({ equipo_id: c.equipo.id, id_activo: c.equipo.id_activo, numero_serie: c.equipo.numero_serie })),
    });
  } catch (err) {
    error500(res, err);
  }
});

// GET /api/boton-magico/historial — auditoría de wipes disparados
app.get('/api/boton-magico/historial', requirePuedeWipe, async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const { params, add } = mkParams();
    let q = `SELECT w.*, e.nombre AS edificio_nombre FROM wipes w JOIN edificios e ON e.id = w.edificio_id WHERE 1=1`;
    if (scope != null) q += ` AND w.edificio_id = ${add(scope)}`;
    q += ' ORDER BY w.created_at DESC';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// ── Usuarios asignables (para dropdown de tareas) ─────────────────────────────
app.get('/api/usuarios/asignables', async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [];
    let q = "SELECT id, nombre, usuario, rol FROM usuarios WHERE activo = true AND rol IN ('admin','it')";
    if (scope != null) { params.push(scope); q += ` AND (edificio_id = $${params.length} OR edificio_id IS NULL)`; }
    q += ' ORDER BY nombre';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// ── Tablero de agentes por piso/mesa ──────────────────────────────────────────
// El piso de cada agente se deriva en vivo del piso de sus equipos (el más
// frecuente si tiene varios), para que quede siempre sincronizado con
// Inventario. Solo la mesa (1 o 2) dentro de ese piso se persiste. Requiere
// un edificio específico — no tiene sentido agregar asientos entre edificios.
app.get('/api/agentes/tablero', async (req, res) => {
  try {
    let scope = scopeEdificio(req);
    // IT puede pedir el tablero de OTRO edificio (vía ?edificio=) para elegir
    // el piso de destino al trasladar un agente ahí; scopeEdificio() por
    // diseño ignora ese parámetro para IT en el resto de la app.
    if (req.user.rol === 'it' && req.user.edificio_id != null) {
      const q = parseInt(req.query.edificio);
      if (Number.isInteger(q)) scope = q;
    }
    if (scope == null) return res.json({ pisos: [], tablero: {} });

    const { rows: equipos } = await pool.query(
      "SELECT piso, responsable, estado FROM equipos WHERE responsable IS NOT NULL AND responsable != '' AND piso IS NOT NULL AND piso != '' AND piso != 'BODEGA' AND edificio_id = $1",
      [scope]
    );

    const porAgente = new Map();
    for (const e of equipos) {
      const nombre = (e.responsable || '').trim();
      if (!nombre) continue;
      const key = nombre.toUpperCase();
      if (!porAgente.has(key)) porAgente.set(key, { nombre, pisos: new Map(), estados: new Set() });
      const info = porAgente.get(key);
      info.pisos.set(e.piso, (info.pisos.get(e.piso) || 0) + 1);
      if (e.estado) info.estados.add(e.estado);
    }

    // estado a mostrar en el anillo del avatar: prioriza lo mas urgente/notable
    // entre todos los equipos de ese agente
    const PRIORIDAD_ESTADO = ['En revisión', 'En uso', 'Disponible'];
    function estadoPrincipal(estados) {
      for (const e of PRIORIDAD_ESTADO) if (estados.has(e)) return e;
      return null;
    }

    // piso derivado = el más frecuente entre los equipos de ese agente
    const derivados = new Map(); // key -> { nombre, piso, estado }
    for (const [key, info] of porAgente) {
      let mejorPiso = null, mejorCount = -1;
      for (const [piso, count] of info.pisos) {
        if (count > mejorCount) { mejorPiso = piso; mejorCount = count; }
      }
      derivados.set(key, { nombre: info.nombre, piso: mejorPiso, estado: estadoPrincipal(info.estados) });
    }
    // Agentes del registro en este edificio que todavía no tienen equipo
    for (const a of await personasReg.agentesSinEquipo(pool, scope)) {
      if (!derivados.has(a.key)) derivados.set(a.key, { nombre: a.nombre, piso: a.piso, estado: null, sinEquipo: true });
    }

    const { rows: edifRows } = await pool.query('SELECT capacidad_mesa FROM edificios WHERE id = $1', [scope]);
    const capacidadMesa = edifRows[0]?.capacidad_mesa || 7;

    const { rows: asientosRows } = await pool.query('SELECT * FROM asientos_agentes WHERE edificio_id = $1', [scope]);
    const asientosMap = new Map(asientosRows.map(a => [a.agente_key, a]));

    // ocupación actual por piso+mesa (solo contando agentes que siguen vigentes)
    const ocupacion = new Map();
    for (const [key, a] of asientosMap) {
      const info = derivados.get(key);
      if (!info) continue;
      const k = `${info.piso}|${a.mesa}`;
      ocupacion.set(k, (ocupacion.get(k) || 0) + 1);
    }

    // asignar mesa a agentes nuevos sin asiento persistido todavía: cae en la
    // primera mesa con lugar libre, y si todas están al tope de su capacidad
    // se genera una mesa nueva automáticamente.
    for (const [key, info] of derivados) {
      if (asientosMap.has(key)) continue;
      let mesa = 1;
      while ((ocupacion.get(`${info.piso}|${mesa}`) || 0) >= capacidadMesa) mesa++;
      ocupacion.set(`${info.piso}|${mesa}`, (ocupacion.get(`${info.piso}|${mesa}`) || 0) + 1);
      await pool.query(
        'INSERT INTO asientos_agentes (agente_nombre, agente_key, mesa, edificio_id) VALUES ($1,$2,$3,$4) ON CONFLICT (agente_key, edificio_id) DO NOTHING',
        [info.nombre, key, mesa, scope]
      );
      asientosMap.set(key, { agente_key: key, agente_nombre: info.nombre, mesa });
    }

    const tablero = {};
    for (const [key, info] of derivados) {
      if (!tablero[info.piso]) tablero[info.piso] = {};
      const mesa = asientosMap.get(key)?.mesa || 1;
      if (!tablero[info.piso][mesa]) tablero[info.piso][mesa] = [];
      tablero[info.piso][mesa].push({ nombre: info.nombre, estado: info.estado, sinEquipo: !!info.sinEquipo });
    }
    for (const piso of Object.keys(tablero)) {
      for (const mesa of Object.keys(tablero[piso])) {
        tablero[piso][mesa].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
      }
    }

    res.json({ pisos: Object.keys(tablero).sort(), tablero, capacidadMesa });
  } catch (err) {
    error500(res, err);
  }
});

// PUT /api/agentes/mover — mueve un agente a otro piso/mesa (admin e IT)
app.put('/api/agentes/mover', requireRol('admin', 'it'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    if (scope == null) return res.status(400).json({ error: 'Debe seleccionar un edificio' });

    const { agente, piso, mesa } = req.body;
    if (!agente || !piso || !Number.isInteger(mesa) || mesa < 1) {
      return res.status(400).json({ error: 'Faltan datos (agente, piso, mesa)' });
    }
    // El piso destino tiene que existir en el catálogo de pisos del edificio
    await catalogos.validarValor(pool, 'piso', piso, { padre: String(scope), conservar: true });
    const agenteTrim = agente.trim();
    const key = agenteTrim.toUpperCase();

    const { rows: equiposAgente } = await pool.query(
      'SELECT id, id_activo, numero_serie, piso FROM equipos WHERE UPPER(TRIM(responsable)) = $1 AND edificio_id = $2',
      [key, scope]
    );
    if (equiposAgente.length === 0) {
      return res.status(404).json({ error: 'No se encontró ningún equipo con ese responsable' });
    }

    for (const eq of equiposAgente) {
      if (eq.piso === piso) continue;
      await pool.query('UPDATE equipos SET piso = $1 WHERE id = $2', [piso, eq.id]);
      const label = eq.id_activo || eq.numero_serie || String(eq.id);
      await pool.query(
        `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
         VALUES ($1,$2,$3,$4,'piso',$5,$6,$7)`,
        [eq.id, label, req.user.id, req.user.nombre || req.user.usuario, eq.piso, piso, scope]
      );
    }

    await pool.query(
      `INSERT INTO asientos_agentes (agente_nombre, agente_key, mesa, edificio_id)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (agente_key, edificio_id) DO UPDATE SET mesa = $3, updated_at = NOW()`,
      [agenteTrim, key, mesa, scope]
    );

    res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

// GET /api/agentes/edificios — resumen para la vista de edificios de Agentes:
// cada edificio visible para el usuario con sus pisos y cuántos agentes tiene
// cada uno. Usa la misma regla que el tablero (piso más frecuente de los
// equipos del agente, sin BODEGA). Un usuario con edificio fijo ve solo el suyo.
app.get('/api/agentes/edificios', async (req, res) => {
  try {
    const fijo = req.user.edificio_id;
    const { rows: edificios } = await pool.query(
      fijo != null ? 'SELECT id, nombre FROM edificios WHERE id = $1' : 'SELECT id, nombre FROM edificios ORDER BY nombre',
      fijo != null ? [fijo] : []
    );
    const { rows: equipos } = await pool.query(
      `SELECT edificio_id, piso, UPPER(TRIM(responsable)) AS agente FROM equipos
       WHERE eliminado_en IS NULL AND responsable IS NOT NULL AND TRIM(responsable) != ''
         AND piso IS NOT NULL AND piso != '' AND piso != 'BODEGA'`
    );
    // edificio -> agente -> piso -> cantidad de equipos
    const conteo = new Map();
    for (const e of equipos) {
      if (!conteo.has(e.edificio_id)) conteo.set(e.edificio_id, new Map());
      const porAgente = conteo.get(e.edificio_id);
      if (!porAgente.has(e.agente)) porAgente.set(e.agente, new Map());
      const pisos = porAgente.get(e.agente);
      pisos.set(e.piso, (pisos.get(e.piso) || 0) + 1);
    }
    // Más los agentes del registro ubicados en el edificio que aún no tienen equipo
    for (const ed of edificios) {
      if (!conteo.has(ed.id)) conteo.set(ed.id, new Map());
      const porAgente = conteo.get(ed.id);
      for (const a of await personasReg.agentesSinEquipo(pool, ed.id)) {
        if (!porAgente.has(a.key)) porAgente.set(a.key, new Map([[a.piso, 1]]));
      }
    }
    const resultado = edificios.map(ed => {
      const porPiso = new Map();
      for (const pisos of (conteo.get(ed.id) || new Map()).values()) {
        let mejor = null, max = -1;
        for (const [piso, n] of pisos) if (n > max) { mejor = piso; max = n; }
        porPiso.set(mejor, (porPiso.get(mejor) || 0) + 1);
      }
      const pisos = [...porPiso].map(([piso, agentes]) => ({ piso, agentes })).sort((a, b) => a.piso.localeCompare(b.piso, 'es', { numeric: true }));
      return { id: ed.id, nombre: ed.nombre, pisos, agentes: pisos.reduce((s, p) => s + p.agentes, 0) };
    });
    res.json(resultado);
  } catch (err) {
    error500(res, err);
  }
});

// PUT /api/agentes/trasladar — mueve un agente (y sus equipos) a otro edificio,
// o lo intercambia con un agente de ese edificio. Admin con alcance global, o
// IT, porque toca dos edificios. Un IT solo puede trasladar DESDE su propio
// edificio (no puede orquestar un traslado entre dos edificios ajenos). Cada
// equipo que cambia de edificio o de piso queda en el historial. Body:
// { agente, origen, destino, piso, intercambiarCon? } — piso es el piso de
// destino del agente que se traslada; en un intercambio, el otro agente toma
// el piso y la mesa que deja el primero.
app.put('/api/agentes/trasladar', requireRol('admin', 'it'), async (req, res) => {
  const fijo = req.user.edificio_id;
  const { agente, piso, intercambiarCon } = req.body;
  const origen = parseInt(req.body.origen), destino = parseInt(req.body.destino);
  if (!agente?.trim() || !piso?.trim() || !Number.isInteger(origen) || !Number.isInteger(destino)) {
    return res.status(400).json({ error: 'Faltan datos (agente, origen, destino, piso)' });
  }
  if (fijo != null && req.user.rol !== 'it') return res.status(403).json({ error: 'No tienes permisos para esta acción' });
  if (fijo != null && origen !== fijo) {
    return res.status(403).json({ error: 'Solo puedes trasladar agentes desde tu propio edificio' });
  }
  if (origen === destino) return res.status(400).json({ error: 'El edificio de destino debe ser distinto al de origen' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: eds } = await client.query('SELECT id, nombre FROM edificios WHERE id = ANY($1)', [[origen, destino]]);
    const nombreEd = new Map(eds.map(e => [e.id, e.nombre]));
    if (nombreEd.size !== 2) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Edificio no encontrado' }); }
    const usuarioNombre = req.user.nombre || req.user.usuario;
    // El piso de llegada sale del catálogo de pisos del edificio destino
    await catalogos.validarValor(client, 'piso', piso, { padre: String(destino), conservar: true });

    // Mueve todos los equipos (no eliminados) de un agente a otro edificio y
    // piso, registra cada cambio y devuelve el piso y la mesa que deja.
    async function mover(nombre, desde, hacia, pisoNuevo, mesaNueva, nota) {
      const key = nombre.trim().toUpperCase();
      const { rows: equipos } = await client.query(
        'SELECT id, id_activo, numero_serie, piso FROM equipos WHERE UPPER(TRIM(responsable)) = $1 AND edificio_id = $2 AND eliminado_en IS NULL',
        [key, desde]
      );
      if (equipos.length === 0) throw Object.assign(new Error('sin equipos'), { status: 404, msg: `${nombre} no tiene equipos en ${nombreEd.get(desde)}` });
      const { rows: [asiento] } = await client.query('SELECT mesa FROM asientos_agentes WHERE agente_key = $1 AND edificio_id = $2', [key, desde]);
      const pisoAnterior = equipos[0].piso;
      for (const eq of equipos) {
        const label = eq.id_activo || eq.numero_serie || String(eq.id);
        await client.query('UPDATE equipos SET edificio_id = $1, piso = $2, updated_at = NOW() WHERE id = $3', [hacia, pisoNuevo, eq.id]);
        const registrar = (campo, ant, nuevo) => client.query(
          `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, nota, edificio_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [eq.id, label, req.user.id, usuarioNombre, campo, ant, nuevo, nota, hacia]
        );
        await registrar('edificio', nombreEd.get(desde), nombreEd.get(hacia));
        if (eq.piso !== pisoNuevo) await registrar('piso', eq.piso || '', pisoNuevo);
        // Otro edificio → otra sigla: el equipo recibe su ID del edificio nuevo
        await activos.asignarIdActivo(client, eq.id, req.user, `Traslado a ${nombreEd.get(hacia)}`);
      }
      await client.query('DELETE FROM asientos_agentes WHERE agente_key = $1 AND edificio_id = $2', [key, desde]);
      if (mesaNueva != null) {
        await client.query(
          `INSERT INTO asientos_agentes (agente_nombre, agente_key, mesa, edificio_id) VALUES ($1,$2,$3,$4)
           ON CONFLICT (agente_key, edificio_id) DO UPDATE SET mesa = $3, updated_at = NOW()`,
          [nombre.trim(), key, mesaNueva, hacia]
        );
      }
      // Línea de tiempo de RRHH de la persona dueña de esos equipos
      const { rows: duenos } = await client.query(
        'SELECT DISTINCT p.* FROM equipos q JOIN correo_personas p ON p.id = q.persona_id WHERE q.id = ANY($1::int[])', [equipos.map(e => e.id)]);
      const { rows: [ofDestino] } = await client.query('SELECT id FROM correo_oficinas WHERE edificio_id = $1', [hacia]);
      for (const p of duenos) {
        await fichaAgente.registrarEvento(client, p.id, { tipo: 'cambio_oficina', titulo: 'Traslado de edificio',
          ant: `${nombreEd.get(desde)}${pisoAnterior ? ` · ${pisoAnterior}` : ''}`, nuevo: `${nombreEd.get(hacia)} · ${pisoNuevo}`, nota }, { id: req.user.id, nombre: usuarioNombre });
        if (ofDestino) await fichaAgente.moverPertenencia(client, p, ofDestino.id, { id: req.user.id, nombre: usuarioNombre });
      }
      return { piso: pisoAnterior, mesa: asiento?.mesa ?? null, equipos: equipos.length };
    }

    let resultado;
    if (intercambiarCon?.trim()) {
      const nota = `Intercambio: ${agente.trim()} ↔ ${intercambiarCon.trim()}`;
      const keyB = intercambiarCon.trim().toUpperCase();
      const { rows: [asientoB] } = await client.query('SELECT mesa FROM asientos_agentes WHERE agente_key = $1 AND edificio_id = $2', [keyB, destino]);
      const a = await mover(agente, origen, destino, piso.trim(), asientoB?.mesa ?? null, nota);
      const b = await mover(intercambiarCon, destino, origen, a.piso, a.mesa, nota);
      resultado = { ok: true, intercambio: true, equipos: a.equipos + b.equipos };
    } else {
      const a = await mover(agente, origen, destino, piso.trim(), null, `Traslado de ${agente.trim()}`);
      resultado = { ok: true, intercambio: false, equipos: a.equipos };
    }
    await client.query('COMMIT');
    res.json(resultado);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.status) return res.status(err.status).json({ error: err.msg });
    error500(res, err);
  } finally {
    client.release();
  }
});

// GET /api/agentes/destinos-traslado — lista liviana (id, nombre) de todos
// los edificios, para elegir el destino al trasladar un agente. A diferencia
// de /api/edificios (abajo), un IT con edificio fijo también la puede pedir:
// el traslado siempre parte de su propio edificio hacia otro, así que
// necesita saber qué otros edificios existen.
app.get('/api/agentes/destinos-traslado', requireRol('admin', 'it'), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, nombre, marca FROM edificios ORDER BY nombre');
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// ── Edificios (Fase 2) ────────────────────────────────────────────────────────
// Solo visible para cuentas de alcance global (admin, y el observador global).
// Un observador limitado a un edificio no necesita ni debe ver esta lista.
app.get('/api/edificios', requireRol('admin', 'observador'), async (req, res) => {
  try {
    if (req.user.edificio_id != null) {
      return res.status(403).json({ error: 'No tienes permisos para esta acción' });
    }
    const { rows } = await pool.query('SELECT id, nombre, marca FROM edificios ORDER BY nombre');
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

app.post('/api/edificios', requireRol('admin'), async (req, res) => {
  try {
    const { nombre } = req.body;
    if (!nombre || !nombre.trim()) return res.status(400).json({ error: 'El nombre es obligatorio' });
    const { rows } = await pool.query(
      'INSERT INTO edificios (nombre) VALUES ($1) RETURNING id, nombre',
      [nombre.trim()]
    );
    await activos.asegurarSiglas(pool);
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Ya existe un edificio con ese nombre' });
    error500(res, err);
  }
});

// PUT /api/edificios/:id/marca { marca } — marca del proyecto del edificio
// (CRM de sus agentes y nombre de su grupo de Telegram)
app.put('/api/edificios/:id/marca', requireRol('admin'), async (req, res) => {
  try {
    const marca = String(req.body?.marca ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const { rows: [ed] } = await pool.query('UPDATE edificios SET marca = $1 WHERE id = $2 RETURNING id, nombre, marca', [marca, parseInt(req.params.id)]);
    if (!ed) return res.status(404).json({ error: 'El edificio no existe' });
    res.json(ed);
  } catch (err) { error500(res, err); }
});

// PUT /api/edificios/capacidad-mesa — cuántos agentes entran por mesa antes de
// que el tablero de Agentes genere una mesa nueva automáticamente. Siempre
// sobre el edificio del propio scope (admin puede elegir uno con ?edificio=).
app.put('/api/edificios/capacidad-mesa', requireRol('admin', 'it'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    if (scope == null) return res.status(400).json({ error: 'Debe seleccionar un edificio' });
    const capacidad = parseInt(req.body.capacidad);
    if (!Number.isInteger(capacidad) || capacidad < 1 || capacidad > 50) {
      return res.status(400).json({ error: 'La capacidad debe ser un número entero entre 1 y 50' });
    }
    await pool.query('UPDATE edificios SET capacidad_mesa = $1 WHERE id = $2', [capacidad, scope]);
    res.json({ ok: true, capacidad });
  } catch (err) {
    error500(res, err);
  }
});

// ── Stock de accesorios (por edificio) ───────────────────────────────────────
// Cubre audífonos, monitores y celulares disponibles para entregar. Cada
// edificio puede manejar varios modelos a la vez de cada categoría, por eso
// es una lista (accesorios_stock) y no un único número. El campo "atributo"
// solo aplica a audífonos (tipo de conexión); en monitores/celulares queda
// vacío.
const CATEGORIAS_ACCESORIO = ['audifonos', 'monitores', 'celulares'];
const TIPOS_CONEXION_AUDIFONO = ['bluetooth', 'usb_2.4ghz'];

function validarAccesorio(body) {
  if (!CATEGORIAS_ACCESORIO.includes(body.categoria)) return 'Categoría inválida';
  const modelo = (body.modelo || '').trim();
  if (!modelo) return 'El modelo es obligatorio';
  if (body.categoria === 'audifonos' && !TIPOS_CONEXION_AUDIFONO.includes(body.atributo)) {
    return 'Tipo de conexión inválido';
  }
  const cantidad = parseInt(body.cantidad);
  if (!Number.isInteger(cantidad) || cantidad < 0 || cantidad > 9999) {
    return 'La cantidad debe ser un número entero entre 0 y 9999';
  }
  return null;
}

// GET /api/accesorios?categoria=audifonos|monitores|celulares — cualquier rol
// autenticado puede verlo. Con un edificio puntual en el scope devuelve solo
// sus filas; en alcance global (admin/observador sin ?edificio=) devuelve las
// de todos los edificios con el nombre del edificio incluido, para agrupar
// en el frontend.
app.get('/api/accesorios', async (req, res) => {
  try {
    if (!CATEGORIAS_ACCESORIO.includes(req.query.categoria)) {
      return res.status(400).json({ error: 'Categoría inválida' });
    }
    const scope = scopeEdificio(req);
    if (scope != null) {
      const { rows } = await pool.query(
        'SELECT id, modelo, atributo, cantidad FROM accesorios_stock WHERE edificio_id = $1 AND categoria = $2 ORDER BY modelo',
        [scope, req.query.categoria]
      );
      return res.json(rows);
    }
    const { rows } = await pool.query(
      `SELECT a.id, a.edificio_id, e.nombre AS edificio_nombre, a.modelo, a.atributo, a.cantidad
       FROM accesorios_stock a
       JOIN edificios e ON e.id = a.edificio_id
       WHERE a.categoria = $1
       ORDER BY e.nombre, a.modelo`,
      [req.query.categoria]
    );
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// POST /api/accesorios — admin e IT agregan un modelo nuevo al edificio del scope
app.post('/api/accesorios', requireRol('admin', 'it'), async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    if (scope == null) return res.status(400).json({ error: 'Debe seleccionar un edificio' });
    const error = validarAccesorio(req.body);
    if (error) return res.status(400).json({ error });
    await catalogos.validarCampos(pool, req.body, [['modelo', 'accesorio_modelo', req.body.categoria]]);
    const atributo = req.body.categoria === 'audifonos' ? req.body.atributo : null;
    const { rows } = await pool.query(
      `INSERT INTO accesorios_stock (edificio_id, categoria, modelo, atributo, cantidad)
       VALUES ($1,$2,$3,$4,$5) RETURNING id, modelo, atributo, cantidad`,
      [scope, req.body.categoria, req.body.modelo.trim(), atributo, parseInt(req.body.cantidad)]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

// PUT /api/accesorios/:id — admin e IT editan un modelo existente de su propio edificio
app.put('/api/accesorios/:id', requireRol('admin', 'it'), async (req, res) => {
  try {
    const { rows: [item] } = await pool.query('SELECT * FROM accesorios_stock WHERE id = $1', [req.params.id]);
    const scope = scopeEdificio(req);
    if (!item || (scope != null && item.edificio_id !== scope)) {
      return res.status(404).json({ error: 'No encontrado' });
    }
    const categoria = req.body.categoria || item.categoria;
    const error = validarAccesorio({ ...req.body, categoria });
    if (error) return res.status(400).json({ error });
    await catalogos.validarCampos(pool, req.body, [['modelo', 'accesorio_modelo', categoria]], item);
    const atributo = categoria === 'audifonos' ? req.body.atributo : null;
    const { rows } = await pool.query(
      `UPDATE accesorios_stock SET modelo = $1, atributo = $2, cantidad = $3 WHERE id = $4
       RETURNING id, modelo, atributo, cantidad`,
      [req.body.modelo.trim(), atributo, parseInt(req.body.cantidad), req.params.id]
    );
    res.json(rows[0]);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    error500(res, err);
  }
});

// DELETE /api/accesorios/:id — admin e IT eliminan un modelo de su propio edificio
app.delete('/api/accesorios/:id', requireRol('admin', 'it'), async (req, res) => {
  try {
    const { rows: [item] } = await pool.query('SELECT * FROM accesorios_stock WHERE id = $1', [req.params.id]);
    const scope = scopeEdificio(req);
    if (!item || (scope != null && item.edificio_id !== scope)) {
      return res.status(404).json({ error: 'No encontrado' });
    }
    await pool.query('DELETE FROM accesorios_stock WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// ── Gestión de usuarios (solo admin) ─────────────────────────────────────────
app.get('/api/usuarios', leerAdmin, async (req, res) => {
  try {
    const scope = scopeEdificio(req);
    const params = [];
    let q = 'SELECT id, nombre, usuario, rol, activo, edificio_id, permisos, puede_wipe, created_at FROM usuarios';
    if (scope != null) { params.push(scope); q += ` WHERE edificio_id = $${params.length}`; }
    q += ' ORDER BY created_at';
    const { rows } = await pool.query(q, params);
    res.json(rows);
  } catch (err) {
    error500(res, err);
  }
});

// ── Permisos de área (ver PERMISOS_AREA en auth.js) ─────────────────────────
// Los permisos de un área con gerente (ej. Correos) solo los cambia ese
// gerente o un super admin del .env: así un admin cualquiera no puede darse
// acceso a las claves de los buzones. Las áreas sin gerente, cualquier admin.
async function permisosQuePuedeCambiar(req) {
  const yo = await usuarioActual(req.user.id);
  const nivelYo = nivelCorreos(yo);
  return PERMISOS_AREA.filter(p => {
    const gerenteArea = PERMISOS_AREA.find(x => x.area === p.area && x.gerente);
    if (!gerenteArea) return true;
    return p.area === 'correos' ? nivelYo === 'gerente' : (yo?.permisos || []).includes(gerenteArea.id);
  }).map(p => p.id);
}
// Valida la lista pedida contra el rol y lo que el admin puede cambiar.
// Devuelve { permisos, cambios: [{permiso, accion}] } o { error }.
async function resolverPermisos(req, rol, pedidos, actuales = []) {
  if (pedidos === undefined) return { permisos: actuales, cambios: [] };
  if (!Array.isArray(pedidos)) return { error: 'Permisos inválidos' };
  const lista = [...new Set(pedidos.map(String))];
  const desconocido = lista.find(id => !permisoDef(id));
  if (desconocido) return { error: `Permiso desconocido: ${desconocido}` };
  const incompatible = lista.find(id => !permisoDef(id).roles.includes(rol));
  if (incompatible) {
    const d = permisoDef(incompatible);
    return { error: `${d.nombre} requiere rol ${d.roles.join(' o ')}` };
  }
  const cambios = [
    ...lista.filter(id => !actuales.includes(id)).map(permiso => ({ permiso, accion: 'otorgado' })),
    ...actuales.filter(id => !lista.includes(id)).map(permiso => ({ permiso, accion: 'quitado' })),
  ];
  if (cambios.length) {
    const puede = await permisosQuePuedeCambiar(req);
    // Quitar un permiso que el nuevo rol ya no admite no necesita al gerente
    const prohibido = cambios.find(c => !puede.includes(c.permiso) && !(c.accion === 'quitado' && !permisoDef(c.permiso)?.roles.includes(rol)));
    if (prohibido) return { error: `Solo el gerente del área puede cambiar el permiso "${permisoDef(prohibido.permiso)?.nombre || prohibido.permiso}"` };
  }
  return { permisos: lista, cambios };
}
async function registrarPermisos(db, req, usuario, cambios) {
  for (const c of cambios) {
    await db.query(
      `INSERT INTO usuarios_permisos_historial (usuario_id, usuario_nombre, permiso, accion, por_id, por_nombre)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [usuario.id, `${usuario.nombre} (${usuario.usuario})`, c.permiso, c.accion, req.user.id, req.user.nombre || req.user.usuario]);
  }
}

// GET /api/usuarios/permisos — catálogo, cuáles puede cambiar quien pregunta
// y el historial de cambios de permisos
app.get('/api/usuarios/permisos', leerAdmin, async (req, res) => {
  try {
    const { rows: historial } = await pool.query(
      'SELECT * FROM usuarios_permisos_historial ORDER BY created_at DESC, id DESC LIMIT 100');
    res.json({ catalogo: PERMISOS_AREA, puedeCambiar: await permisosQuePuedeCambiar(req), historial });
  } catch (err) { error500(res, err); }
});

app.post('/api/usuarios', requireRol('admin'), async (req, res) => {
  try {
    const { nombre, usuario, password, rol, edificio_id, puede_wipe } = req.body;
    if (!nombre || !usuario || !password || !rol) {
      return res.status(400).json({ error: 'Todos los campos son obligatorios' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
    }
    if (rol === 'it' && !edificio_id) {
      return res.status(400).json({ error: 'Las cuentas IT deben tener un edificio asignado' });
    }
    const perm = await resolverPermisos(req, rol, req.body.permisos ?? [], []);
    if (perm.error) return res.status(400).json({ error: perm.error });
    const edificioIdFinal = rol === 'admin' ? null : (edificio_id || null);
    const hash = bcrypt.hashSync(password, 10);
    const { rows } = await pool.query(
      'INSERT INTO usuarios (nombre, usuario, password_hash, rol, edificio_id, permisos, puede_wipe) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [nombre, usuario, hash, rol, edificioIdFinal, perm.permisos, !!puede_wipe]
    );
    await registrarPermisos(pool, req, { id: rows[0].id, nombre, usuario }, perm.cambios);
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'El nombre de usuario ya existe' });
    error500(res, err);
  }
});

app.put('/api/usuarios/:id', requireRol('admin'), async (req, res) => {
  try {
    const { nombre, usuario, password, rol, activo, edificio_id, puede_wipe } = req.body;
    if (rol === 'it' && !edificio_id) {
      return res.status(400).json({ error: 'Las cuentas IT deben tener un edificio asignado' });
    }
    if (password && password.length < 8) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
    }
    const { rows: [actual] } = await pool.query('SELECT id, permisos FROM usuarios WHERE id = $1', [req.params.id]);
    if (!actual) return res.status(404).json({ error: 'No encontrado' });
    // Si no se mandan permisos se conservan los que el nuevo rol admite; los
    // que ya no corresponden al rol se quitan (y quedan registrados).
    const pedidos = req.body.permisos !== undefined ? req.body.permisos
      : (actual.permisos || []).filter(id => permisoDef(id)?.roles.includes(rol));
    const perm = await resolverPermisos(req, rol, pedidos, actual.permisos || []);
    if (perm.error) return res.status(400).json({ error: perm.error });
    const edificioIdFinal = rol === 'admin' ? null : (edificio_id || null);
    if (password) {
      const hash = bcrypt.hashSync(password, 10);
      await pool.query(
        'UPDATE usuarios SET nombre=$1, usuario=$2, password_hash=$3, rol=$4, activo=$5, edificio_id=$6, permisos=$7, puede_wipe=$8 WHERE id=$9',
        [nombre, usuario, hash, rol, activo, edificioIdFinal, perm.permisos, !!puede_wipe, req.params.id]
      );
    } else {
      await pool.query(
        'UPDATE usuarios SET nombre=$1, usuario=$2, rol=$3, activo=$4, edificio_id=$5, permisos=$6, puede_wipe=$7 WHERE id=$8',
        [nombre, usuario, rol, activo, edificioIdFinal, perm.permisos, !!puede_wipe, req.params.id]
      );
    }
    await registrarPermisos(pool, req, { id: actual.id, nombre, usuario }, perm.cambios);
    res.json({ ok: true });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'El nombre de usuario ya existe' });
    error500(res, err);
  }
});

app.delete('/api/usuarios/:id', requireRol('admin'), async (req, res) => {
  try {
    if (parseInt(req.params.id) === req.user.id) {
      return res.status(400).json({ error: 'No puedes eliminar tu propio usuario' });
    }
    await pool.query('DELETE FROM usuarios WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    error500(res, err);
  }
});

// ── Catálogos de opciones (listas para las entradas de datos) ───────────────
app.use('/api/catalogos', catalogos.catalogosRouter({ pool, error500, requireRol }));

// ── Correos corporativos (personas, cuentas, claves cifradas, importación) ──
app.use('/api/correos', require('./correos')({ pool, error500, usuarioActual, nivelCorreos }));

// Ficha única del agente: identidad, ciclo de vida, RRHH, perfiles, documentos
app.use('/api/fichas', fichaAgente({ pool, error500, esSuperAdmin, scopeEdificio }));
// Subir agentes desde Excel (una fila por agente con correo, sistemas y equipo)
app.use('/api/importar-agentes', require('./importarAgentes')({ pool, error500 }));
app.use('/api/recorrido', require('./recorrido')({ pool, error500 }));
app.use('/api/cola', require('./tickets')({ pool, error500, scopeEdificio, requireRol }));
// Evidencias del SGSI (las automáticas salen de altas y bajas; ver evidencias.js)
app.use('/api/gobernanza/evidencias', leerAdmin, require('./evidencias').router({ pool, error500 }));
app.use('/api/gobernanza', leerAdmin, require('./gobernanza')({ pool, error500 }));
app.use('/api/inventario', require('./inventario')({ pool, error500, requireRol, scopeEdificio }));

// ── Seguridad (riesgos, controles, activos, plan de acción, procedimientos) ─
app.use('/api/seguridad', leerAdmin, require('./seguridad')({ pool, error500 }));

// ── Integraciones → Telegram (destinos, prueba, registro de mensajes) ─────
// /detectar lee (y consume) las novedades del bot en Telegram: solo admin
app.use('/api/telegram/detectar', requireRol('admin'));
app.use('/api/telegram', leerAdmin, telegramAvisos.router({ pool, error500 }));

// ── Servir frontend compilado (producción) ────────────────────────────────────
const DIST = path.join(__dirname, 'frontend', 'dist');
if (fs.existsSync(DIST)) {
  // index.html nunca se guarda en caché (así cada visita sabe cuál es la
  // versión actual); los archivos de /assets llevan un hash en el nombre, así
  // que se pueden guardar para siempre.
  app.use(express.static(DIST, {
    setHeaders: (res, archivo) => {
      if (archivo.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      else if (archivo.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  // Un archivo de /assets que ya no existe (de una versión anterior) da 404,
  // no la página: así el navegador sabe que tiene que recargar.
  app.get('/assets/{*splat}', (req, res) => res.status(404).end());
  app.get('/{*splat}', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST, 'index.html'));
  });
}

// ── Arrancar servidor ─────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || '3001');
const HOST = process.env.HOST || '127.0.0.1';

initPromise.then(() => {
  telegramAvisos.iniciar(pool);
  require('./seguimiento').iniciar(pool);
  app.listen(PORT, HOST, () => {
    console.log(`Servidor en http://${HOST}:${PORT}`);
  });
});
