// ── Ficha única del agente ────────────────────────────────────────────────────
// Todo lo de una persona del registro (correo_personas) en un solo lugar:
// identidad (nombre real, documento y su foto cifrada), ciclo de vida
// (candidato → tomado → activo, no tomado, baja y reingreso) con el checklist
// de ingreso del proceso PRO-01, línea de tiempo de RRHH (unida con el
// historial de Correos, de sus equipos y sus tickets), pertenencia a
// oficinas, perfiles en sistemas (CRM, VOISO, CROCO, Telegram), correos,
// equipos y tickets.
//
// Permisos: admin todo; IT solo personas de su edificio (por su oficina, sus
// equipos o una pertenencia vigente); observador solo lectura, sin ver
// documentos y con el número de documento enmascarado.
const { nombrePropio, limpiarDocumento, correoValido } = require('./validar');
const express = require('express');
const personasReg = require('./personas');
const cat = require('./catalogosAgente');
const { emitir } = require('./eventos');
const { cifrarBuffer, descifrarBuffer } = require('./cifrado');
const catalogos = require('./catalogos');
const activos = require('./activos');
const seguimiento = require('./seguimiento');
const evidencias = require('./evidencias');

const CONTEXTO_DOC = 'agentes-documentos';
// Contraseñas de los perfiles en sistemas (CRM, CROCO, VOISO): llave propia
const CONTEXTO_CLAVE = 'perfil_clave';
const MAX_DOC = 5 * 1024 * 1024;
const JER_LIDER = ['Team Leader', 'Responsable de área', 'Head'];
// Estados en los que la persona no debe recibir correo, perfiles ni equipos
const SIN_RECURSOS = ['candidato', 'no_tomado'];
// Sistemas cuyas credenciales carga el encargado de credenciales
const SISTEMAS_CREDENCIALES = ['crm', 'croco', 'voiso'];
// Los que carga y revoca Credenciales: los 3 obligatorios + THEATLANT (opcional)
const SISTEMAS_TICKET = [...SISTEMAS_CREDENCIALES, 'theatlant'];
// Servicios que usa un agente: los pedidos en su alta o cargados después
// (perfiles no revocados). No todos usan todos; sin ninguno registrado
// (agentes viejos) se toman los habituales.
async function serviciosDe(db, personaId) {
  const { rows } = await db.query(
    `SELECT DISTINCT sistema FROM persona_perfiles WHERE persona_id = $1 AND sistema = ANY($2) AND estado <> 'revocado'`, [personaId, SISTEMAS_TICKET]);
  const ids = rows.map(r => r.sistema);
  return ids.length ? SISTEMAS_TICKET.filter(s => ids.includes(s)) : [...SISTEMAS_CREDENCIALES];
}

const quien = (req) => req.user.nombre || req.user.usuario;
const usuarioDe = (req) => ({ id: req.user.id, nombre: quien(req) });
// Documento: mayúsculas, sin espacios, puntos ni guiones
const normDoc = (n) => String(n || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const mascarar = (n) => (n ? `${'•'.repeat(Math.max(0, n.length - 3))}${n.slice(-3)}` : '');
const fechaValida = (f) => (/^\d{4}-\d{2}-\d{2}$/.test(String(f || '')) ? String(f) : null);
// Fecha local (YYYY-MM-DD) del servidor: con toISOString saldría la de UTC
const fechaLocal = (d) => { const f = new Date(d); return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`; };
const hoy = () => fechaLocal(new Date());
const txt = (v, max = 2000) => String(v ?? '').trim().slice(0, max);
const tituloNombre = (s) => nombrePropio(s); // validar.js: misma regla en alta, ficha y Excel

class ErrorFicha extends Error {
  constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; }
}

// ── Contraseñas de perfiles (cifradas) ───────────────────────────────────────
// Columnas nuevas de persona_perfiles (una sola vez, idempotente). Las usan
// la ficha y el ticket de credenciales (tickets.js).
let clavesListas = null;
function asegurarClaves(pool) {
  if (!clavesListas) {
    clavesListas = (async () => {
      await require('./database').initPromise;
      await pool.query('ALTER TABLE persona_perfiles ADD COLUMN IF NOT EXISTS clave_cifrada BYTEA');
      await pool.query('ALTER TABLE persona_perfiles ADD COLUMN IF NOT EXISTS clave_actualizada TIMESTAMPTZ');
    })();
    clavesListas.catch(() => { clavesListas = null; });
  }
  return clavesListas;
}
const cifrarClave = (texto) => cifrarBuffer(Buffer.from(String(texto), 'utf8'), CONTEXTO_CLAVE);
// Un perfil como sale hacia el navegador: nunca con la contraseña
const perfilPublico = ({ clave_cifrada, ...x }) => ({ ...x, tiene_clave: clave_cifrada != null });
// Devuelve la contraseña de un perfil y deja registrado quién la vio (sin el valor)
async function verClave(db, perfil, usuario) {
  if (!perfil?.clave_cifrada) return null;
  const clave = descifrarBuffer(perfil.clave_cifrada, CONTEXTO_CLAVE).toString('utf8');
  await registrarEvento(db, perfil.persona_id, { tipo: 'perfil', titulo: `Vio la contraseña de ${cat.nombreDe(cat.SISTEMAS, perfil.sistema)}`,
    nuevo: perfil.usuario || '' }, usuario);
  return clave;
}

// ── Línea de tiempo ──────────────────────────────────────────────────────────
async function registrarEvento(db, persona_id, { tipo, titulo = '', ant = '', nuevo = '', nota = '', fecha = null, manual = false }, usuario = {}) {
  await db.query(
    `INSERT INTO persona_eventos (persona_id, tipo, fecha, titulo, valor_ant, valor_nuevo, nota, manual, usuario_id, usuario_nombre)
     VALUES ($1,$2,COALESCE($3::date, CURRENT_DATE),$4,$5,$6,$7,$8,$9,$10)`,
    [persona_id, tipo, fecha, titulo, String(ant ?? ''), String(nuevo ?? ''), nota, manual, usuario.id ?? null, usuario.nombre || 'Sistema']);
}

async function registrarHistorial(db, p, campo, ant, nuevo, usuario) {
  await db.query(
    `INSERT INTO correo_historial (persona_id, persona_nombre, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [p.id, p.nombre, usuario.id ?? null, usuario.nombre || 'Sistema', campo, String(ant ?? ''), String(nuevo ?? '')]);
}

// La oficina (de Correos) de un edificio: la que se llama igual, si hay varias.
// ed = { id, nombre }. Devuelve { id } o undefined si el edificio no tiene.
async function oficinaDelEdificio(db, ed) {
  const { rows: [of] } = await db.query(
    `SELECT id FROM correo_oficinas WHERE edificio_id = $1 ORDER BY (UPPER(TRIM(nombre)) = UPPER(TRIM($2))) DESC, id LIMIT 1`, [ed.id, ed.nombre]);
  return of;
}

// Pertenencia: al cambiar de oficina se cierra la vigente y se abre la nueva.
// Si no había historial, se deja constancia de la oficina anterior.
async function moverPertenencia(db, persona, oficinaNueva, usuario, fecha = null) {
  const f = fecha || hoy();
  const { rows: abiertas } = await db.query('SELECT id, oficina_id FROM persona_pertenencias WHERE persona_id = $1 AND hasta IS NULL', [persona.id]);
  const { rows: [{ n }] } = await db.query('SELECT COUNT(*)::int AS n FROM persona_pertenencias WHERE persona_id = $1', [persona.id]);
  if (n === 0 && persona.oficina_id != null && persona.oficina_id !== oficinaNueva) {
    await db.query(
      `INSERT INTO persona_pertenencias (persona_id, oficina_id, desde, hasta, jerarquia, nota, usuario_nombre)
       VALUES ($1,$2,COALESCE($3::date, CURRENT_DATE),$4,$5,'Ubicación anterior (registrada al cambiar)',$6)`,
      [persona.id, persona.oficina_id, persona.created_at ? fechaLocal(persona.created_at) : null, f, persona.jerarquia || '', usuario.nombre || 'Sistema']);
  }
  for (const a of abiertas) {
    if (persona.oficina_id != null && a.oficina_id === persona.oficina_id && a.oficina_id !== oficinaNueva) {
      await db.query('UPDATE persona_pertenencias SET hasta = $1 WHERE id = $2', [f, a.id]);
    }
  }
  if (oficinaNueva != null && !abiertas.some(a => a.oficina_id === oficinaNueva)) {
    await db.query(
      `INSERT INTO persona_pertenencias (persona_id, oficina_id, desde, jerarquia, usuario_nombre) VALUES ($1,$2,$3,$4,$5)`,
      [persona.id, oficinaNueva, f, persona.jerarquia || '', usuario.nombre || 'Sistema']);
  }
}

// Al unir dos personas duplicadas (Correos → unir): lo de la ficha de `otra`
// pasa a `id` antes de borrarla.
async function unirFichas(db, id, otra) {
  for (const t of ['persona_eventos', 'persona_pertenencias', 'persona_perfiles', 'persona_documentos']) {
    await db.query(`UPDATE ${t} SET persona_id = $1 WHERE persona_id = $2`, [id, otra]);
  }
  await db.query('DELETE FROM persona_ingreso WHERE persona_id = $1', [otra]);
  await db.query('UPDATE correo_personas SET team_leader_id = $1 WHERE team_leader_id = $2 AND id <> $1', [id, otra]);
  const { rows } = await db.query('SELECT id, nombre_real, doc_tipo, doc_numero, team_leader_id FROM correo_personas WHERE id = ANY($1)', [[id, otra]]);
  const queda = rows.find(x => x.id === id), sale = rows.find(x => x.id === otra);
  if (!queda || !sale) return;
  if (!queda.doc_numero && sale.doc_numero) {
    await db.query(`UPDATE correo_personas SET doc_numero = '' WHERE id = $1`, [otra]);
    await db.query('UPDATE correo_personas SET doc_numero = $1, doc_tipo = $2 WHERE id = $3', [sale.doc_numero, sale.doc_tipo, id]);
  }
  if (!queda.nombre_real && sale.nombre_real) await db.query('UPDATE correo_personas SET nombre_real = $1 WHERE id = $2', [sale.nombre_real, id]);
  if (queda.team_leader_id == null && sale.team_leader_id != null && sale.team_leader_id !== id) {
    await db.query('UPDATE correo_personas SET team_leader_id = $1 WHERE id = $2', [sale.team_leader_id, id]);
  }
}

// ── Router ───────────────────────────────────────────────────────────────────
function fichaRouter({ pool, error500, esSuperAdmin, scopeEdificio }) {
  const r = express.Router();
  const puedeGestionar = (req) => req.user.rol === 'admin' || req.user.rol === 'it';
  asegurarClaves(pool).catch(err => console.error('[fichas] columnas de contraseñas:', err));
  r.use((req, res, next) => asegurarClaves(pool).then(() => next(), err => error500(res, err)));

  // Edificios a los que pertenece la persona: su oficina, sus equipos y sus
  // pertenencias vigentes.
  async function edificiosDe(db, id) {
    const { rows } = await db.query(
      `SELECT o.edificio_id FROM correo_personas p JOIN correo_oficinas o ON o.id = p.oficina_id WHERE p.id = $1 AND o.edificio_id IS NOT NULL
       UNION SELECT edificio_id FROM equipos WHERE persona_id = $1 AND eliminado_en IS NULL AND edificio_id IS NOT NULL
       UNION SELECT o.edificio_id FROM persona_pertenencias pp JOIN correo_oficinas o ON o.id = pp.oficina_id
              WHERE pp.persona_id = $1 AND pp.hasta IS NULL AND o.edificio_id IS NOT NULL`, [id]);
    return new Set(rows.map(x => x.edificio_id));
  }
  // Mismo criterio en SQL, para listas (p = alias de correo_personas)
  const condAlcance = (ref) => `(
    EXISTS (SELECT 1 FROM correo_oficinas o1 WHERE o1.id = p.oficina_id AND o1.edificio_id = ${ref})
    OR EXISTS (SELECT 1 FROM equipos q1 WHERE q1.persona_id = p.id AND q1.eliminado_en IS NULL AND q1.edificio_id = ${ref})
    OR EXISTS (SELECT 1 FROM persona_pertenencias pp1 JOIN correo_oficinas o2 ON o2.id = pp1.oficina_id
               WHERE pp1.persona_id = p.id AND pp1.hasta IS NULL AND o2.edificio_id = ${ref}))`;

  // Qué puede hacer el usuario con esta persona
  async function acceso(req, id, db = pool) {
    const { rows: [p] } = await db.query('SELECT * FROM correo_personas WHERE id = $1', [id]);
    if (!p) throw new ErrorFicha(404, 'La persona no existe');
    const fijo = req.user.edificio_id;
    const rol = req.user.rol;
    let ver = false, editar = false, documento = false;
    if (rol === 'admin') { ver = editar = documento = true; }
    else {
      const dentro = fijo == null || (await edificiosDe(db, id)).has(fijo);
      ver = dentro;
      if (rol === 'it') editar = documento = dentro;
    }
    if (!ver) throw new ErrorFicha(403, 'Esta persona no es de tu edificio');
    return { p, editar, documento, superAdmin: esSuperAdmin(req.user.usuario, rol) };
  }
  async function paraEditar(req, id, db = pool) {
    const a = await acceso(req, id, db);
    if (!a.editar) throw new ErrorFicha(403, 'No tienes permisos para modificar esta ficha');
    return a;
  }

  const idDe = (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new ErrorFicha(404, 'La persona no existe');
    return id;
  };
  const manejar = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (err) {
      if (err instanceof ErrorFicha) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
      if (err.code === '23505' && /doc/.test(err.constraint || '')) return res.status(409).json({ error: 'Ese número de documento ya está registrado en otra persona' });
      error500(res, err);
    }
  };
  // Transacción con un cliente; los eventos para Telegram salen al confirmar
  async function enTransaccion(fn) {
    const client = await pool.connect();
    const avisos = [];
    try {
      await client.query('BEGIN');
      const out = await fn(client, (tipo, payload) => avisos.push([tipo, payload]));
      await client.query('COMMIT');
      for (const [t, pl] of avisos) emitir(t, pl);
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { client.release(); }
  }

  // Edificio principal de la persona: el de su oficina, o el de sus equipos
  async function ubicacion(db, p) {
    const { rows: [u] } = await db.query(
      `SELECT o.nombre AS oficina, o.edificio_id, e.nombre AS edificio FROM correo_oficinas o
         LEFT JOIN edificios e ON e.id = o.edificio_id WHERE o.id = $1`, [p.oficina_id]);
    if (u?.edificio_id) return { oficina: u.oficina, edificio_id: u.edificio_id, edificio: u.edificio, piso: p.piso || '' };
    const { rows: [q] } = await db.query(
      `SELECT q.edificio_id, e.nombre AS edificio, MODE() WITHIN GROUP (ORDER BY q.piso) AS piso
         FROM equipos q JOIN edificios e ON e.id = q.edificio_id
        WHERE q.persona_id = $1 AND q.eliminado_en IS NULL GROUP BY 1, 2 ORDER BY COUNT(*) DESC LIMIT 1`, [p.id]);
    return { oficina: u?.oficina || '', edificio_id: q?.edificio_id ?? null, edificio: q?.edificio || '', piso: p.piso || q?.piso || '' };
  }
  async function payloadBase(db, p, req) {
    const u = await ubicacion(db, p);
    return { persona_id: p.id, nombre: p.nombre, codigo: personasReg.codigoAgente(p.id), edificio_id: u.edificio_id, edificio: u.edificio, piso: u.piso, usuario: quien(req) };
  }

  // ── Checklist de ingreso ─────────────────────────────────────────────────
  // Crea los pasos que falten, marca solos los que se detectan y, si todo
  // está hecho, pasa la persona a activo. `avisar(tipo, payload)` junta los
  // eventos para emitirlos al final.
  async function sincronizarIngreso(db, id, req, avisar) {
    const { rows: [p] } = await db.query('SELECT * FROM correo_personas WHERE id = $1', [id]);
    if (!p || p.estado !== 'tomado') return;
    for (const paso of cat.PASOS_INGRESO) {
      await db.query('INSERT INTO persona_ingreso (persona_id, paso) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, paso.id]);
    }
    const { rows: [d] } = await db.query(
      `SELECT EXISTS (SELECT 1 FROM correo_cuentas WHERE persona_id = $1 AND estado IN ('Creado','Activo')) AS correo,
              EXISTS (SELECT 1 FROM equipos WHERE persona_id = $1 AND eliminado_en IS NULL) AS equipos,
              ARRAY(SELECT DISTINCT sistema FROM persona_perfiles WHERE persona_id = $1 AND estado = 'activo') AS sistemas`, [id]);
    const listos = [];
    if (personasReg.internos(p.nombre_interno).length) listos.push('nombre_interno');
    if (p.team_leader_id != null) listos.push('team_leader');
    if (d.correo) listos.push('correo');
    if (d.equipos) listos.push('equipos');
    for (const s of ['crm', 'croco', 'voiso']) if (d.sistemas.includes(s)) listos.push(s);
    if (listos.length) {
      const { rows: marcados } = await db.query(
        `UPDATE persona_ingreso SET estado = 'hecho', automatico = TRUE, usuario_nombre = 'Automático', hecho_en = NOW()
          WHERE persona_id = $1 AND paso = ANY($2) AND estado = 'pendiente' RETURNING paso`, [id, listos]);
      if (marcados.length) {
        const base = await payloadBase(db, p, req);
        for (const m of marcados) {
          const nombre = cat.nombreDe(cat.PASOS_INGRESO, m.paso);
          await registrarEvento(db, id, { tipo: 'paso_ingreso', titulo: `${nombre} (detectado solo)`, nuevo: 'Hecho' }, { nombre: 'Automático' });
          avisar('agente_paso_completado', { ...base, paso: nombre, usuario: 'Automático' });
        }
      }
    }
    await quizasActivar(db, p, req, avisar);
  }
  async function quizasActivar(db, p, req, avisar) {
    const { rows: [{ faltan }] } = await db.query(
      `SELECT COUNT(*)::int AS faltan FROM persona_ingreso WHERE persona_id = $1 AND estado = 'pendiente'`, [p.id]);
    if (faltan > 0) return;
    const { rowCount } = await db.query(
      `UPDATE correo_personas SET estado = 'activo', estado_fecha = CURRENT_DATE, estado_usuario = $2, updated_at = NOW()
        WHERE id = $1 AND estado = 'tomado'`, [p.id, quien(req)]);
    if (!rowCount) return;
    await registrarEvento(db, p.id, { tipo: 'ingreso', titulo: 'Ingreso completo: agente activo', ant: 'Tomado', nuevo: 'Activo' }, usuarioDe(req));
    const base = await payloadBase(db, p, req);
    avisar('agente_listo', { persona_id: base.persona_id, nombre: base.nombre, codigo: base.codigo, edificio_id: base.edificio_id, usuario: base.usuario });
  }

  // ── Catálogos ────────────────────────────────────────────────────────────
  r.get('/catalogos', manejar(async (req, res) => {
    const fijo = req.user.edificio_id;
    const [{ rows: areas }, { rows: mesas }, { rows: oficinas }, { rows: proyectos }, { rows: pisos }, { rows: lideres }] = await Promise.all([
      pool.query(`SELECT DISTINCT area FROM correo_personas WHERE TRIM(area) <> '' UNION SELECT DISTINCT area FROM correo_equipos WHERE TRIM(area) <> ''`),
      pool.query(`SELECT DISTINCT equipo FROM correo_personas WHERE TRIM(equipo) <> ''`),
      pool.query(`SELECT o.id, o.nombre, o.edificio_id, e.nombre AS edificio FROM correo_oficinas o LEFT JOIN edificios e ON e.id = o.edificio_id ORDER BY o.nombre`),
      pool.query(`SELECT DISTINCT proyecto FROM correo_equipos WHERE TRIM(proyecto) <> ''`),
      pool.query(`SELECT DISTINCT edificio_id, piso FROM equipos WHERE eliminado_en IS NULL AND piso IS NOT NULL AND piso NOT IN ('', 'BODEGA') AND edificio_id IS NOT NULL
                  UNION SELECT DISTINCT o.edificio_id, p.piso FROM correo_personas p JOIN correo_oficinas o ON o.id = p.oficina_id WHERE p.piso <> '' AND o.edificio_id IS NOT NULL`),
      pool.query(`SELECT p.id, p.nombre, p.jerarquia, p.oficina_id FROM correo_personas p
                   WHERE p.jerarquia = ANY($1) AND p.estado IN ('activo','tomado')
                   ${fijo != null ? `AND ${condAlcance('$2')}` : ''} ORDER BY p.nombre`, fijo != null ? [JER_LIDER, fijo] : [JER_LIDER]),
    ]);
    const unir = (base, extra) => {
      const vistos = new Set(base.map(x => x.id));
      return [...base, ...extra.filter(v => !vistos.has(v)).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).map(v => ({ id: v, nombre: v }))];
    };
    const porEdificio = {};
    for (const x of pisos) (porEdificio[x.edificio_id] ||= new Set()).add(x.piso);
    res.json({
      tiposDocumento: cat.TIPOS_DOCUMENTO, ladosDocumento: cat.LADOS_DOCUMENTO, estados: cat.ESTADOS_AGENTE,
      motivosNoTomado: cat.MOTIVOS_NO_TOMADO, motivosBaja: cat.MOTIVOS_BAJA, pasosIngreso: cat.PASOS_INGRESO,
      estadosPaso: cat.ESTADOS_PASO, sistemas: cat.SISTEMAS, camposPerfil: cat.CAMPOS_PERFIL, estadosPerfil: cat.ESTADOS_PERFIL, rolesCrm: cat.ROLES_CRM,
      marcasCrm: unir(cat.MARCAS_CRM, proyectos.map(x => x.proyecto)), jerarquias: cat.JERARQUIAS,
      areas: unir(cat.AREAS, areas.map(x => x.area)), mesas: unir([], mesas.map(x => x.equipo)),
      tiposEvento: cat.TIPOS_EVENTO, fuentesLinea: cat.FUENTES_LINEA,
      // Oficinas: `propia` = donde este usuario puede ubicar a alguien
      oficinas: oficinas.map(o => ({ ...o, propia: o.edificio_id != null && (fijo == null || o.edificio_id === fijo) })),
      pisos: Object.fromEntries(Object.entries(porEdificio).map(([k, v]) => [k, [...v].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))])),
      lideres: lideres.map(l => ({ ...l, codigo: personasReg.codigoAgente(l.id) })),
    });
  }));

  // ── Antecedente por documento ────────────────────────────────────────────
  // ¿Ya hay alguien con ese número? Avisa aunque sea de otro edificio
  // (solo lo necesario para no volver a tomar a quien ya pasó por acá).
  async function antecedente(db, numero, excluirId = null) {
    const n = normDoc(numero);
    if (!n) return null;
    const { rows: [p] } = await db.query(
      `SELECT p.id, p.nombre, p.nombre_real, p.estado, p.estado_fecha, p.estado_motivo, p.estado_nota, p.estado_usuario, e.nombre AS edificio
         FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
        WHERE p.doc_numero = $1 AND ($2::int IS NULL OR p.id <> $2)`, [n, excluirId]);
    if (!p) return null;
    const motivos = p.estado === 'baja' ? cat.MOTIVOS_BAJA : cat.MOTIVOS_NO_TOMADO;
    return { ...p, codigo: personasReg.codigoAgente(p.id), estado_nombre: cat.nombreDe(cat.ESTADOS_AGENTE, p.estado),
      motivo_nombre: p.estado_motivo ? cat.nombreDe(motivos, p.estado_motivo) : '' };
  }
  r.get('/antecedente', manejar(async (req, res) => {
    if (!puedeGestionar(req)) throw new ErrorFicha(403, 'No tienes permisos para esta acción');
    res.json({ antecedente: await antecedente(pool, req.query.numero, req.query.excluir ? Number(req.query.excluir) : null) });
  }));

  // Nombre del inventario (tablero de Agentes) → id de persona
  r.get('/resolver', manejar(async (req, res) => {
    const nombre = txt(req.query.nombre, 200);
    if (!nombre) return res.json({ id: null });
    const { rows: [q] } = await pool.query(
      `SELECT persona_id FROM equipos WHERE persona_id IS NOT NULL AND eliminado_en IS NULL AND UPPER(TRIM(responsable)) = UPPER($1)
       GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`, [nombre]);
    res.json({ id: q?.persona_id ?? (await personasReg.personaDeResponsable(pool, nombre)) });
  }));

  // ── Lista (ciclo de vida) ────────────────────────────────────────────────
  // GET /api/fichas?estado=candidato,tomado&q=texto
  r.get('/', manejar(async (req, res) => {
    const scope = scopeEdificio(req);
    const estados = String(req.query.estado || '').split(',').filter(e => cat.ids(cat.ESTADOS_AGENTE).includes(e));
    const q = txt(req.query.q, 100);
    const params = [];
    const add = (v) => { params.push(v); return `$${params.length}`; };
    const conds = [];
    if (scope != null) conds.push(condAlcance(add(scope)));
    const condsSinEstado = [...conds];
    if (estados.length) conds.push(`p.estado = ANY(${add(estados)})`);
    if (q) {
      const s = add(`%${q}%`);
      const doc = req.user.rol !== 'observador' && normDoc(q).length >= 4 ? ` OR p.doc_numero LIKE ${add(`%${normDoc(q)}%`)}` : '';
      const cod = /^ag[-\s]?(\d+)$/i.exec(q);
      conds.push(`(p.nombre ILIKE ${s} OR p.nombre_real ILIKE ${s} OR p.nombre_interno ILIKE ${s}${doc}${cod ? ` OR p.id = ${add(Number(cod[1]))}` : ''})`);
    }
    const where = (c) => (c.length ? `WHERE ${c.join(' AND ')}` : '');
    const { rows } = await pool.query(
      `SELECT p.id, p.nombre, p.nombre_real, p.estado, p.estado_fecha, p.estado_motivo, p.jerarquia, p.area, p.equipo, p.piso, p.doc_tipo, p.doc_numero,
              p.nombre_interno, p.created_at, o.nombre AS oficina, e.id AS edificio_id, e.nombre AS edificio, tl.nombre AS team_leader,
              (SELECT COUNT(*)::int FROM persona_ingreso i WHERE i.persona_id = p.id) AS pasos,
              (SELECT COUNT(*)::int FROM persona_ingreso i WHERE i.persona_id = p.id AND i.estado <> 'pendiente') AS pasos_listos
         FROM correo_personas p
         LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
         LEFT JOIN correo_personas tl ON tl.id = p.team_leader_id
         ${where(conds)} ORDER BY COALESCE(p.estado_fecha, p.created_at::date) DESC, p.nombre LIMIT 300`, params);
    const paramsConteo = params.slice(0, scope != null ? 1 : 0);
    const { rows: conteo } = await pool.query(
      `SELECT p.estado, COUNT(*)::int AS n FROM correo_personas p ${where(condsSinEstado)} GROUP BY 1`, paramsConteo);
    const obs = req.user.rol === 'observador';
    res.json({
      personas: rows.map(x => ({ ...x, codigo: personasReg.codigoAgente(x.id), doc_numero: obs ? mascarar(x.doc_numero) : x.doc_numero })),
      conteo: Object.fromEntries(conteo.map(c => [c.estado, c.n])),
    });
  }));

  // ── Nuevo candidato ──────────────────────────────────────────────────────
  r.post('/', manejar(async (req, res) => {
    if (!puedeGestionar(req)) throw new ErrorFicha(403, 'No tienes permisos para esta acción');
    const b = req.body || {};
    const nombreReal = tituloNombre(txt(b.nombre_real, 200));
    const nombre = tituloNombre(txt(b.nombre, 200)) || nombreReal;
    const docTipo = txt(b.doc_tipo, 40);
    const docLimpio = limpiarDocumento(docTipo, b.doc_numero);
    if (docLimpio.error) throw new ErrorFicha(400, docLimpio.error.charAt(0).toUpperCase() + docLimpio.error.slice(1));
    const docNumero = normDoc(docLimpio.valor);
    const oficina = b.oficina_id ? Number(b.oficina_id) : null;
    const jerarquia = b.jerarquia || 'Agente';
    if (!nombreReal) throw new ErrorFicha(400, 'Falta el nombre real (como figura en el documento)');
    if (/\d/.test(nombreReal) || /\d/.test(txt(b.nombre, 200))) throw new ErrorFicha(400, 'El nombre no lleva números');
    if (!cat.ids(cat.TIPOS_DOCUMENTO).includes(docTipo)) throw new ErrorFicha(400, 'Elige el tipo de documento');
    if (docNumero.length < 4) throw new ErrorFicha(400, 'Falta el número de documento');
    if (!cat.ids(cat.JERARQUIAS).includes(jerarquia)) throw new ErrorFicha(400, 'Jerarquía inválida');
    if (!oficina) throw new ErrorFicha(400, 'Elige el edificio');
    const { rows: [of] } = await pool.query('SELECT id, edificio_id FROM correo_oficinas WHERE id = $1 AND edificio_id IS NOT NULL', [oficina]);
    if (!of) throw new ErrorFicha(400, 'Elige un edificio del sistema');
    if (req.user.edificio_id != null && of.edificio_id !== req.user.edificio_id) throw new ErrorFicha(403, 'Solo puedes registrar candidatos en tu edificio');
    const previo = await antecedente(pool, docNumero);
    if (previo) {
      const msg = ['no_tomado', 'baja'].includes(previo.estado)
        ? `Esta persona ya pasó por la empresa: ${previo.estado_nombre.toLowerCase()}${previo.motivo_nombre ? ` (${previo.motivo_nombre})` : ''}. Abre su ficha para volver a postularla.`
        : `Ese documento ya está registrado (${previo.codigo} ${previo.nombre}, ${previo.estado_nombre.toLowerCase()}).`;
      throw new ErrorFicha(409, msg, { antecedente: previo });
    }
    const fecha = fechaValida(b.fecha) || hoy();
    const p = await enTransaccion(async (db) => {
      const { rows: [p] } = await db.query(
        `INSERT INTO correo_personas (orden, nombre, nombre_real, doc_tipo, doc_numero, area, equipo, jerarquia, nota, oficina_id, piso, estado, estado_fecha, estado_usuario)
         VALUES ((SELECT COALESCE(MAX(orden),0)+1 FROM correo_personas),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'candidato',$11,$12) RETURNING *`,
        [nombre, nombreReal, docTipo, docNumero, txt(b.area, 100), txt(b.equipo, 100), jerarquia, txt(b.nota), oficina,
         txt(b.piso, 40).toUpperCase(), fecha, quien(req)]);
      await registrarHistorial(db, p, 'creacion', '', `Candidato ${personasReg.codigoAgente(p.id)} registrado desde la ficha`, usuarioDe(req));
      await registrarEvento(db, p.id, { tipo: 'postulacion', titulo: 'Postulación registrada', nuevo: 'Candidato', nota: txt(b.nota), fecha }, usuarioDe(req));
      await moverPertenencia(db, { ...p, oficina_id: null }, oficina, usuarioDe(req), fecha);
      return p;
    });
    res.status(201).json({ id: p.id, codigo: personasReg.codigoAgente(p.id) });
  }));

  // ── Alta de agente (IT, desde su piso) ───────────────────────────────────
  // El IT crea al agente ya activo, ubicado en edificio › piso › mesa, y le
  // asigna su equipo (uno disponible del edificio o uno nuevo que se registra
  // acá). Quedan pedidos sus perfiles de CRM, CROCO y VOISO, se abre el ticket
  // de credenciales y se avisa por Telegram. Las credenciales las carga otra
  // persona (rol "credenciales") desde ese ticket: ver tickets.js.
  // body: { edificio_id, piso, mesa, nombre_real, nombre, doc_tipo, doc_numero,
  //   jerarquia, area, team_leader_id, nota,
  //   equipo: null | { id } | { nuevo: { tipo, marca_modelo, numero_serie, procesador, ram, disco_duro, so } },
  //   accesorios: { cargador, mouse, audifonos } }
  r.post('/alta', manejar(async (req, res) => {
    if (!puedeGestionar(req)) throw new ErrorFicha(403, 'No tienes permisos para esta acción');
    const b = req.body || {};
    const fijo = req.user.edificio_id;
    const pedido = Number(b.edificio_id);
    if (fijo != null && Number.isInteger(pedido) && pedido !== fijo) throw new ErrorFicha(403, 'Solo puedes crear agentes en tu edificio');
    const edificioId = fijo ?? pedido;
    if (!Number.isInteger(edificioId)) throw new ErrorFicha(400, 'Elige el edificio');
    const nombreReal = tituloNombre(txt(b.nombre_real, 200));
    const nombre = tituloNombre(txt(b.nombre, 200)) || nombreReal;
    const docTipo = txt(b.doc_tipo, 40);
    const docLimpio = limpiarDocumento(docTipo, b.doc_numero);
    if (docLimpio.error) throw new ErrorFicha(400, docLimpio.error.charAt(0).toUpperCase() + docLimpio.error.slice(1));
    const docNumero = normDoc(docLimpio.valor);
    const jerarquia = b.jerarquia || 'Agente';
    const piso = txt(b.piso, 40).toUpperCase();
    const mesa = txt(b.mesa, 100);
    const nota = txt(b.nota);
    // Servicios que va a usar (CRM, CROCO, VOISO, THEATLANT): no todos usan todos
    const pedidos = Array.isArray(b.sistemas) ? SISTEMAS_TICKET.filter(s => b.sistemas.includes(s)) : [...SISTEMAS_CREDENCIALES];
    const nombresPedidos = pedidos.map(s => cat.nombreDe(cat.SISTEMAS, s));
    if (!nombreReal) throw new ErrorFicha(400, 'Falta el nombre real (como figura en el documento)');
    if (/\d/.test(nombreReal) || /\d/.test(txt(b.nombre, 200))) throw new ErrorFicha(400, 'El nombre no lleva números');
    if (!cat.ids(cat.TIPOS_DOCUMENTO).includes(docTipo)) throw new ErrorFicha(400, 'Elige el tipo de documento');
    if (docNumero.length < 4) throw new ErrorFicha(400, 'Falta el número de documento');
    if (!cat.ids(cat.JERARQUIAS).includes(jerarquia)) throw new ErrorFicha(400, 'Jerarquía inválida');
    if (!piso) throw new ErrorFicha(400, 'Elige el piso');

    const { rows: [ed] } = await pool.query('SELECT id, nombre FROM edificios WHERE id = $1', [edificioId]);
    if (!ed) throw new ErrorFicha(400, 'Ese edificio no existe');
    const of = await oficinaDelEdificio(pool, ed);
    if (!of) throw new ErrorFicha(400, `${ed.nombre} todavía no tiene oficina en Correos: pide a un administrador que la cree`);
    let lider = null;
    if (b.team_leader_id) {
      ({ rows: [lider] } = await pool.query('SELECT id, nombre FROM correo_personas WHERE id = $1 AND jerarquia = ANY($2)', [Number(b.team_leader_id), JER_LIDER]));
      if (!lider) throw new ErrorFicha(400, 'Ese Team Leader no existe');
    }
    const previo = await antecedente(pool, docNumero);
    if (previo) {
      const msg = ['no_tomado', 'baja'].includes(previo.estado)
        ? `Esta persona ya pasó por la empresa: ${previo.estado_nombre.toLowerCase()}${previo.motivo_nombre ? ` (${previo.motivo_nombre})` : ''}. Abre su ficha para ver su historia.`
        : `Ese documento ya está registrado (${previo.codigo} ${previo.nombre}, ${previo.estado_nombre.toLowerCase()}).`;
      throw new ErrorFicha(409, msg, { antecedente: previo });
    }

    // Equipo: uno existente del edificio o uno nuevo (validado contra los catálogos)
    const eqPedido = b.equipo || null;
    let nuevo = null;
    if (eqPedido?.nuevo) {
      const n = eqPedido.nuevo;
      nuevo = {
        marca_modelo: txt(n.marca_modelo, 200), numero_serie: txt(n.numero_serie, 120) || null,
        procesador: txt(n.procesador, 120), ram: txt(n.ram, 60), disco_duro: txt(n.disco_duro, 60), so: txt(n.so, 80),
      };
      if (!nuevo.marca_modelo && !nuevo.numero_serie) throw new ErrorFicha(400, 'Escribe al menos la marca y modelo o el número de serie del equipo');
      try {
        await catalogos.validarCampos(pool, nuevo, catalogos.camposEquipo(edificioId).filter(([c]) => c !== 'piso' && c !== 'team'));
      } catch (err) {
        if (err.status === 400) throw new ErrorFicha(400, err.message);
        throw err;
      }
      nuevo.tipo = activos.TIPOS_EQUIPO[n.tipo] ? n.tipo : activos.inferirTipo(nuevo.marca_modelo);
    } else if (eqPedido && !Number.isInteger(Number(eqPedido.id))) {
      throw new ErrorFicha(400, 'Elige el equipo');
    }
    const accesorios = ['cargador', 'mouse', 'audifonos'].filter(k => b.accesorios?.[k]);
    const usuario = usuarioDe(req);

    // Correo corporativo: ya lo tiene (se escribe ahora) o queda pendiente en
    // Correos. Sin correo, el ticket de credenciales espera (no avisa todavía).
    const co = b.correo || {};
    const modoCorreo = ['ahora', 'pendiente'].includes(co.modo) ? co.modo : null;
    if (!modoCorreo) throw new ErrorFicha(400, 'Elige qué pasa con su correo corporativo');
    const direccion = modoCorreo === 'ahora' ? txt(co.direccion, 200).toLowerCase() : null;
    if (modoCorreo === 'ahora' && !correoValido(direccion)) throw new ErrorFicha(400, 'Escribe el correo completo (nombre@dominio.com), sin espacios');
    let servicioId = Number.isInteger(Number(co.servicio_id)) && co.servicio_id !== '' && co.servicio_id != null ? Number(co.servicio_id) : null;
    if (direccion) {
      servicioId = (await pool.query('SELECT id FROM correo_servicios WHERE LOWER(dominio) = $1', [direccion.split('@')[1]])).rows[0]?.id ?? servicioId;
      const { rows: [ya] } = await pool.query(
        `SELECT c.persona_id, p.nombre FROM correo_cuentas c LEFT JOIN correo_personas p ON p.id = c.persona_id WHERE LOWER(c.direccion) = $1`, [direccion]);
      if (ya?.persona_id) throw new ErrorFicha(409, `Ese correo ya es de ${ya.nombre}: revisa en Correos`);
    } else if (servicioId != null && !(await pool.query('SELECT 1 FROM correo_servicios WHERE id = $1', [servicioId])).rowCount) {
      throw new ErrorFicha(400, 'Ese dominio no existe en Correos');
    }

    let out;
    try {
      out = await enTransaccion(async (db, avisar) => {
        const { rows: [p] } = await db.query(
          `INSERT INTO correo_personas (orden, nombre, nombre_real, doc_tipo, doc_numero, area, equipo, jerarquia, nota, oficina_id, piso,
                                        team_leader_id, estado, estado_fecha, estado_usuario)
           VALUES ((SELECT COALESCE(MAX(orden),0)+1 FROM correo_personas),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'activo',CURRENT_DATE,$12) RETURNING *`,
          [nombre, nombreReal, docTipo, docNumero, txt(b.area, 100), mesa, jerarquia, nota, of.id, piso, lider?.id ?? null, usuario.nombre]);
        const codigo = personasReg.codigoAgente(p.id);
        const lugar = [ed.nombre, piso, mesa].filter(Boolean).join(' · ');
        await registrarHistorial(db, p, 'creacion', '', `Agente ${codigo} creado en ${lugar}`, usuario);
        await registrarEvento(db, p.id, { tipo: 'ingreso', titulo: 'Alta del agente', nuevo: `Activo en ${lugar}`, nota }, usuario);
        await moverPertenencia(db, { ...p, oficina_id: null }, of.id, usuario);
        const responsable = personasReg.etiquetaInventario(p);

        // Piso del equipo: el del catálogo del edificio si existe con esa escritura
        const { rows: [pc] } = await db.query(
          `SELECT valor FROM catalogos WHERE tipo = 'piso' AND padre = $1 AND UPPER(TRIM(valor)) = $2 LIMIT 1`, [String(edificioId), piso]);
        const pisoEq = pc?.valor || piso;
        const hist = (eq, campo, ant, nue) => db.query(
          `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, nota, edificio_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [eq.id, eq.id_activo || eq.numero_serie || `Equipo #${eq.id}`, req.user.id, usuario.nombre, campo, String(ant ?? ''), String(nue ?? ''), `Alta del agente ${codigo}`, edificioId]);

        let eq = null;
        if (nuevo) {
          const { rows: [x] } = await db.query(
            `INSERT INTO equipos (marca_modelo, numero_serie, procesador, ram, disco_duro, so, tipo, estado, piso, responsable, persona_id, edificio_id,
                                  cargador, mouse, audifonos)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'En uso',$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
            [nuevo.marca_modelo, nuevo.numero_serie, nuevo.procesador, nuevo.ram, nuevo.disco_duro, nuevo.so, nuevo.tipo, pisoEq, responsable, p.id, edificioId,
             accesorios.includes('cargador') ? 'Si' : '', accesorios.includes('mouse') ? 'Si' : '', accesorios.includes('audifonos') ? 'Si' : '']);
          await activos.asignarIdActivo(db, x.id, req.user, 'ID asignado al registrar el equipo en el alta del agente');
          ({ rows: [eq] } = await db.query('SELECT * FROM equipos WHERE id = $1', [x.id]));
          await hist(eq, 'creacion', '', `Equipo registrado y asignado a ${p.nombre}`);
        } else if (eqPedido) {
          ({ rows: [eq] } = await db.query('SELECT * FROM equipos WHERE id = $1 AND eliminado_en IS NULL FOR UPDATE', [Number(eqPedido.id)]));
          if (!eq || eq.edificio_id !== edificioId) throw new ErrorFicha(400, 'Ese equipo no está en este edificio');
          if (eq.persona_id) throw new ErrorFicha(400, 'Ese equipo ya tiene agente: elige otro o registra uno nuevo');
          if (eq.estado === 'En revisión') throw new ErrorFicha(400, 'Ese equipo está en reparación: elige otro');
          const cambios = { persona_id: p.id, responsable, estado: 'En uso', piso: pisoEq };
          for (const k of accesorios) cambios[k] = 'Si';
          const claves = Object.keys(cambios).filter(k => String(eq[k] ?? '') !== String(cambios[k] ?? ''));
          await db.query(`UPDATE equipos SET ${claves.map((k, i) => `${k} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${claves.length + 1}`,
            [...claves.map(k => cambios[k]), eq.id]);
          for (const k of claves) if (k !== 'persona_id') await hist(eq, k, eq[k], cambios[k]);
        }
        const etiquetaEq = eq ? (eq.id_activo || eq.numero_serie || `Equipo #${eq.id}`) : null;
        if (eq) {
          await registrarEvento(db, p.id, { tipo: 'nota', titulo: `Se le asignó el equipo ${etiquetaEq}`,
            nuevo: [eq.marca_modelo, accesorios.length ? `con ${accesorios.join(', ')}` : ''].filter(Boolean).join(' · ') }, usuario);
        }

        // Perfiles pedidos solo en los sistemas que va a usar
        for (const s of pedidos) {
          await db.query(`INSERT INTO persona_perfiles (persona_id, sistema, estado, pedido_en) VALUES ($1,$2,'pedido',CURRENT_DATE)`, [p.id, s]);
        }

        // Correo: se guarda en Correos (nuevo, o el buzón libre con esa dirección)
        const histCorreo = (cuentaId, campo, nue) => db.query(
          `INSERT INTO correo_historial (persona_id, cuenta_id, persona_nombre, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo)
           VALUES ($1,$2,$3,$4,$5,$6,'',$7)`, [p.id, cuentaId, p.nombre, req.user.id, usuario.nombre, campo, nue]);
        if (direccion) {
          const { rows: [libre] } = await db.query('SELECT id, estado FROM correo_cuentas WHERE LOWER(direccion) = $1 AND persona_id IS NULL FOR UPDATE', [direccion]);
          if (libre) {
            await db.query(`UPDATE correo_cuentas SET persona_id = $1, estado = CASE WHEN estado IN ('Creado','Activo') THEN estado ELSE 'Creado' END, updated_at = NOW() WHERE id = $2`, [p.id, libre.id]);
            await histCorreo(libre.id, 'asignacion', `${direccion} → ${p.nombre} (alta del agente)`);
          } else {
            const { rows: [c] } = await db.query(
              `INSERT INTO correo_cuentas (persona_id, servicio_id, direccion, estado, notas) VALUES ($1,$2,$3,'Creado','Cargado en el alta del agente') RETURNING id`,
              [p.id, servicioId, direccion]);
            await histCorreo(c.id, 'cuenta_creada', direccion);
          }
          await registrarEvento(db, p.id, { tipo: 'nota', titulo: 'Correo corporativo', nuevo: direccion }, usuario);
        } else {
          const { rows: [c] } = await db.query(
            `INSERT INTO correo_cuentas (persona_id, servicio_id, direccion, estado, notas) VALUES ($1,$2,NULL,'Pendiente','Pedido en el alta del agente') RETURNING id`,
            [p.id, servicioId]);
          await histCorreo(c.id, 'cuenta_creada', 'Correo pendiente (pedido en el alta)');
          await registrarEvento(db, p.id, { tipo: 'nota', titulo: 'Correo corporativo pendiente', nuevo: 'Se pidió en Correos' }, usuario);
          avisar('correo_pedido', { cuenta_id: c.id, persona_id: p.id, nombre: p.nombre, direccion: null, edificio_id: edificioId, usuario: usuario.nombre });
        }

        // Ticket de credenciales: si hay un solo encargado posible, queda asignado a él.
        // Sin correo nace "esperando_correo": lo libera Correos (ver seguimiento.js)
        // Sin ningún sistema que pedir, no hay ticket de credenciales
        if (!pedidos.length) return { id: p.id, codigo, ticket_id: null, equipo_id: eq?.id ?? null, correo: direccion, esperando_correo: false, sin_sistemas: true };
        const { rows: [tipo] } = await db.query(`SELECT id, nombre FROM ticket_tipos WHERE accion = 'credenciales' ORDER BY id LIMIT 1`);
        const { rows: encargados } = await db.query(
          `SELECT id, nombre FROM usuarios WHERE activo AND rol = 'credenciales' AND (edificio_id IS NULL OR edificio_id = $1)`, [edificioId]);
        const asignado = encargados.length === 1 ? encargados[0] : null;
        const descripcion = [`Asignar credenciales ${nombresPedidos.join(', ')}`, `${codigo} ${p.nombre}`, lugar].join(' · ');
        const { rows: [t] } = await db.query(
          `INSERT INTO tickets (categoria, descripcion, usuario_id, usuario_nombre, edificio_id, tipo_id, persona_id, equipo_id,
                                resultado, pasos, nota, estado, prioridad, asignado_id, origen, estado_desde, actualizado_en, activado_en)
           VALUES ('credenciales',$1,$2,$3,$4,$5,$6,$7,'seguimiento','[]','',$9,'alta',$8,'alta',NOW(),NOW(),$10) RETURNING id`,
          [descripcion, req.user.id, usuario.nombre, edificioId, tipo?.id ?? null, p.id, eq?.id ?? null, asignado?.id ?? null,
           direccion ? 'abierto' : 'esperando_correo', direccion ? new Date() : null]);
        await db.query(
          `INSERT INTO ticket_eventos (ticket_id, tipo, valor_nuevo, texto, usuario_id, usuario_nombre) VALUES ($1,'creado',$2,$3,$4,$5)`,
          [t.id, direccion ? 'abierto' : 'esperando_correo',
           direccion ? `Se abrió solo al crear el agente (correo ${direccion}): falta cargar sus credenciales`
                     : 'Se creó al dar de alta al agente. Espera su correo: se abre solo cuando el IT lo cargue en Correos.',
           req.user.id, usuario.nombre]);
        if (asignado) {
          await db.query(`INSERT INTO ticket_eventos (ticket_id, tipo, valor_nuevo, usuario_id, usuario_nombre) VALUES ($1,'asignado',$2,$3,$4)`,
            [t.id, asignado.nombre, req.user.id, usuario.nombre]);
        }

        // Al encargado de credenciales se le avisa recién cuando hay correo
        if (direccion) {
          avisar('agente_tomado', {
            persona_id: p.id, nombre: p.nombre, codigo, edificio_id: edificioId, edificio: ed.nombre, piso, mesa,
            team_leader: lider?.nombre || '', equipo: etiquetaEq, ticket_id: t.id, correo: direccion, usuario: usuario.nombre,
            sistemas: nombresPedidos,
          });
        }
        return { id: p.id, codigo, ticket_id: t.id, equipo_id: eq?.id ?? null, correo: direccion, esperando_correo: !direccion };
      });
    } catch (err) {
      if (err.code === '23505' && /serie/.test(err.constraint || '')) throw new ErrorFicha(409, 'Ya existe un equipo con ese número de serie: búscalo en "Elegir uno disponible"');
      if (err.code === '23505' && /direccion/.test(err.constraint || '')) throw new ErrorFicha(409, 'Ese correo ya existe en Correos');
      throw err;
    }
    res.status(201).json(out);
  }));

  // ── Ficha completa ───────────────────────────────────────────────────────
  r.get('/:id', manejar(async (req, res) => {
    const id = idDe(req);
    let a = await acceso(req, id);
    // Pasos que se detectan solos (también cuando el cambio vino de otro módulo)
    if (a.p.estado === 'tomado') {
      await enTransaccion((db, avisar) => sincronizarIngreso(db, id, req, avisar));
      a = await acceso(req, id);
    }
    const p = a.p;
    const obs = req.user.rol === 'observador';
    const [u, { rows: [tl] }, { rows: ingreso }, { rows: pertenencias }, { rows: perfiles }, { rows: correos },
      { rows: equipos }, { rows: tickets }, { rows: documentos }, { rows: equipoTl }] = await Promise.all([
      ubicacion(pool, p),
      pool.query('SELECT id, nombre, jerarquia FROM correo_personas WHERE id = $1', [p.team_leader_id]),
      pool.query('SELECT * FROM persona_ingreso WHERE persona_id = $1', [id]),
      pool.query(`SELECT pp.*, o.nombre AS oficina, o.edificio_id, e.nombre AS edificio FROM persona_pertenencias pp
                    LEFT JOIN correo_oficinas o ON o.id = pp.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
                   WHERE pp.persona_id = $1 ORDER BY pp.hasta IS NULL DESC, pp.desde DESC, pp.id DESC`, [id]),
      pool.query('SELECT * FROM persona_perfiles WHERE persona_id = $1 ORDER BY sistema, id', [id]),
      pool.query(`SELECT c.id, c.direccion, c.estado, c.rol_servicio, c.ultimo_acceso, s.dominio, s.proveedor, c.updated_at
                    FROM correo_cuentas c LEFT JOIN correo_servicios s ON s.id = c.servicio_id WHERE c.persona_id = $1 ORDER BY c.id`, [id]),
      pool.query(`SELECT q.id, q.id_activo, q.marca_modelo, q.numero_serie, q.estado, q.piso, q.tipo, q.responsable, q.edificio_id, e.nombre AS edificio,
                         q.cargador, q.mouse, q.audifonos
                    FROM equipos q LEFT JOIN edificios e ON e.id = q.edificio_id WHERE q.persona_id = $1 AND q.eliminado_en IS NULL ORDER BY q.id_activo`, [id]),
      pool.query(`SELECT t.id, t.categoria, t.descripcion, t.resultado, t.nota, t.usuario_nombre, t.created_at, tt.nombre AS tipo_nombre,
                         q.id_activo AS equipo_activo, ed.nombre AS edificio
                    FROM tickets t LEFT JOIN ticket_tipos tt ON tt.id = t.tipo_id LEFT JOIN equipos q ON q.id = t.equipo_id
                    LEFT JOIN edificios ed ON ed.id = t.edificio_id WHERE t.persona_id = $1 ORDER BY t.created_at DESC LIMIT 100`, [id]),
      pool.query('SELECT id, lado, nombre_archivo, mime, tamano, subido_por, subido_en FROM persona_documentos WHERE persona_id = $1 ORDER BY id', [id]),
      pool.query(`SELECT id, nombre, jerarquia, estado FROM correo_personas WHERE team_leader_id = $1 ORDER BY nombre`, [id]),
    ]);
    const pasos = cat.PASOS_INGRESO.map(paso => {
      const i = ingreso.find(x => x.paso === paso.id);
      return i ? { ...paso, ...i, paso: paso.id } : null;
    }).filter(Boolean);
    // Al estar de baja: lo que sigue activo y hay que revocar o recuperar
    const pendientesBaja = p.estado === 'baja' ? {
      // Mismo criterio que el cierre automático (seguimiento.js): un correo
      // suspendido ya no cuenta como pendiente
      correos: correos.filter(c => ['Creado', 'Activo'].includes(c.estado)),
      perfiles: perfiles.filter(x => x.estado !== 'revocado').map(perfilPublico),
      equipos,
    } : null;
    const motivos = p.estado === 'baja' ? cat.MOTIVOS_BAJA : cat.MOTIVOS_NO_TOMADO;
    res.json({
      persona: {
        ...p,
        codigo: personasReg.codigoAgente(p.id),
        doc_numero: obs ? mascarar(p.doc_numero) : p.doc_numero,
        doc_enmascarado: obs,
        estado_nombre: p.estado === 'baja' && p.baja_iniciada_en ? (p.baja_cerrada_en ? 'Baja definitiva' : 'En baja (cerrando)') : cat.nombreDe(cat.ESTADOS_AGENTE, p.estado),
        estado_motivo_nombre: p.estado_motivo ? cat.nombreDe(motivos, p.estado_motivo) : '',
        oficina: u.oficina, edificio_id: u.edificio_id, edificio: u.edificio, piso: u.piso,
        team_leader: tl ? { ...tl, codigo: personasReg.codigoAgente(tl.id) } : null,
        // Edificio y piso salen del inventario si tiene equipos en un piso
        ubicacion_por_inventario: equipos.some(e => e.piso && e.piso !== 'BODEGA'),
      },
      permisos: { editar: a.editar, documento: a.documento && !obs, admin: req.user.rol === 'admin', superAdmin: a.superAdmin },
      ingreso: pasos,
      pendientesBaja,
      pertenencias,
      perfiles: perfiles.map(perfilPublico),
      correos,
      equipos,
      tickets,
      documentos: a.documento && !obs ? documentos : [],
      documentosCantidad: documentos.length,
      equipoACargo: equipoTl.map(x => ({ ...x, codigo: personasReg.codigoAgente(x.id) })),
      linea: await lineaDeTiempo(id, p.created_at),
    });
  }));

  // Línea de tiempo unida: RRHH + registro/Correos + equipos + tickets
  const TIPO_DE_CAMPO = { jerarquia: 'cambio_jerarquia', equipo: 'cambio_mesa', area: 'cambio_area', oficina_id: 'cambio_oficina', agente: 'cambio_oficina', piso: 'cambio_oficina', team_leader: 'cambio_tl' };
  const TITULO_CAMPO = {
    creacion: 'Alta en el registro', nombre: 'Cambio de nombre', nombre_interno: 'Nombres internos', nota: 'Nota del registro',
    cuenta_creada: 'Correo pedido', cuenta_eliminada: 'Correo quitado', estado: 'Estado de correo', clave: 'Clave de correo cambiada',
    clave_vista: 'Clave de correo vista', enlace: 'Enlace con el inventario', union: 'Unión de duplicados', importacion: 'Importación',
    zoho: 'Acción en Zoho', direccion: 'Dirección de correo', servicio_id: 'Dominio de correo',
  };
  async function lineaDeTiempo(id, desde) {
    const [{ rows: ev }, { rows: hist }, { rows: eqs }, { rows: tks }] = await Promise.all([
      pool.query(`SELECT id, tipo, fecha, titulo, valor_ant, valor_nuevo, nota, manual, usuario_nombre,
                         -- Fecha elegida a mano (otro día): se ubica a mediodía; si es el mismo día
                         -- (±1 por zona horaria), vale la hora real de carga
                         CASE WHEN ABS(fecha - created_at::date) <= 1 THEN created_at ELSE fecha::timestamptz + INTERVAL '12 hours' END AS cuando
                    FROM persona_eventos WHERE persona_id = $1 ORDER BY cuando DESC LIMIT 500`, [id]),
      pool.query(`SELECT id, campo, valor_ant, valor_nuevo, usuario_nombre, created_at AS cuando FROM correo_historial
                   WHERE persona_id = $1 ORDER BY created_at DESC LIMIT 300`, [id]),
      pool.query(`SELECT h.id, h.campo, h.valor_ant, h.valor_nuevo, h.nota, h.usuario_nombre, h.equipo_label, h.created_at AS cuando
                    FROM historial_equipos h WHERE h.equipo_id IN (SELECT id FROM equipos WHERE persona_id = $1)
                     AND h.created_at >= $2 ORDER BY h.created_at DESC LIMIT 300`, [id, desde || '1970-01-01']),
      pool.query(`SELECT t.id, t.categoria, t.descripcion, t.resultado, t.estado, t.activado_en, t.cerrado_en, t.nota, t.usuario_nombre, t.created_at AS cuando, tt.nombre AS tipo_nombre
                    FROM tickets t LEFT JOIN ticket_tipos tt ON tt.id = t.tipo_id WHERE t.persona_id = $1 ORDER BY t.created_at DESC LIMIT 200`, [id]),
    ]);
    const linea = [
      ...ev.map(e => ({ key: `rrhh-${e.id}`, id: e.id, fuente: 'rrhh', tipo: e.tipo, cuando: e.cuando, titulo: e.titulo || cat.nombreDe(cat.TIPOS_EVENTO, e.tipo),
        ant: e.valor_ant, nuevo: e.valor_nuevo, nota: e.nota, manual: e.manual, usuario: e.usuario_nombre })),
      ...hist.map(h => {
        const tipo = TIPO_DE_CAMPO[h.campo] || 'registro';
        return { key: `reg-${h.id}`, fuente: TIPO_DE_CAMPO[h.campo] ? 'rrhh' : 'registro', tipo, cuando: h.cuando,
          titulo: TIPO_DE_CAMPO[h.campo] ? cat.nombreDe(cat.TIPOS_EVENTO, tipo) : (TITULO_CAMPO[h.campo] || h.campo),
          ant: h.valor_ant, nuevo: h.valor_nuevo, usuario: h.usuario_nombre };
      }),
      ...eqs.map(h => ({ key: `eq-${h.id}`, fuente: 'equipos', tipo: 'equipo', cuando: h.cuando, titulo: `Equipo ${h.equipo_label}: ${h.campo}`,
        ant: h.valor_ant, nuevo: h.valor_nuevo, nota: h.nota, usuario: h.usuario_nombre })),
      ...tks.map(t => ({ key: `tk-${t.id}`, fuente: 'tickets', tipo: 'ticket', cuando: t.cuando, titulo: `Ticket: ${t.tipo_nombre || t.categoria}`,
        nuevo: t.resultado, nota: [t.descripcion, t.nota].filter(Boolean).join(' · '), usuario: t.usuario_nombre })),
    ];
    return linea.sort((x, y) => new Date(y.cuando) - new Date(x.cuando));
  }

  // ── Editar identidad y puesto ────────────────────────────────────────────
  r.put('/:id', manejar(async (req, res) => {
    const id = idDe(req);
    const b = req.body || {};
    const out = await enTransaccion(async (db, avisar) => {
      const { p } = await paraEditar(req, id, db);
      const usuario = usuarioDe(req);
      const cambios = [];
      const nuevo = {};
      // Campos simples
      const texto = { nombre: 200, nombre_real: 200, nombre_interno: 500, area: 100, equipo: 100, nota: 2000 };
      for (const [c, max] of Object.entries(texto)) {
        if (b[c] === undefined) continue;
        let v = txt(b[c], max);
        if (c === 'nombre_real' || c === 'nombre') v = tituloNombre(v);
        if (c === 'nombre' && !v) throw new ErrorFicha(400, 'El nombre es obligatorio');
        if (v !== p[c]) nuevo[c] = v;
      }
      if (b.jerarquia !== undefined && b.jerarquia !== p.jerarquia) {
        if (!cat.ids(cat.JERARQUIAS).includes(b.jerarquia)) throw new ErrorFicha(400, 'Jerarquía inválida');
        nuevo.jerarquia = b.jerarquia;
      }
      if (b.doc_tipo !== undefined && b.doc_tipo !== p.doc_tipo) {
        if (b.doc_tipo && !cat.ids(cat.TIPOS_DOCUMENTO).includes(b.doc_tipo)) throw new ErrorFicha(400, 'Tipo de documento inválido');
        nuevo.doc_tipo = b.doc_tipo || '';
      }
      if (b.doc_numero !== undefined && normDoc(b.doc_numero) !== p.doc_numero) {
        const dl = limpiarDocumento(b.doc_tipo ?? p.doc_tipo, b.doc_numero);
        if (dl.error) throw new ErrorFicha(400, dl.error.charAt(0).toUpperCase() + dl.error.slice(1));
        const n = normDoc(dl.valor);
        if (n && n.length < 4) throw new ErrorFicha(400, 'Número de documento muy corto');
        const previo = n && await antecedente(db, n, id);
        if (previo) throw new ErrorFicha(409, `Ese documento ya es de ${previo.codigo} ${previo.nombre} (${previo.estado_nombre.toLowerCase()})`, { antecedente: previo });
        nuevo.doc_numero = n;
      }
      if (b.team_leader_id !== undefined) {
        const tl = b.team_leader_id === '' || b.team_leader_id == null ? null : Number(b.team_leader_id);
        if (tl !== p.team_leader_id) {
          if (tl != null) {
            if (tl === id) throw new ErrorFicha(400, 'No puede ser su propio Team Leader');
            const { rows: [x] } = await db.query('SELECT jerarquia FROM correo_personas WHERE id = $1', [tl]);
            if (!x || !JER_LIDER.includes(x.jerarquia)) throw new ErrorFicha(400, 'Elige un Team Leader, Responsable de área o Head');
          }
          nuevo.team_leader_id = tl;
        }
      }
      let oficinaCambia = false;
      if (b.oficina_id !== undefined || b.piso !== undefined) {
        const of = b.oficina_id === undefined ? p.oficina_id : (b.oficina_id === '' || b.oficina_id == null ? null : Number(b.oficina_id));
        const piso = b.piso === undefined ? p.piso : txt(b.piso, 40).toUpperCase();
        if (of !== p.oficina_id || piso !== p.piso) {
          const { rowCount: conInv } = await db.query(
            `SELECT 1 FROM equipos WHERE persona_id = $1 AND eliminado_en IS NULL AND piso IS NOT NULL AND piso NOT IN ('', 'BODEGA') LIMIT 1`, [id]);
          if (conInv) throw new ErrorFicha(400, `${p.nombre} tiene equipos en el inventario: su edificio y piso salen de ahí (se cambian en Agentes / Inventario).`);
          if (of != null) {
            const { rows: [o] } = await db.query('SELECT edificio_id FROM correo_oficinas WHERE id = $1 AND edificio_id IS NOT NULL', [of]);
            if (!o) throw new ErrorFicha(400, 'Elige un edificio del sistema');
            if (req.user.edificio_id != null && o.edificio_id !== req.user.edificio_id) throw new ErrorFicha(403, 'Solo puedes ubicar personas en tu edificio');
          }
          nuevo.oficina_id = of; nuevo.piso = piso;
          oficinaCambia = of !== p.oficina_id;
        }
      }
      const campos = Object.keys(nuevo);
      if (!campos.length) return { cambios: 0 };
      await db.query(
        `UPDATE correo_personas SET ${campos.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${campos.length + 1}`,
        [...campos.map(c => nuevo[c]), id]);
      const nombreOf = async (o) => (o == null ? 'Sin edificio' : (await db.query('SELECT nombre FROM correo_oficinas WHERE id = $1', [o])).rows[0]?.nombre || '');
      const nombrePersona = async (x) => (x == null ? 'Sin Team Leader' : (await db.query('SELECT nombre FROM correo_personas WHERE id = $1', [x])).rows[0]?.nombre || '');
      // RRHH (línea de tiempo) para puesto e identidad; el resto, al historial del registro
      if ('team_leader_id' in nuevo) {
        await registrarEvento(db, id, { tipo: 'cambio_tl', titulo: 'Cambio de Team Leader', ant: await nombrePersona(p.team_leader_id), nuevo: await nombrePersona(nuevo.team_leader_id) }, usuario);
        cambios.push('team_leader_id');
      }
      if ('equipo' in nuevo) await registrarEvento(db, id, { tipo: 'cambio_mesa', titulo: 'Cambio de mesa', ant: p.equipo || '—', nuevo: nuevo.equipo || '—' }, usuario);
      if ('area' in nuevo) await registrarEvento(db, id, { tipo: 'cambio_area', titulo: 'Cambio de área', ant: p.area || '—', nuevo: nuevo.area || '—' }, usuario);
      if ('jerarquia' in nuevo) await registrarEvento(db, id, { tipo: 'cambio_jerarquia', titulo: 'Cambio de jerarquía', ant: p.jerarquia, nuevo: nuevo.jerarquia }, usuario);
      if ('oficina_id' in nuevo) {
        const ant = `${await nombreOf(p.oficina_id)}${p.piso ? ` · ${p.piso}` : ''}`;
        const nue = `${await nombreOf(nuevo.oficina_id)}${nuevo.piso ? ` · ${nuevo.piso}` : ''}`;
        await registrarEvento(db, id, { tipo: 'cambio_oficina', titulo: oficinaCambia ? 'Cambio de oficina / edificio' : 'Cambio de piso', ant, nuevo: nue }, usuario);
        if (oficinaCambia) await moverPertenencia(db, p, nuevo.oficina_id, usuario);
      }
      if ('nombre_real' in nuevo) await registrarEvento(db, id, { tipo: 'identidad', titulo: 'Nombre real', ant: p.nombre_real || '—', nuevo: nuevo.nombre_real || '—' }, usuario);
      if ('doc_tipo' in nuevo || 'doc_numero' in nuevo) {
        // El número no se copia completo al historial
        await registrarEvento(db, id, { tipo: 'identidad', titulo: 'Documento de identidad',
          ant: p.doc_numero ? `${cat.nombreDe(cat.TIPOS_DOCUMENTO, p.doc_tipo)} ${mascarar(p.doc_numero)}` : '—',
          nuevo: `${cat.nombreDe(cat.TIPOS_DOCUMENTO, nuevo.doc_tipo ?? p.doc_tipo)} ${mascarar(nuevo.doc_numero ?? p.doc_numero)}` }, usuario);
      }
      for (const c of ['nombre', 'nombre_interno', 'nota']) {
        if (c in nuevo) await registrarHistorial(db, p, c, p[c], nuevo[c], usuario);
      }
      // Aviso a Telegram: cambios de puesto (jerarquía, área, mesa, Team Leader, piso, nombre)
      const visibles = [];
      if ('jerarquia' in nuevo) visibles.push({ campo: 'Jerarquía', antes: p.jerarquia, despues: nuevo.jerarquia });
      if ('area' in nuevo) visibles.push({ campo: 'Área', antes: p.area, despues: nuevo.area });
      if ('equipo' in nuevo) visibles.push({ campo: 'Mesa', antes: p.equipo, despues: nuevo.equipo });
      if ('team_leader_id' in nuevo) visibles.push({ campo: 'Team Leader', antes: await nombrePersona(p.team_leader_id), despues: await nombrePersona(nuevo.team_leader_id) });
      if ('oficina_id' in nuevo) visibles.push({ campo: oficinaCambia ? 'Edificio y piso' : 'Piso', antes: `${await nombreOf(p.oficina_id)}${p.piso ? ` · ${p.piso}` : ''}`, despues: `${await nombreOf(nuevo.oficina_id)}${nuevo.piso ? ` · ${nuevo.piso}` : ''}` });
      if ('nombre' in nuevo) visibles.push({ campo: 'Nombre', antes: p.nombre, despues: nuevo.nombre });
      if (visibles.length) avisar('agente_actualizado', { ...(await payloadBase(db, { ...p, ...nuevo }, req)), mesa: nuevo.equipo ?? p.equipo, cambios: visibles });
      await sincronizarIngreso(db, id, req, avisar);
      return { cambios: campos.length };
    });
    res.json({ ok: true, ...out });
  }));

  // ── Ciclo de vida ────────────────────────────────────────────────────────
  // POST /:id/estado { accion, motivo, nota, fecha }
  const TRANSICIONES = {
    tomar: ['candidato'], no_tomar: ['candidato'], baja: ['tomado', 'activo'],
    reingreso: ['baja'], repostular: ['no_tomado', 'baja'],
  };
  r.post('/:id/estado', manejar(async (req, res) => {
    const id = idDe(req);
    const b = req.body || {};
    const accion = b.accion;
    if (!TRANSICIONES[accion]) throw new ErrorFicha(400, 'Acción inválida');
    const fecha = fechaValida(b.fecha) || hoy();
    const nota = txt(b.nota);
    const out = await enTransaccion(async (db, avisar) => {
      const { p } = await paraEditar(req, id, db);
      if (!TRANSICIONES[accion].includes(p.estado)) {
        throw new ErrorFicha(400, `No se puede ${accion.replace('_', ' ')} a alguien que está ${cat.nombreDe(cat.ESTADOS_AGENTE, p.estado).toLowerCase()}`);
      }
      const usuario = usuarioDe(req);
      const base = await payloadBase(db, p, req);
      const estadoAnt = cat.nombreDe(cat.ESTADOS_AGENTE, p.estado);
      const fijar = (estado, motivo = '') => db.query(
        `UPDATE correo_personas SET estado = $1, estado_fecha = $2, estado_motivo = $3, estado_nota = $4, estado_usuario = $5, updated_at = NOW() WHERE id = $6`,
        [estado, fecha, motivo, nota, usuario.nombre, id]);
      const nuevoIngreso = async () => {
        await db.query('DELETE FROM persona_ingreso WHERE persona_id = $1', [id]);
        for (const paso of cat.PASOS_INGRESO) await db.query('INSERT INTO persona_ingreso (persona_id, paso) VALUES ($1,$2)', [id, paso.id]);
      };
      const tlNombre = async () => (p.team_leader_id ? (await db.query('SELECT nombre FROM correo_personas WHERE id = $1', [p.team_leader_id])).rows[0]?.nombre || '' : '');

      if (accion === 'tomar' || accion === 'reingreso') {
        if (!p.doc_numero) throw new ErrorFicha(400, 'Antes de tomarlo, carga su número de documento');
        await fijar('tomado');
        await db.query('UPDATE correo_personas SET baja_iniciada_en = NULL, baja_cerrada_en = NULL WHERE id = $1', [id]);
        await nuevoIngreso();
        await registrarEvento(db, id, { tipo: accion === 'tomar' ? 'tomado' : 'reingreso', titulo: accion === 'tomar' ? 'Tomado: empieza el ingreso' : 'Reingreso: empieza un nuevo ingreso',
          ant: estadoAnt, nuevo: 'Tomado', nota, fecha }, usuario);
        if (accion === 'reingreso' && p.oficina_id) await moverPertenencia(db, { ...p, oficina_id: null }, p.oficina_id, usuario, fecha);
        avisar('agente_tomado', { ...base, team_leader: await tlNombre() });
        await sincronizarIngreso(db, id, req, avisar);
      } else if (accion === 'no_tomar') {
        if (!cat.ids(cat.MOTIVOS_NO_TOMADO).includes(b.motivo)) throw new ErrorFicha(400, 'Elige el motivo');
        if (b.motivo === 'otro' && !nota) throw new ErrorFicha(400, 'Con motivo "Otro", explica en la nota');
        await fijar('no_tomado', b.motivo);
        const motivo = cat.nombreDe(cat.MOTIVOS_NO_TOMADO, b.motivo);
        await registrarEvento(db, id, { tipo: 'no_tomado', titulo: 'No tomado', ant: estadoAnt, nuevo: motivo, nota, fecha }, usuario);
        await db.query('UPDATE persona_pertenencias SET hasta = $2 WHERE persona_id = $1 AND hasta IS NULL', [id, fecha]);
        avisar('agente_no_tomado', { persona_id: id, nombre: p.nombre, edificio_id: base.edificio_id, motivo, usuario: usuario.nombre });
      } else if (accion === 'baja') {
        if (!cat.ids(cat.MOTIVOS_BAJA).includes(b.motivo)) throw new ErrorFicha(400, 'Elige el motivo de la baja');
        if (b.motivo === 'otro' && !nota) throw new ErrorFicha(400, 'Con motivo "Otro", explica en la nota');
        await fijar('baja', b.motivo);
        // La baja queda "en cierre" hasta que no le quede nada vivo (ver seguimiento.js)
        await db.query('UPDATE correo_personas SET baja_iniciada_en = NOW(), baja_cerrada_en = NULL WHERE id = $1', [id]);
        const motivo = cat.nombreDe(cat.MOTIVOS_BAJA, b.motivo);
        await registrarEvento(db, id, { tipo: 'baja', titulo: 'Baja', ant: estadoAnt, nuevo: motivo, nota, fecha }, usuario);
        await db.query('UPDATE persona_pertenencias SET hasta = $2 WHERE persona_id = $1 AND hasta IS NULL', [id, fecha]);
        // ¿Baja temprana? Se va mientras su alta todavía esperaba correo o
        // credenciales y sin ningún sistema activo: no hay nada que revocar.
        const { rows: [{ con_acceso }] } = await db.query(
          `SELECT COUNT(*)::int AS con_acceso FROM persona_perfiles WHERE persona_id = $1 AND sistema = ANY($2) AND estado = 'activo'`, [id, SISTEMAS_TICKET]);
        const { rows: altasPend } = await db.query(
          `SELECT id, estado FROM tickets WHERE persona_id = $1 AND categoria = 'credenciales' AND estado <> 'resuelto' FOR UPDATE`, [id]);
        const temprana = !con_acceso && altasPend.some(t => ['esperando_correo', 'abierto'].includes(t.estado));
        // Lo que estaba en marcha para su alta ya no sigue
        const { rows: altas } = await db.query(
          `UPDATE tickets SET estado = 'resuelto', resultado = 'resuelto', estado_desde = NOW(), cerrado_en = NOW(), actualizado_en = NOW()
            WHERE persona_id = $1 AND categoria = 'credenciales' AND estado <> 'resuelto' RETURNING id, estado`, [id]);
        for (const t of altas) {
          await db.query(`INSERT INTO ticket_eventos (ticket_id, tipo, valor_nuevo, texto, usuario_id, usuario_nombre) VALUES ($1,'estado','resuelto',$2,$3,$4)`,
            [t.id, temprana ? evidencias.NOTA_BAJA_TEMPRANA : 'Se cerró porque el agente se dio de baja', req.user.id, usuario.nombre]);
        }
        const { rows: pedidos } = await db.query(
          `UPDATE correo_cuentas SET estado = 'Dado de baja', updated_at = NOW() WHERE persona_id = $1 AND estado IN ('Pendiente','Solicitado') RETURNING id`, [id]);
        for (const c of pedidos) {
          await db.query(
            `INSERT INTO correo_historial (persona_id, cuenta_id, persona_nombre, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo)
             VALUES ($1,$2,$3,$4,$5,'estado','Pendiente','Dado de baja (pedido cancelado por la baja)')`, [id, c.id, p.nombre, req.user.id, usuario.nombre]);
        }
        // Perfiles pedidos que nunca se crearon: no hay nada que revocar, quedan revocados solos
        const { rows: sinCrear } = await db.query(
          `UPDATE persona_perfiles SET estado = 'revocado', revocado_en = CURRENT_DATE, updated_at = NOW(),
                  nota = CONCAT_WS(' · ', NULLIF(nota, ''), 'Nunca se creó: revocado al dar de baja')
            WHERE persona_id = $1 AND estado = 'pedido' RETURNING sistema, usuario`, [id]);
        for (const h of sinCrear) {
          await registrarEvento(db, id, { tipo: 'perfil', titulo: `Acceso a ${cat.nombreDe(cat.SISTEMAS, h.sistema)} cancelado`,
            ant: 'Pedido', nuevo: 'Revocado (nunca se creó)' }, usuario);
        }
        // Ticket urgente para revocar solo lo que de verdad tiene (activo o suspendido)
        const { rows: conAcceso } = await db.query(
          `SELECT DISTINCT sistema FROM persona_perfiles WHERE persona_id = $1 AND sistema = ANY($2) AND estado IN ('activo','suspendido') ORDER BY sistema`,
          [id, SISTEMAS_TICKET]);
        const vivos = conAcceso.length;
        let ticketRev = null;
        if (vivos) {
          const nombresSis = SISTEMAS_TICKET.filter(x => conAcceso.some(c => c.sistema === x)).map(x => cat.nombreDe(cat.SISTEMAS, x));
          const listaSis = nombresSis.length > 1 ? `${nombresSis.slice(0, -1).join(', ')} y ${nombresSis[nombresSis.length - 1]}` : nombresSis[0];
          const { rows: [tipoRev] } = await db.query(`SELECT id FROM ticket_tipos WHERE accion = 'revocacion' ORDER BY id LIMIT 1`);
          const { rows: encargados } = await db.query(
            `SELECT id, nombre FROM usuarios WHERE activo AND rol = 'credenciales' AND (edificio_id IS NULL OR edificio_id = $1)`, [base.edificio_id ?? null]);
          const asignado = encargados.length === 1 ? encargados[0] : null;
          ({ rows: [ticketRev] } = await db.query(
            `INSERT INTO tickets (categoria, descripcion, usuario_id, usuario_nombre, edificio_id, tipo_id, persona_id,
                                  resultado, pasos, nota, estado, prioridad, asignado_id, origen, estado_desde, actualizado_en, activado_en)
             VALUES ('revocacion',$1,$2,$3,$4,$5,$6,'seguimiento','[]',$7,'abierto','urgente',$8,'baja',NOW(),NOW(),NOW()) RETURNING id`,
            [[`Revocar accesos ${listaSis}`, `${base.codigo} ${p.nombre}`, motivo].join(' · '), req.user.id, usuario.nombre,
             base.edificio_id ?? null, tipoRev?.id ?? null, id, nota, asignado?.id ?? null]));
          await db.query(`INSERT INTO ticket_eventos (ticket_id, tipo, valor_nuevo, texto, usuario_id, usuario_nombre) VALUES ($1,'creado','abierto',$2,$3,$4)`,
            [ticketRev.id, `Se abrió solo al dar de baja al agente (${motivo})`, req.user.id, usuario.nombre]);
          if (asignado) {
            await db.query(`INSERT INTO ticket_eventos (ticket_id, tipo, valor_nuevo, usuario_id, usuario_nombre) VALUES ($1,'asignado',$2,$3,$4)`,
              [ticketRev.id, asignado.nombre, req.user.id, usuario.nombre]);
          }
        }
        const pend = await seguimiento.pendientesDeBaja(db, id);
        avisar('agente_baja', { persona_id: id, nombre: p.nombre, codigo: base.codigo, edificio_id: base.edificio_id, motivo, usuario: usuario.nombre,
          ticket_id: ticketRev?.id ?? null, correos: pend.correos, equipos: pend.equipos });
      } else if (accion === 'repostular') {
        const antes = `${estadoAnt}${p.estado_motivo ? ` (${cat.nombreDe(p.estado === 'baja' ? cat.MOTIVOS_BAJA : cat.MOTIVOS_NO_TOMADO, p.estado_motivo)})` : ''}${p.estado_fecha ? ` el ${fechaLocal(p.estado_fecha)}` : ''}`;
        await fijar('candidato');
        await registrarEvento(db, id, { tipo: 'postulacion', titulo: 'Vuelve a postular', ant: antes, nuevo: 'Candidato', nota, fecha }, usuario);
        if (p.oficina_id) await moverPertenencia(db, { ...p, oficina_id: null }, p.oficina_id, usuario, fecha);
      }
      return { estado: (await db.query('SELECT estado FROM correo_personas WHERE id = $1', [id])).rows[0].estado };
    });
    // Si no le quedaba nada vivo, la baja queda definitiva en el acto
    if (accion === 'baja') await seguimiento.revisar(pool, id);
    res.json({ ok: true, ...out });
  }));

  // PUT /:id/ingreso/:paso { estado, nota }
  r.put('/:id/ingreso/:paso', manejar(async (req, res) => {
    const id = idDe(req);
    const paso = cat.PASOS_INGRESO.find(x => x.id === req.params.paso);
    if (!paso) throw new ErrorFicha(404, 'Paso desconocido');
    const estado = req.body?.estado;
    if (!cat.ids(cat.ESTADOS_PASO).includes(estado)) throw new ErrorFicha(400, 'Estado inválido');
    const nota = txt(req.body?.nota, 500);
    const out = await enTransaccion(async (db, avisar) => {
      const { p } = await paraEditar(req, id, db);
      if (p.estado !== 'tomado') throw new ErrorFicha(400, 'El checklist de ingreso solo se usa mientras la persona está tomada (en ingreso)');
      await sincronizarIngreso(db, id, req, avisar);
      if (paso.id === 'verificacion_final' && estado === 'hecho') {
        const { rows: [{ faltan }] } = await db.query(
          `SELECT COUNT(*)::int AS faltan FROM persona_ingreso WHERE persona_id = $1 AND paso <> 'verificacion_final' AND estado = 'pendiente'`, [id]);
        if (faltan) throw new ErrorFicha(400, `La verificación final va al último: faltan ${faltan} ${faltan === 1 ? 'paso' : 'pasos'}`);
      }
      const { rows: [antes] } = await db.query('SELECT estado FROM persona_ingreso WHERE persona_id = $1 AND paso = $2', [id, paso.id]);
      await db.query(
        `UPDATE persona_ingreso SET estado = $3, automatico = FALSE, usuario_nombre = $4, hecho_en = CASE WHEN $3 = 'pendiente' THEN NULL ELSE NOW() END, nota = $5
          WHERE persona_id = $1 AND paso = $2`, [id, paso.id, estado, quien(req), nota]);
      if (antes?.estado !== estado) {
        await registrarEvento(db, id, { tipo: 'paso_ingreso', titulo: paso.nombre, ant: cat.nombreDe(cat.ESTADOS_PASO, antes?.estado), nuevo: cat.nombreDe(cat.ESTADOS_PASO, estado), nota }, usuarioDe(req));
        if (estado === 'hecho') {
          const base = await payloadBase(db, p, req);
          avisar('agente_paso_completado', { persona_id: id, nombre: p.nombre, codigo: base.codigo, edificio_id: base.edificio_id, paso: paso.nombre, usuario: quien(req) });
        }
      }
      await quizasActivar(db, p, req, avisar);
      return { estado: (await db.query('SELECT estado FROM correo_personas WHERE id = $1', [id])).rows[0].estado };
    });
    res.json({ ok: true, persona_estado: out.estado });
  }));

  // ── Línea de tiempo: entradas manuales ───────────────────────────────────
  r.post('/:id/eventos', manejar(async (req, res) => {
    const id = idDe(req);
    const b = req.body || {};
    const tipo = cat.TIPOS_EVENTO.find(t => t.id === b.tipo && t.manual);
    if (!tipo) throw new ErrorFicha(400, 'Elige el tipo de entrada');
    const nota = txt(b.nota);
    if (!nota) throw new ErrorFicha(400, 'Escribe el detalle');
    await paraEditar(req, id);
    await registrarEvento(pool, id, { tipo: tipo.id, titulo: tipo.nombre, nota, fecha: fechaValida(b.fecha), manual: true }, usuarioDe(req));
    res.status(201).json({ ok: true });
  }));
  r.delete('/:id/eventos/:evento', manejar(async (req, res) => {
    const id = idDe(req);
    if (req.user.rol !== 'admin') throw new ErrorFicha(403, 'Solo un administrador puede borrar entradas');
    const { rowCount } = await pool.query('DELETE FROM persona_eventos WHERE id = $1 AND persona_id = $2 AND manual', [Number(req.params.evento), id]);
    if (!rowCount) throw new ErrorFicha(404, 'Solo se pueden borrar entradas manuales');
    res.json({ ok: true });
  }));

  // ── Pertenencia a oficinas ───────────────────────────────────────────────
  async function datosPertenencia(db, b) {
    const oficina = Number(b.oficina_id);
    const { rows: [o] } = await db.query('SELECT id, nombre FROM correo_oficinas WHERE id = $1', [oficina]);
    if (!o) throw new ErrorFicha(400, 'Elige la oficina');
    const desde = fechaValida(b.desde);
    if (!desde) throw new ErrorFicha(400, 'Indica desde cuándo');
    const hasta = b.hasta ? fechaValida(b.hasta) : null;
    if (b.hasta && !hasta) throw new ErrorFicha(400, 'Fecha "hasta" inválida');
    if (hasta && hasta < desde) throw new ErrorFicha(400, '"Hasta" no puede ser antes que "desde"');
    if (b.jerarquia && !cat.ids(cat.JERARQUIAS).includes(b.jerarquia)) throw new ErrorFicha(400, 'Jerarquía inválida');
    return { oficina: o, desde, hasta, jerarquia: b.jerarquia || '', nota: txt(b.nota, 500) };
  }
  r.post('/:id/pertenencias', manejar(async (req, res) => {
    const id = idDe(req);
    await paraEditar(req, id);
    const d = await datosPertenencia(pool, req.body || {});
    await pool.query(
      `INSERT INTO persona_pertenencias (persona_id, oficina_id, desde, hasta, jerarquia, nota, usuario_nombre) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, d.oficina.id, d.desde, d.hasta, d.jerarquia, d.nota, quien(req)]);
    await registrarEvento(pool, id, { tipo: 'pertenencia', titulo: `Pertenencia a ${d.oficina.nombre}`, nuevo: `${d.desde} → ${d.hasta || 'vigente'}${d.jerarquia ? ` · ${d.jerarquia}` : ''}`, nota: d.nota }, usuarioDe(req));
    res.status(201).json({ ok: true });
  }));
  r.put('/:id/pertenencias/:pid', manejar(async (req, res) => {
    const id = idDe(req);
    await paraEditar(req, id);
    const d = await datosPertenencia(pool, req.body || {});
    const { rows: [ant] } = await pool.query('SELECT * FROM persona_pertenencias WHERE id = $1 AND persona_id = $2', [Number(req.params.pid), id]);
    if (!ant) throw new ErrorFicha(404, 'No encontrado');
    await pool.query('UPDATE persona_pertenencias SET oficina_id = $1, desde = $2, hasta = $3, jerarquia = $4, nota = $5 WHERE id = $6',
      [d.oficina.id, d.desde, d.hasta, d.jerarquia, d.nota, ant.id]);
    await registrarEvento(pool, id, { tipo: 'pertenencia', titulo: `Pertenencia a ${d.oficina.nombre} modificada`, nuevo: `${d.desde} → ${d.hasta || 'vigente'}${d.jerarquia ? ` · ${d.jerarquia}` : ''}`, nota: d.nota }, usuarioDe(req));
    res.json({ ok: true });
  }));
  r.delete('/:id/pertenencias/:pid', manejar(async (req, res) => {
    const id = idDe(req);
    if (req.user.rol !== 'admin') throw new ErrorFicha(403, 'Solo un administrador puede borrar una pertenencia (para cerrarla, ponle fecha "hasta")');
    const { rows: [x] } = await pool.query(
      `DELETE FROM persona_pertenencias pp USING correo_oficinas o WHERE pp.id = $1 AND pp.persona_id = $2 AND o.id = pp.oficina_id RETURNING o.nombre, pp.desde`, [Number(req.params.pid), id]);
    if (!x) throw new ErrorFicha(404, 'No encontrado');
    await registrarEvento(pool, id, { tipo: 'pertenencia', titulo: `Pertenencia a ${x.nombre} borrada` }, usuarioDe(req));
    res.json({ ok: true });
  }));

  // ── Perfiles en sistemas ─────────────────────────────────────────────────
  function datosPerfil(b, previo = {}) {
    const sistema = cat.SISTEMAS.find(s => s.id === (b.sistema ?? previo.sistema));
    if (!sistema) throw new ErrorFicha(400, 'Elige el sistema');
    const estado = b.estado ?? previo.estado ?? 'pedido';
    if (!cat.ids(cat.ESTADOS_PERFIL).includes(estado)) throw new ErrorFicha(400, 'Estado inválido');
    const campo = (c) => (sistema.campos.includes(c) ? cat.valorCampo(c, b[c] ?? previo[c]) : '');
    let usuario = cat.valorCampo('usuario', b.usuario ?? previo.usuario);
    if (sistema.id === 'telegram' && usuario) usuario = `@${usuario.replace(/^@+/, '')}`;
    const rol = campo('rol');
    if (rol && !cat.ids(cat.ROLES_CRM).includes(rol)) throw new ErrorFicha(400, 'Rol inválido');
    // La contraseña solo cambia si viene escrita (vacía = se deja la que estaba)
    const clave = sistema.campos.includes('clave') ? cat.valorCampo('clave', b.clave) : '';
    if (!usuario && (estado === 'activo' || clave)) throw new ErrorFicha(400, `Escribe el usuario de ${sistema.nombre}`);
    return {
      sistema: sistema.id, estado, usuario, clave,
      extension: campo('extension'), marca: campo('marca'), rol,
      nota: txt(b.nota ?? previo.nota, 500),
    };
  }
  const describirPerfil = (d) => [cat.nombreDe(cat.ESTADOS_PERFIL, d.estado), d.usuario, d.extension && `ext. ${d.extension}`, d.marca, d.rol && cat.nombreDe(cat.ROLES_CRM, d.rol), d.clave && 'contraseña guardada'].filter(Boolean).join(' · ');
  r.post('/:id/perfiles', manejar(async (req, res) => {
    const id = idDe(req);
    await enTransaccion(async (db, avisar) => {
      const { p } = await paraEditar(req, id, db);
      if (SIN_RECURSOS.includes(p.estado)) throw new ErrorFicha(400, `Está ${cat.nombreDe(cat.ESTADOS_AGENTE, p.estado).toLowerCase()}: no se le piden accesos hasta que sea tomado`);
      if (p.estado === 'baja') throw new ErrorFicha(400, 'Está de baja: no se le crean accesos nuevos');
      const d = datosPerfil(req.body || {});
      await db.query(
        `INSERT INTO persona_perfiles (persona_id, sistema, usuario, extension, marca, rol, estado, nota, pedido_en, activo_en, revocado_en,
                                       clave_cifrada, clave_actualizada)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE,$9,$10,$11,CASE WHEN $11::bytea IS NULL THEN NULL ELSE NOW() END)`,
        [id, d.sistema, d.usuario, d.extension, d.marca, d.rol, d.estado, d.nota,
         d.estado === 'activo' ? hoy() : null, d.estado === 'revocado' ? hoy() : null, d.clave ? cifrarClave(d.clave) : null]);
      await registrarEvento(db, id, { tipo: 'perfil', titulo: `Perfil de ${cat.nombreDe(cat.SISTEMAS, d.sistema)}`, nuevo: describirPerfil(d), nota: d.nota }, usuarioDe(req));
      // Aviso a Telegram (nunca con la contraseña)
      avisar('agente_sistema', { ...(await payloadBase(db, p, req)), sistema: cat.nombreDe(cat.SISTEMAS, d.sistema), accion: 'acceso agregado',
        usuario_sistema: d.usuario, estado: cat.nombreDe(cat.ESTADOS_PERFIL, d.estado) });
      await sincronizarIngreso(db, id, req, avisar);
    });
    res.status(201).json({ ok: true });
  }));
  r.put('/:id/perfiles/:pid', manejar(async (req, res) => {
    const id = idDe(req);
    await enTransaccion(async (db, avisar) => {
      const { p } = await paraEditar(req, id, db);
      const { rows: [ant] } = await db.query('SELECT * FROM persona_perfiles WHERE id = $1 AND persona_id = $2', [Number(req.params.pid), id]);
      if (!ant) throw new ErrorFicha(404, 'No encontrado');
      const d = datosPerfil({ ...(req.body || {}), sistema: ant.sistema }, ant);
      if (p.estado === 'baja' && d.estado === 'activo' && ant.estado !== 'activo') throw new ErrorFicha(400, 'Está de baja: no se reactivan accesos');
      await db.query(
        `UPDATE persona_perfiles SET usuario = $1, extension = $2, marca = $3, rol = $4, estado = $5, nota = $6,
                activo_en = CASE WHEN $5 = 'activo' AND estado <> 'activo' THEN CURRENT_DATE ELSE activo_en END,
                revocado_en = CASE WHEN $5 = 'revocado' AND estado <> 'revocado' THEN CURRENT_DATE WHEN $5 <> 'revocado' THEN NULL ELSE revocado_en END,
                clave_cifrada = COALESCE($8, clave_cifrada),
                clave_actualizada = CASE WHEN $8::bytea IS NULL THEN clave_actualizada ELSE NOW() END,
                updated_at = NOW()
          WHERE id = $7`, [d.usuario, d.extension, d.marca, d.rol, d.estado, d.nota, ant.id, d.clave ? cifrarClave(d.clave) : null]);
      await registrarEvento(db, id, { tipo: 'perfil', titulo: `Perfil de ${cat.nombreDe(cat.SISTEMAS, d.sistema)}`, ant: describirPerfil({ ...ant, clave: '' }), nuevo: describirPerfil(d), nota: d.nota }, usuarioDe(req));
      const accion = d.estado !== ant.estado
        ? (d.estado === 'revocado' ? 'acceso revocado' : d.estado === 'activo' ? 'acceso activado' : `pasa a ${cat.nombreDe(cat.ESTADOS_PERFIL, d.estado).toLowerCase()}`)
        : d.clave ? 'contraseña cambiada' : 'datos actualizados';
      avisar('agente_sistema', { ...(await payloadBase(db, p, req)), sistema: cat.nombreDe(cat.SISTEMAS, d.sistema), accion,
        usuario_sistema: d.usuario, estado: cat.nombreDe(cat.ESTADOS_PERFIL, d.estado) });
      await sincronizarIngreso(db, id, req, avisar);
    });
    res.json({ ok: true });
  }));
  r.delete('/:id/perfiles/:pid', manejar(async (req, res) => {
    const id = idDe(req);
    if (req.user.rol !== 'admin') throw new ErrorFicha(403, 'Solo un administrador puede borrar un perfil (para quitar el acceso, márcalo Revocado)');
    const { rows: [x] } = await pool.query('DELETE FROM persona_perfiles WHERE id = $1 AND persona_id = $2 RETURNING *', [Number(req.params.pid), id]);
    if (!x) throw new ErrorFicha(404, 'No encontrado');
    await registrarEvento(pool, id, { tipo: 'perfil', titulo: `Perfil de ${cat.nombreDe(cat.SISTEMAS, x.sistema)} borrado`, ant: describirPerfil({ ...x, clave: '' }) }, usuarioDe(req));
    res.json({ ok: true });
  }));
  // POST /:id/perfiles/:pid/clave/ver — la contraseña guardada. Admin o el IT
  // del edificio del agente (el encargado de credenciales la ve desde su
  // ticket, en /api/cola). Cada vista queda en la línea de tiempo, sin el valor.
  r.post('/:id/perfiles/:pid/clave/ver', manejar(async (req, res) => {
    const id = idDe(req);
    if (!['admin', 'it'].includes(req.user.rol)) throw new ErrorFicha(403, 'No puedes ver contraseñas');
    const { editar } = await acceso(req, id);
    if (!editar) throw new ErrorFicha(403, 'No puedes ver contraseñas de esta persona');
    const { rows: [x] } = await pool.query('SELECT * FROM persona_perfiles WHERE id = $1 AND persona_id = $2', [Number(req.params.pid), id]);
    if (!x) throw new ErrorFicha(404, 'No encontrado');
    if (!x.clave_cifrada) throw new ErrorFicha(404, 'Este perfil no tiene contraseña guardada');
    const clave = await verClave(pool, x, usuarioDe(req));
    res.set('Cache-Control', 'no-store');
    res.json({ clave, clave_actualizada: x.clave_actualizada });
  }));

  // ── Documento de identidad (foto / escaneo, cifrado) ─────────────────────
  // POST /:id/documentos { lado, nombre, base64 } — jpg, png o pdf, máx. 5 MB
  const TIPOS_ARCHIVO = [
    { mime: 'image/jpeg', firma: [0xff, 0xd8, 0xff] },
    { mime: 'image/png', firma: [0x89, 0x50, 0x4e, 0x47] },
    { mime: 'application/pdf', firma: [0x25, 0x50, 0x44, 0x46] },
  ];
  r.post('/:id/documentos', express.json({ limit: '8mb' }), manejar(async (req, res) => {
    const id = idDe(req);
    const { p, documento } = await acceso(req, id);
    if (!documento || req.user.rol === 'observador') throw new ErrorFicha(403, 'No puedes cargar documentos de esta persona');
    const b = req.body || {};
    if (!cat.ids(cat.LADOS_DOCUMENTO).includes(b.lado)) throw new ErrorFicha(400, 'Elige qué parte del documento es');
    const datos = Buffer.from(String(b.base64 || '').replace(/^data:[^,]*,/, ''), 'base64');
    if (!datos.length) throw new ErrorFicha(400, 'Falta el archivo');
    if (datos.length > MAX_DOC) throw new ErrorFicha(413, 'El archivo pesa más de 5 MB');
    const tipo = TIPOS_ARCHIVO.find(t => t.firma.every((x, i) => datos[i] === x));
    if (!tipo) throw new ErrorFicha(400, 'Solo se aceptan imágenes JPG o PNG, o un PDF');
    const nombre = txt(b.nombre, 150).replace(/[^\p{L}\p{N} ._-]/gu, '_') || 'documento';
    const { rows: [doc] } = await pool.query(
      `INSERT INTO persona_documentos (persona_id, lado, nombre_archivo, mime, tamano, datos, subido_por) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [id, b.lado, nombre, tipo.mime, datos.length, cifrarBuffer(datos, CONTEXTO_DOC), quien(req)]);
    await registrarEvento(pool, id, { tipo: 'documento', titulo: 'Documento de identidad subido', nuevo: `${cat.nombreDe(cat.LADOS_DOCUMENTO, b.lado)} (${Math.round(datos.length / 1024)} KB)` }, usuarioDe(req));
    res.status(201).json({ id: doc.id, persona: p.id });
  }));
  // GET /:id/documentos/:doc — devuelve el archivo; cada vista queda registrada
  r.get('/:id/documentos/:doc', manejar(async (req, res) => {
    const id = idDe(req);
    const { documento } = await acceso(req, id);
    if (!documento || req.user.rol === 'observador') throw new ErrorFicha(403, 'No puedes ver documentos de esta persona');
    const { rows: [d] } = await pool.query('SELECT * FROM persona_documentos WHERE id = $1 AND persona_id = $2', [Number(req.params.doc), id]);
    if (!d) throw new ErrorFicha(404, 'Documento no encontrado');
    const datos = descifrarBuffer(d.datos, CONTEXTO_DOC);
    await registrarEvento(pool, id, { tipo: 'documento', titulo: 'Documento de identidad visto', nuevo: cat.nombreDe(cat.LADOS_DOCUMENTO, d.lado) }, usuarioDe(req));
    res.set({
      'Content-Type': d.mime,
      'Content-Disposition': `inline; filename="${encodeURIComponent(d.nombre_archivo)}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(datos);
  }));
  r.delete('/:id/documentos/:doc', manejar(async (req, res) => {
    const id = idDe(req);
    if (req.user.rol !== 'admin') throw new ErrorFicha(403, 'Solo un administrador puede quitar un documento');
    const { rows: [d] } = await pool.query('DELETE FROM persona_documentos WHERE id = $1 AND persona_id = $2 RETURNING lado', [Number(req.params.doc), id]);
    if (!d) throw new ErrorFicha(404, 'Documento no encontrado');
    await registrarEvento(pool, id, { tipo: 'documento', titulo: 'Documento de identidad quitado', ant: cat.nombreDe(cat.LADOS_DOCUMENTO, d.lado) }, usuarioDe(req));
    res.json({ ok: true });
  }));

  return r;
}

module.exports = fichaRouter;
module.exports.registrarEvento = registrarEvento;
module.exports.moverPertenencia = moverPertenencia;
module.exports.unirFichas = unirFichas;
module.exports.SIN_RECURSOS = SIN_RECURSOS;
module.exports.SISTEMAS_CREDENCIALES = SISTEMAS_CREDENCIALES;
module.exports.SISTEMAS_TICKET = SISTEMAS_TICKET;
module.exports.serviciosDe = serviciosDe;
module.exports.asegurarClaves = asegurarClaves;
module.exports.cifrarClave = cifrarClave;
module.exports.verClave = verClave;
module.exports.registrarHistorial = registrarHistorial;
module.exports.oficinaDelEdificio = oficinaDelEdificio;
module.exports.normDoc = normDoc;
module.exports.JER_LIDER = JER_LIDER;
