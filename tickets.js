// ── Tickets como cola de trabajo (ver docs/DISENO_UX.md §6) ─────────────────
// Un ticket siempre pertenece a un agente y/o a un equipo. Se entra de dos
// formas:
//   - "Registrar lo que ya hice": nace Resuelto (lo que antes era la bitácora).
//   - "Abrir un pedido": nace Abierto y recorre la cola
//       Abierto → En curso → Esperando → Resuelto
//     con prioridad, IT asignado y tiempo transcurrido.
// El tipo sale del catálogo ticket_tipos (el mismo de siempre, administrado
// en Tickets › Catálogo de acciones). Cada cambio de estado, asignado o
// prioridad, y cada comentario, queda en ticket_eventos.
//
// Compatibilidad: la columna vieja `resultado` se mantiene sincronizada
// (estado resuelto ⇒ 'resuelto'; cualquier otro ⇒ 'seguimiento', o
// 'escalado' si ya lo era), así quien cuenta `resultado <> 'resuelto'` como
// abierto (Hoy, recorrido, ficha del agente) sigue funcionando sin cambios.
//
// Migración de los tickets existentes (una sola vez, solo filas sin estado):
//   resultado 'resuelto'    → Resuelto (cerrado en su fecha de creación)
//   resultado 'escalado'    → En curso, asignado a quien lo registró (ya se
//                             estaba trabajando y se pasó a otra instancia)
//   resultado 'seguimiento' → Abierto sin asignar (falta que alguien lo tome)
const express = require('express');
const { initPromise } = require('./database');
const { emitir } = require('./eventos');
const { codigoAgente } = require('./personas');
const { registrarEvento, SISTEMAS_CREDENCIALES, SISTEMAS_TICKET, serviciosDe, asegurarClaves, cifrarClave, verClave } = require('./fichaAgente');
const catAgente = require('./catalogosAgente');
const seguimiento = require('./seguimiento');
const evidencias = require('./evidencias');

const ESTADOS = { esperando_correo: 'Esperando correo', abierto: 'Abierto', en_curso: 'En curso', esperando: 'Esperando', resuelto: 'Resuelto' };
// Solo el sistema pone o saca un ticket de "esperando_correo" (ver seguimiento.js)
const AUTOMATICOS = new Set(['esperando_correo']);
const CATEGORIAS_CRED = ['credenciales', 'revocacion'];
const PRIORIDADES = { baja: 'Baja', media: 'Media', alta: 'Alta', urgente: 'Urgente' };
const ACCESORIO_COLS = ['cargador', 'mouse', 'audifonos', 'monitor', 'estuche', 'adaptador_tplink'];

async function init(pool) {
  await initPromise;
  const q = (s) => pool.query(s);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS estado TEXT`);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS prioridad TEXT NOT NULL DEFAULT 'media'`);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS asignado_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'registro'`);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS estado_desde TIMESTAMPTZ`);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS cerrado_en TIMESTAMPTZ`);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ`);
  // Un pedido puede llevar varias cosas a la vez ("Mouse + Audífonos").
  // tipo_id sigue siendo la primera; tipo_ids, todas (NULL en los viejos = [tipo_id]).
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS tipo_ids INTEGER[]`);
  // Migración de los tickets que todavía no tienen estado
  await q(`UPDATE tickets SET
             estado = CASE resultado WHEN 'escalado' THEN 'en_curso' WHEN 'seguimiento' THEN 'abierto' ELSE 'resuelto' END,
             asignado_id = CASE WHEN resultado = 'escalado' AND usuario_id IN (SELECT id FROM usuarios) THEN usuario_id ELSE asignado_id END,
             cerrado_en = CASE WHEN resultado IN ('escalado','seguimiento') THEN NULL ELSE created_at END,
             estado_desde = created_at,
             actualizado_en = created_at
           WHERE estado IS NULL`);
  // Desde cuándo corre el reloj del ticket (credenciales: desde que hay correo)
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS activado_en TIMESTAMPTZ`);
  // Aviso de "se demoró" ya enviado (una sola vez). Al crear la columna, lo
  // que ya estaba abierto cuenta como avisado (no se manda una ráfaga).
  const { rowCount: sinAlerta } = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'tickets' AND column_name = 'alerta_en'`);
  await q(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS alerta_en TIMESTAMPTZ`);
  if (!sinAlerta) await q(`UPDATE tickets SET alerta_en = NOW() WHERE estado <> 'resuelto'`);
  await q(`ALTER TABLE tickets ALTER COLUMN estado SET DEFAULT 'abierto'`);
  await q(`ALTER TABLE tickets ALTER COLUMN estado SET NOT NULL`);
  await q(`ALTER TABLE tickets ALTER COLUMN estado_desde SET DEFAULT NOW()`);
  await q(`ALTER TABLE tickets ALTER COLUMN actualizado_en SET DEFAULT NOW()`);
  await q(`ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_estado_check`);
  await q(`ALTER TABLE tickets ADD CONSTRAINT tickets_estado_check CHECK (estado IN ('esperando_correo','abierto','en_curso','esperando','resuelto'))`);
  await q(`ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_prioridad_check`);
  await q(`ALTER TABLE tickets ADD CONSTRAINT tickets_prioridad_check CHECK (prioridad IN ('baja','media','alta','urgente'))`);
  await q(`CREATE INDEX IF NOT EXISTS idx_tickets_estado ON tickets (estado)`);
  await q(`CREATE INDEX IF NOT EXISTS idx_tickets_persona ON tickets (persona_id)`);
  await q(`CREATE INDEX IF NOT EXISTS idx_tickets_equipo ON tickets (equipo_id)`);
  // Historial: estado, asignado, prioridad y comentarios
  await q(`
    CREATE TABLE IF NOT EXISTS ticket_eventos (
      id             SERIAL PRIMARY KEY,
      ticket_id      INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      tipo           TEXT NOT NULL CHECK (tipo IN ('creado','estado','asignado','prioridad','comentario')),
      valor_ant      TEXT,
      valor_nuevo    TEXT,
      texto          TEXT NOT NULL DEFAULT '',
      usuario_id     INTEGER,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await q(`CREATE INDEX IF NOT EXISTS idx_ticket_eventos_ticket ON ticket_eventos (ticket_id)`);
  // Nombres de sistemas en mayúsculas también en lo ya guardado. Va antes de
  // sembrar los tipos: si por una versión anterior ya existe el nombre nuevo
  // (duplicado sin usar), se borra ese y se renombra el original.
  await q(`DELETE FROM ticket_tipos n
            WHERE n.nombre ~ '(VOISO|THEATLANT)'
              AND EXISTS (SELECT 1 FROM ticket_tipos v WHERE v.id <> n.id
                           AND regexp_replace(regexp_replace(v.nombre, 'Voiso', 'VOISO', 'g'), 'Theatlant', 'THEATLANT', 'g') = n.nombre)
              AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.tipo_id = n.id OR n.id = ANY(COALESCE(t.tipo_ids, '{}')))`);
  await q(`UPDATE ticket_tipos SET nombre = regexp_replace(regexp_replace(nombre, 'Voiso', 'VOISO', 'g'), 'Theatlant', 'THEATLANT', 'g')
            WHERE nombre ~ '(Voiso|Theatlant)'
              AND NOT EXISTS (SELECT 1 FROM ticket_tipos x WHERE x.nombre = regexp_replace(regexp_replace(ticket_tipos.nombre, 'Voiso', 'VOISO', 'g'), 'Theatlant', 'THEATLANT', 'g'))`);
  await q(`UPDATE tickets SET descripcion = regexp_replace(regexp_replace(descripcion, 'Voiso', 'VOISO', 'g'), 'Theatlant', 'THEATLANT', 'g') WHERE descripcion ~ '(Voiso|Theatlant)'`);
  // Tipo que se abre solo al crear un agente (no se elige a mano)
  await q(`INSERT INTO ticket_tipos (categoria, nombre, accion, orden)
           VALUES ('credenciales', 'Asignar credenciales (CRM, CROCO y VOISO)', 'credenciales', 0)
           ON CONFLICT (nombre) DO UPDATE SET categoria = 'credenciales', accion = 'credenciales', activo = TRUE`);
  // Y el que se abre solo al dar de baja a un agente
  await q(`INSERT INTO ticket_tipos (categoria, nombre, accion, orden)
           VALUES ('revocacion', 'Revocar accesos (CRM, CROCO y VOISO)', 'revocacion', 0)
           ON CONFLICT (nombre) DO UPDATE SET categoria = 'revocacion', accion = 'revocacion', activo = TRUE`);
  await q(`UPDATE tickets SET activado_en = created_at WHERE activado_en IS NULL AND estado <> 'esperando_correo'`);
  await seguimiento.asegurarColumnas(pool);
  await asegurarClaves(pool);
}

const { duracion } = seguimiento;

// `resultado` (columna vieja) sincronizado con el estado
const resultadoDe = (estado, anterior) => (estado === 'resuelto' ? 'resuelto' : anterior === 'escalado' ? 'escalado' : 'seguimiento');

const SELECT = `
  SELECT t.id, t.categoria, t.descripcion, t.nota, t.pasos, t.resultado, t.estado, t.prioridad, t.origen,
         t.created_at, t.estado_desde, t.cerrado_en, t.actualizado_en, t.activado_en,
         t.usuario_id, t.usuario_nombre, t.asignado_id, u.nombre AS asignado_nombre,
         t.tipo_id, COALESCE(t.tipo_ids, CASE WHEN t.tipo_id IS NULL THEN '{}'::int[] ELSE ARRAY[t.tipo_id] END) AS tipo_ids,
         COALESCE((SELECT string_agg(x.nombre, ' + ' ORDER BY k.n) FROM unnest(t.tipo_ids) WITH ORDINALITY k(id, n)
                     JOIN ticket_tipos x ON x.id = k.id), tt.nombre) AS tipo_nombre,
         t.edificio_id, ed.nombre AS edificio_nombre,
         t.persona_id, p.nombre AS persona_nombre, p.estado AS persona_estado,
         t.equipo_id, q.id_activo AS equipo_activo, q.numero_serie AS equipo_serie, q.marca_modelo AS equipo_modelo,
         (SELECT COUNT(*)::int FROM ticket_eventos te WHERE te.ticket_id = t.id AND te.tipo = 'comentario') AS comentarios
    FROM tickets t
    LEFT JOIN ticket_tipos tt ON tt.id = t.tipo_id
    LEFT JOIN usuarios u ON u.id = t.asignado_id
    LEFT JOIN edificios ed ON ed.id = t.edificio_id
    LEFT JOIN correo_personas p ON p.id = t.persona_id
    LEFT JOIN equipos q ON q.id = t.equipo_id`;

const conCodigo = (t) => (t ? { ...t, persona_codigo: t.persona_id ? codigoAgente(t.persona_id) : null } : t);

module.exports = function ticketsRouter({ pool, error500, scopeEdificio, requireRol }) {
  const r = express.Router();
  const listo = init(pool);
  listo.catch(err => console.error('[tickets] init:', err));
  r.use((req, res, next) => listo.then(() => next(), err => error500(res, err)));

  const editor = requireRol('admin', 'it');
  // Gestionar un ticket que ya existe: también el encargado de credenciales
  // (que solo ve los suyos, ver soloCredenciales)
  const gestor = requireRol('admin', 'it', 'credenciales');
  const quien = (req) => req.user.nombre || req.user.usuario;
  const puedeEditar = (req) => ['admin', 'it', 'credenciales'].includes(req.user.rol);
  const soloCredenciales = (req) => req.user.rol === 'credenciales';
  const puedeCargarCredenciales = (req) => ['admin', 'credenciales'].includes(req.user.rol);

  async function evento(db, ticketId, req, tipo, ant, nuevo, texto = '') {
    await db.query(
      `INSERT INTO ticket_eventos (ticket_id, tipo, valor_ant, valor_nuevo, texto, usuario_id, usuario_nombre)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [ticketId, tipo, ant ?? null, nuevo ?? null, String(texto || '').slice(0, 1000), req.user.id, quien(req)]);
  }

  // IT que puede atender un ticket de un edificio: it/admin activos, del
  // edificio o sin edificio fijo
  async function itValido(db, usuarioId, edificioId, categoria = null) {
    const roles = CATEGORIAS_CRED.includes(categoria) ? ['credenciales', 'admin'] : ['it', 'admin'];
    const { rows: [u] } = await db.query(
      `SELECT id, nombre FROM usuarios WHERE id = $1 AND activo AND rol = ANY($3)
          AND (edificio_id IS NULL OR $2::int IS NULL OR edificio_id = $2)`, [usuarioId, edificioId ?? null, roles]);
    return u || null;
  }

  // Una entrega de accesorio resuelta queda marcada en el equipo (con historial)
  async function aplicarEntrega(db, req, tipo, equipoId) {
    if (!equipoId || !tipo?.accesorio || tipo.accion !== 'entrega' || !ACCESORIO_COLS.includes(tipo.accesorio)) return null;
    const { rows: [equipo] } = await db.query('SELECT * FROM equipos WHERE id = $1 AND eliminado_en IS NULL', [equipoId]);
    if (!equipo || /^si/i.test(String(equipo[tipo.accesorio] || ''))) return null;
    await db.query(`UPDATE equipos SET ${tipo.accesorio} = 'Si' WHERE id = $1`, [equipo.id]);
    await db.query(
      `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, edificio_id)
       VALUES ($1,$2,$3,$4,$5,$6,'Si',$7)`,
      [equipo.id, equipo.id_activo || equipo.numero_serie || String(equipo.id), req.user.id, quien(req),
       tipo.accesorio, String(equipo[tipo.accesorio] ?? ''), equipo.edificio_id]);
    return tipo.accesorio;
  }
  // Lo mismo para todas las cosas de un ticket: devuelve los accesorios marcados
  async function aplicarEntregas(db, req, tipos, equipoId) {
    const hechos = [];
    for (const tipo of tipos) {
      const a = await aplicarEntrega(db, req, tipo, equipoId);
      if (a && !hechos.includes(a)) hechos.push(a);
    }
    return hechos.length ? hechos : null;
  }
  // Tipos de un ticket, en el orden elegido (los viejos solo tienen tipo_id)
  async function tiposDe(db, t) {
    const ids = t.tipo_ids?.length ? t.tipo_ids : t.tipo_id ? [t.tipo_id] : [];
    const { rows } = await db.query('SELECT * FROM ticket_tipos WHERE id = ANY($1)', [ids]);
    return ids.map(i => rows.find(x => x.id === i)).filter(Boolean);
  }

  // Un ticket se abre por su id aunque se esté mirando otro edificio; solo
  // quien tiene edificio fijo queda limitado al suyo
  async function cargarTicket(db, id, req) {
    const params = [id];
    let cond = 'WHERE t.id = $1';
    if (req.user.edificio_id != null) { params.push(req.user.edificio_id); cond += ' AND t.edificio_id = $2'; }
    if (soloCredenciales(req)) cond += ` AND t.categoria IN ('credenciales','revocacion') AND t.estado <> 'esperando_correo'`;
    const { rows: [t] } = await db.query(`${SELECT} ${cond}`, params);
    return conCodigo(t);
  }

  // GET /opciones?edificio_id= — lo que se elige al abrir o gestionar un
  // ticket: estados, prioridades, tipos del catálogo e IT asignables
  r.get('/opciones', async (req, res) => {
    try {
      const fijo = req.user.edificio_id;
      const ed = fijo ?? (Number.isInteger(parseInt(req.query.edificio_id)) ? parseInt(req.query.edificio_id) : null);
      const [{ rows: tipos }, { rows: it }] = await Promise.all([
        pool.query(`SELECT tt.id, tt.categoria, tt.nombre, tt.accesorio, tt.accion, tt.pide_equipo, tt.pide_nota, tt.procedimiento_id,
                           sp.titulo AS proc_titulo, sp.codigo AS proc_codigo, sp.contenido AS proc_contenido
                      FROM ticket_tipos tt LEFT JOIN seguridad_procedimientos sp ON sp.id = tt.procedimiento_id
                     WHERE tt.activo AND tt.accion NOT IN ('credenciales','revocacion') ORDER BY tt.orden, tt.id`),
        pool.query(`SELECT u.id, u.nombre, u.rol, u.edificio_id, e.nombre AS edificio
                      FROM usuarios u LEFT JOIN edificios e ON e.id = u.edificio_id
                     WHERE u.activo AND u.rol IN ('it','admin','credenciales')
                       AND (u.edificio_id IS NULL OR $1::int IS NULL OR u.edificio_id = $1)
                     ORDER BY (u.rol = 'it') DESC, u.nombre`, [ed]),
      ]);
      res.json({ estados: Object.fromEntries(Object.entries(ESTADOS).filter(([k]) => !AUTOMATICOS.has(k))), prioridades: PRIORIDADES, tipos,
        it: it.filter(u => u.rol !== 'credenciales'), encargados_credenciales: it.filter(u => u.rol !== 'it'),
        puede_editar: puedeEditar(req), rol: req.user.rol });
    } catch (err) { error500(res, err); }
  });

  // GET / — la cola. Filtros: estado (uno o varios separados por coma),
  // prioridad, asignado (id | yo | ninguno), edificio, persona_id, equipo_id.
  // Los resueltos de la cola general se limitan a los últimos `dias` (14).
  r.get('/', async (req, res) => {
    try {
      const params = [];
      const add = (v) => { params.push(v); return `$${params.length}`; };
      const w = [];
      const scope = scopeEdificio(req);
      if (scope != null) w.push(`t.edificio_id = ${add(scope)}`);
      // El encargado de credenciales ve altas y bajas, pero no lo que todavía
      // espera el correo (eso es del IT del edificio)
      if (soloCredenciales(req)) w.push(`t.categoria IN ('credenciales','revocacion') AND t.estado <> 'esperando_correo'`);
      if (req.query.categoria === 'credenciales') w.push(`t.categoria IN ('credenciales','revocacion')`);
      const estados = String(req.query.estado || '').split(',').filter(e => ESTADOS[e]);
      if (estados.length) w.push(`t.estado = ANY(${add(estados)})`);
      if (PRIORIDADES[req.query.prioridad]) w.push(`t.prioridad = ${add(req.query.prioridad)}`);
      if (req.query.asignado === 'yo') w.push(`t.asignado_id = ${add(req.user.id)}`);
      else if (req.query.asignado === 'ninguno') w.push('t.asignado_id IS NULL');
      else if (Number.isInteger(parseInt(req.query.asignado))) w.push(`t.asignado_id = ${add(parseInt(req.query.asignado))}`);
      const persona = parseInt(req.query.persona_id);
      const equipo = parseInt(req.query.equipo_id);
      if (Number.isInteger(persona)) w.push(`t.persona_id = ${add(persona)}`);
      if (Number.isInteger(equipo)) w.push(`t.equipo_id = ${add(equipo)}`);
      if (!Number.isInteger(persona) && !Number.isInteger(equipo)) {
        const dias = Math.min(Math.max(parseInt(req.query.dias) || 14, 1), 365);
        w.push(`(t.estado <> 'resuelto' OR COALESCE(t.cerrado_en, t.created_at) > NOW() - ${add(`${dias} days`)}::interval)`);
      }
      const { rows } = await pool.query(
        `${SELECT} ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
          ORDER BY (t.estado = 'resuelto'), ARRAY_POSITION(ARRAY['urgente','alta','media','baja'], t.prioridad),
                   CASE WHEN t.estado = 'resuelto' THEN NULL ELSE t.created_at END ASC,
                   COALESCE(t.cerrado_en, t.created_at) DESC
          LIMIT 1000`, params);
      res.json({ tickets: rows.map(conCodigo), puede_editar: puedeEditar(req), rol: req.user.rol, ahora: new Date().toISOString() });
    } catch (err) { error500(res, err); }
  });

  // GET /:id — ficha con historial
  r.get('/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Ticket inválido' });
      const t = await cargarTicket(pool, id, req);
      if (!t) return res.status(404).json({ error: 'Ese ticket no existe o no es de tu edificio' });
      const { rows: eventos } = await pool.query(
        'SELECT id, tipo, valor_ant, valor_nuevo, texto, usuario_id, usuario_nombre, created_at FROM ticket_eventos WHERE ticket_id = $1 ORDER BY created_at, id', [id]);
      // Los tickets anteriores al historial no tienen evento de creación: se arma
      if (!eventos.some(e => e.tipo === 'creado')) {
        eventos.unshift({ id: 0, tipo: 'creado', valor_ant: null, valor_nuevo: t.estado === 'resuelto' && t.origen === 'registro' ? 'resuelto' : 'abierto',
          texto: t.nota || '', usuario_id: t.usuario_id, usuario_nombre: t.usuario_nombre, created_at: t.created_at });
      }
      const credenciales = t.categoria === 'credenciales' && t.persona_id ? await datosCredenciales(pool, t.persona_id) : null;
      const revocacion = t.categoria === 'revocacion' && t.persona_id ? await datosRevocacion(pool, t.persona_id) : null;
      res.json({ ...t, eventos, credenciales, revocacion, puede_cargar_credenciales: puedeCargarCredenciales(req),
        puede_editar: puedeEditar(req), ahora: new Date().toISOString() });
    } catch (err) { error500(res, err); }
  });

  // POST / — crear. modo 'registro' (ya hecho → Resuelto) o 'pedido' (→ Abierto)
  // { modo, tipo_ids: [..] (o tipo_id), persona_id?, equipo_id?, nota?, pasos?, prioridad?, asignado_id? }
  // Se pueden elegir varias cosas: la primera queda como tipo_id.
  r.post('/', editor, async (req, res) => {
    const b = req.body || {};
    const modo = b.modo === 'pedido' ? 'pedido' : 'registro';
    const client = await pool.connect();
    try {
      const pedidos = [...new Set((Array.isArray(b.tipo_ids) && b.tipo_ids.length ? b.tipo_ids : [b.tipo_id]).map(x => parseInt(x)))]
        .filter(Number.isInteger).slice(0, 12);
      const { rows: hallados } = pedidos.length
        ? await client.query(`SELECT * FROM ticket_tipos WHERE id = ANY($1) AND activo AND accion NOT IN ('credenciales','revocacion')`, [pedidos])
        : { rows: [] };
      const tipos = pedidos.map(i => hallados.find(x => x.id === i)).filter(Boolean);
      if (!tipos.length || tipos.length !== pedidos.length) return res.status(400).json({ error: modo === 'pedido' ? 'Elige qué se necesita' : 'Elige qué hiciste' });
      const tipo = tipos[0];
      const nombreTipos = tipos.map(x => x.nombre).join(' + ');
      const nota = String(b.nota || '').trim().slice(0, 500);
      const pasos = Array.isArray(b.pasos) ? b.pasos.map(x => String(x).slice(0, 200)).slice(0, 40) : [];
      if (modo === 'registro' && tipos.some(x => x.pide_nota) && !nota) return res.status(400).json({ error: 'Esta acción necesita un detalle corto' });
      const prioridad = PRIORIDADES[b.prioridad] ? b.prioridad : 'media';

      const fijo = req.user.edificio_id;
      let equipo = null;
      if (b.equipo_id) {
        ({ rows: [equipo] } = await client.query('SELECT * FROM equipos WHERE id = $1 AND eliminado_en IS NULL', [parseInt(b.equipo_id)]));
        if (!equipo || (fijo != null && equipo.edificio_id !== fijo)) return res.status(400).json({ error: 'El equipo no existe en tu edificio' });
      }
      // Un equipo con agente queda también enlazado a su agente
      let persona = null;
      const personaId = b.persona_id || equipo?.persona_id;
      if (personaId) {
        ({ rows: [persona] } = await client.query(
          `SELECT p.id, p.nombre, o.edificio_id FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id WHERE p.id = $1`,
          [parseInt(personaId)]));
        if (!persona) return res.status(400).json({ error: 'Ese agente no existe' });
      }
      if (!persona && !equipo) return res.status(400).json({ error: 'Un ticket es de un agente o de un equipo: elige uno' });
      if (tipos.some(x => x.pide_equipo) && !equipo && modo === 'registro') return res.status(400).json({ error: 'Esta acción necesita el equipo' });
      if (persona && equipo && equipo.persona_id !== persona.id) {
        return res.status(400).json({ error: 'Ese equipo no está asignado a este agente. Asígnalo primero en Inventario.' });
      }
      const edificioId = equipo?.edificio_id ?? persona?.edificio_id ?? fijo ?? (parseInt(b.edificio_id) || null);
      if (!Number.isInteger(edificioId)) return res.status(400).json({ error: 'No se sabe de qué edificio es: el agente no tiene oficina' });
      if (fijo != null && edificioId !== fijo) return res.status(403).json({ error: 'Ese agente no es de tu edificio' });

      let asignado = null;
      if (b.asignado_id) {
        asignado = await itValido(client, parseInt(b.asignado_id), edificioId);
        if (!asignado) return res.status(400).json({ error: 'Esa persona no puede atender tickets de este edificio' });
      }
      const estado = modo === 'registro' ? 'resuelto' : 'abierto';
      if (modo === 'registro') asignado = { id: req.user.id };

      const etiqueta = persona ? `${codigoAgente(persona.id)} ${persona.nombre}` : null;
      const descripcion = [nombreTipos, etiqueta, equipo && (equipo.id_activo || equipo.numero_serie), equipo?.piso, nota].filter(Boolean).join(' · ');

      await client.query('BEGIN');
      const { rows: [t] } = await client.query(
        `INSERT INTO tickets (categoria, descripcion, usuario_id, usuario_nombre, edificio_id, tipo_id, persona_id, equipo_id,
                              resultado, pasos, nota, estado, prioridad, asignado_id, origen, estado_desde, cerrado_en, actualizado_en, tipo_ids)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW(),$16,NOW(),$17) RETURNING id`,
        [tipo.categoria, descripcion, req.user.id, quien(req), edificioId, tipo.id, persona?.id ?? null, equipo?.id ?? null,
         resultadoDe(estado), JSON.stringify(pasos), nota, estado, prioridad, asignado?.id ?? null, modo,
         estado === 'resuelto' ? new Date() : null, tipos.map(x => x.id)]);
      await evento(client, t.id, req, 'creado', null, estado, nota);
      if (modo === 'pedido' && asignado) await evento(client, t.id, req, 'asignado', null, asignado.nombre);
      const actualizado = estado === 'resuelto' ? await aplicarEntregas(client, req, tipos, equipo?.id) : null;
      await client.query('COMMIT');
      const creado = await cargarTicket(pool, t.id, req);
      res.status(201).json({ ...creado, equipo_actualizado: actualizado });
      const { rows: [ed] } = await pool.query('SELECT nombre FROM edificios WHERE id = $1', [edificioId]);
      emitir('ticket_creado', {
        ticket_id: t.id, edificio_id: edificioId, edificio: ed?.nombre ?? null, tipo: nombreTipos, agente: etiqueta,
        equipo: equipo ? (equipo.id_activo || equipo.numero_serie || null) : null,
        resultado: modo === 'registro' ? 'Resuelto' : `${ESTADOS[estado]} · prioridad ${PRIORIDADES[prioridad].toLowerCase()}${asignado ? ` · lo atiende ${asignado.nombre}` : ''}`,
        usuario: quien(req),
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally {
      client.release();
    }
  });

  // PATCH /:id — { estado?, asignado_id? (null = sin asignar), prioridad?, nota? }
  // La nota acompaña el cambio (ej. qué se hizo al resolver, qué se espera).
  r.patch('/:id', gestor, async (req, res) => {
    const b = req.body || {};
    const client = await pool.connect();
    try {
      const id = parseInt(req.params.id);
      const t = Number.isInteger(id) ? await cargarTicket(client, id, req) : null;
      if (!t) return res.status(404).json({ error: 'Ese ticket no existe o no es de tu edificio' });
      const nota = String(b.nota || '').trim().slice(0, 1000);
      const sets = [];
      const params = [];
      const set = (col, v) => { params.push(v); sets.push(`${col} = $${params.length}`); };
      const cambios = [];

      let asignado;
      if ('asignado_id' in b && (b.asignado_id ?? null) !== t.asignado_id) {
        if (b.asignado_id == null || b.asignado_id === '') asignado = null;
        else {
          asignado = await itValido(client, parseInt(b.asignado_id), t.edificio_id, t.categoria);
          if (!asignado) return res.status(400).json({ error: 'Esa persona no puede atender tickets de este edificio' });
        }
        if ((asignado?.id ?? null) !== t.asignado_id) {
          set('asignado_id', asignado?.id ?? null);
          cambios.push(['asignado', t.asignado_nombre, asignado?.nombre ?? null]);
        }
      }
      if (b.prioridad && b.prioridad !== t.prioridad) {
        if (!PRIORIDADES[b.prioridad]) return res.status(400).json({ error: 'Prioridad inválida' });
        set('prioridad', b.prioridad);
        cambios.push(['prioridad', t.prioridad, b.prioridad]);
      }
      if (b.estado && b.estado !== t.estado) {
        if (!ESTADOS[b.estado] || AUTOMATICOS.has(b.estado)) return res.status(400).json({ error: 'Estado inválido' });
        if (AUTOMATICOS.has(t.estado)) return res.status(400).json({ error: 'Este ticket se abre solo cuando el agente tenga su correo en Correos' });
        if (CATEGORIAS_CRED.includes(t.categoria) && b.estado === 'resuelto') {
          return res.status(400).json({ error: t.categoria === 'revocacion' ? 'Se cierra solo al marcar los tres accesos como revocados' : 'Se cierra solo al cargar las tres credenciales' });
        }
        if (b.estado === 'esperando' && !nota) return res.status(400).json({ error: 'Cuenta qué se está esperando' });
        set('estado', b.estado);
        set('resultado', resultadoDe(b.estado, t.resultado));
        sets.push('estado_desde = NOW()');
        sets.push(b.estado === 'resuelto' ? 'cerrado_en = NOW()' : 'cerrado_en = NULL');
        cambios.push(['estado', t.estado, b.estado]);
      }
      if (!cambios.length && !nota) return res.status(400).json({ error: 'No hay nada que cambiar' });

      await client.query('BEGIN');
      if (sets.length) {
        sets.push('actualizado_en = NOW()');
        params.push(id);
        await client.query(`UPDATE tickets SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
      }
      // La nota va con el cambio de estado si lo hay; si no, como comentario
      const conEstado = cambios.some(c => c[0] === 'estado');
      for (const [tipo, ant, nuevo] of cambios) await evento(client, id, req, tipo, ant, nuevo, tipo === 'estado' ? nota : '');
      if (nota && !conEstado) await evento(client, id, req, 'comentario', null, null, nota);
      let actualizado = null;
      if (b.estado === 'resuelto') actualizado = await aplicarEntregas(client, req, await tiposDe(client, t), t.equipo_id);
      await client.query('COMMIT');
      const tk = await cargarTicket(pool, id, req);
      res.json({ ...tk, equipo_actualizado: actualizado });
      // Aviso a Telegram al resolver (los de alta y baja tienen sus propios avisos)
      if (b.estado === 'resuelto' && !CATEGORIAS_CRED.includes(t.categoria) && tk) {
        const min = Math.max(0, Math.round((Date.now() - new Date(t.created_at).getTime()) / 60000));
        emitir('ticket_resuelto', {
          ticket_id: id, edificio_id: tk.edificio_id ?? t.edificio_id, edificio: tk.edificio_nombre ?? null, tipo: tk.tipo_nombre || '',
          agente: tk.persona_nombre || null, equipo: tk.equipo_activo || tk.equipo_serie || null,
          duracion: min < 60 ? `${min} min` : min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`,
          nota: nota || null, usuario: quien(req),
        });
      }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally {
      client.release();
    }
  });

  // POST /:id/comentarios — { texto }
  r.post('/:id/comentarios', gestor, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const texto = String(req.body?.texto || '').trim().slice(0, 1000);
      if (!texto) return res.status(400).json({ error: 'Escribe el comentario' });
      const t = Number.isInteger(id) ? await cargarTicket(pool, id, req) : null;
      if (!t) return res.status(404).json({ error: 'Ese ticket no existe o no es de tu edificio' });
      await evento(pool, id, req, 'comentario', null, null, texto);
      await pool.query('UPDATE tickets SET actualizado_en = NOW() WHERE id = $1', [id]);
      res.status(201).json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Credenciales de un agente nuevo ─────────────────────────────────────
  // Lo que el encargado necesita para cargar los accesos: quién es, dónde
  // trabaja y cómo están sus perfiles de CRM, CROCO y VOISO.
  async function datosCredenciales(db, personaId) {
    const { rows: [p] } = await db.query(
      `SELECT p.id, p.nombre, p.nombre_real, p.jerarquia, p.area, NULLIF(TRIM(p.equipo), '') AS mesa, NULLIF(TRIM(p.piso), '') AS piso,
              e.nombre AS edificio, NULLIF(e.marca, '') AS marca_edificio, tl.nombre AS team_leader
         FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
         LEFT JOIN correo_personas tl ON tl.id = p.team_leader_id WHERE p.id = $1`, [personaId]);
    // Nunca la contraseña: solo si hay una guardada y desde cuándo
    const { rows: perfiles } = await db.query(
      `SELECT DISTINCT ON (sistema) id, sistema, usuario, extension, marca, rol, estado, activo_en,
              (clave_cifrada IS NOT NULL) AS tiene_clave, clave_actualizada
         FROM persona_perfiles WHERE persona_id = $1 AND sistema = ANY($2) AND estado <> 'revocado'
        ORDER BY sistema, (estado = 'activo') DESC, id DESC`, [personaId, SISTEMAS_TICKET]);
    // Marcas: las conocidas más los proyectos de Correos (igual que la ficha)
    const { rows: proyectos } = await db.query(`SELECT DISTINCT proyecto FROM correo_equipos WHERE TRIM(proyecto) <> '' ORDER BY 1`);
    const marcas = [...catAgente.MARCAS_CRM, ...proyectos.map(x => x.proyecto).filter(v => !catAgente.MARCAS_CRM.some(m => m.id === v)).map(v => ({ id: v, nombre: v }))];
    // La marca del edificio del agente siempre está en la lista (y viene elegida)
    if (p?.marca_edificio && !marcas.some(m => m.id === p.marca_edificio)) marcas.unshift({ id: p.marca_edificio, nombre: p.marca_edificio });
    // Los que usa el agente van primero y son los que cierran el ticket; el
    // resto queda "no lo pidió" (se puede cargar igual si hace falta)
    const usa = await serviciosDe(db, personaId);
    return {
      agente: p ? { ...p, codigo: codigoAgente(p.id) } : null,
      correo: p ? await seguimiento.correoDe(db, p.id) : null,
      usa,
      sistemas: [...usa, ...SISTEMAS_TICKET.filter(x => !usa.includes(x))].map(id => {
        const def = catAgente.SISTEMAS.find(x => x.id === id);
        return { id, nombre: def?.nombre || id, campos: def?.campos || ['usuario'], opcional: !usa.includes(id), perfil: perfiles.find(x => x.sistema === id) || null };
      }),
      roles_crm: catAgente.ROLES_CRM, marcas_crm: marcas, campos_perfil: catAgente.CAMPOS_PERFIL,
    };
  }

  // POST /:id/credenciales — { crm: { usuario, clave, marca, rol }, croco: { usuario, clave }, voiso: { usuario, clave, extension }, nota }
  // Guarda lo que venga. La contraseña es opcional, se guarda cifrada y solo
  // cambia si viene escrita; nunca sale en respuestas, eventos ni Telegram.
  // Cuando los tres sistemas quedan activos el ticket se cierra solo y se
  // avisa por Telegram cuánto se tardó desde que se creó el agente.
  r.post('/:id/credenciales', async (req, res) => {
    if (!puedeCargarCredenciales(req)) return res.status(403).json({ error: 'Las credenciales las carga el encargado de credenciales' });
    const b = req.body || {};
    const client = await pool.connect();
    let aviso = null;
    try {
      const id = parseInt(req.params.id);
      const t = Number.isInteger(id) ? await cargarTicket(client, id, req) : null;
      if (!t || t.categoria !== 'credenciales') return res.status(404).json({ error: 'Ese ticket de credenciales no existe' });
      if (t.estado === 'resuelto') return res.status(400).json({ error: 'Este ticket ya está cerrado' });
      if (t.estado === 'esperando_correo') return res.status(400).json({ error: 'Todavía falta su correo: el ticket se abre solo cuando el IT lo cargue en Correos' });
      if (!t.persona_id) return res.status(400).json({ error: 'El ticket no tiene agente' });
      const limpio = (v, max) => String(v ?? '').trim().slice(0, max);
      const entradas = [];
      for (const s of SISTEMAS_TICKET) {
        const x = b[s];
        if (!x) continue;
        const def = catAgente.SISTEMAS.find(d => d.id === s);
        const campo = (c) => (def.campos.includes(c) ? catAgente.valorCampo(c, x[c]) : '');
        const d = { sistema: s, usuario: campo('usuario'), clave: campo('clave'), extension: campo('extension'), marca: campo('marca'), rol: campo('rol') };
        if (!d.usuario) {
          if (d.clave || d.extension || d.marca || d.rol) return res.status(400).json({ error: `Escribe el usuario de ${def.nombre}` });
          continue;
        }
        if (d.rol && !catAgente.ids(catAgente.ROLES_CRM).includes(d.rol)) return res.status(400).json({ error: 'Rol de CRM inválido' });
        entradas.push(d);
      }
      if (!entradas.length) return res.status(400).json({ error: 'Escribe al menos un usuario' });
      const nota = limpio(b.nota, 500);
      const usuario = { id: req.user.id, nombre: quien(req) };

      await client.query('BEGIN');
      for (const d of entradas) {
        const nombreSis = catAgente.nombreDe(catAgente.SISTEMAS, d.sistema);
        const { rows: [ant] } = await client.query(
          `SELECT * FROM persona_perfiles WHERE persona_id = $1 AND sistema = $2 AND estado <> 'revocado'
            ORDER BY (estado = 'activo') DESC, id DESC LIMIT 1 FOR UPDATE`, [t.persona_id, d.sistema]);
        if (ant) {
          await client.query(
            `UPDATE persona_perfiles SET usuario = $1, extension = $2, marca = $3, rol = $4, estado = 'activo',
                    activo_en = COALESCE(activo_en, CURRENT_DATE), updated_at = NOW(),
                    clave_cifrada = COALESCE($6, clave_cifrada),
                    clave_actualizada = CASE WHEN $6::bytea IS NULL THEN clave_actualizada ELSE NOW() END
              WHERE id = $5`,
            [d.usuario, d.extension, d.marca, d.rol, ant.id, d.clave ? cifrarClave(d.clave) : null]);
        } else {
          await client.query(
            `INSERT INTO persona_perfiles (persona_id, sistema, usuario, extension, marca, rol, estado, pedido_en, activo_en, clave_cifrada, clave_actualizada)
             VALUES ($1,$2,$3,$4,$5,$6,'activo',CURRENT_DATE,CURRENT_DATE,$7,CASE WHEN $7::bytea IS NULL THEN NULL ELSE NOW() END)`,
            [t.persona_id, d.sistema, d.usuario, d.extension, d.marca, d.rol, d.clave ? cifrarClave(d.clave) : null]);
        }
        const desc = [d.usuario, d.extension && `ext. ${d.extension}`, d.marca, d.rol && catAgente.nombreDe(catAgente.ROLES_CRM, d.rol),
          d.clave && 'contraseña guardada'].filter(Boolean).join(' · ');
        await registrarEvento(client, t.persona_id, { tipo: 'perfil', titulo: `Credenciales de ${nombreSis}`, ant: ant ? ant.usuario : '', nuevo: `Activo · ${desc}` }, usuario);
      }
      const datos = await datosCredenciales(client, t.persona_id);
      const listos = datos.sistemas.filter(x => x.perfil?.estado === 'activo');
      const completo = datos.usa.every(id => listos.some(x => x.id === id)); // solo los que usa el agente
      const resumen = listos.map(x => `${x.nombre}: ${x.perfil.usuario}${x.perfil.extension ? ` (ext. ${x.perfil.extension})` : ''}`).join(' · ');
      if (completo) {
        await client.query(
          `UPDATE tickets SET estado = 'resuelto', resultado = 'resuelto', estado_desde = NOW(), cerrado_en = NOW(), actualizado_en = NOW(),
                  asignado_id = COALESCE(asignado_id, $2) WHERE id = $1`, [id, req.user.id]);
        await evento(client, id, req, 'estado', t.estado, 'resuelto', [`Credenciales cargadas: ${resumen}`, nota].filter(Boolean).join('\n'));
        // Evidencia para el SGSI (alta_completa): solo si además tiene equipo y correo
        await evidencias.evidenciaAltaCompleta(client, { personaId: t.persona_id, ticketId: id, desde: t.activado_en || t.created_at,
          edificioId: t.edificio_id, usuario });
      } else {
        if (t.estado === 'abierto') {
          await client.query(`UPDATE tickets SET estado = 'en_curso', resultado = 'seguimiento', estado_desde = NOW(), actualizado_en = NOW(),
                                     asignado_id = COALESCE(asignado_id, $2) WHERE id = $1`, [id, req.user.id]);
          await evento(client, id, req, 'estado', 'abierto', 'en_curso', '');
        } else {
          await client.query('UPDATE tickets SET actualizado_en = NOW(), asignado_id = COALESCE(asignado_id, $2) WHERE id = $1', [id, req.user.id]);
        }
        const faltan = datos.sistemas.filter(x => x.perfil?.estado !== 'activo').map(x => x.nombre).join(', ');
        await evento(client, id, req, 'comentario', null, null, [`Cargado: ${resumen}. Falta: ${faltan}.`, nota].filter(Boolean).join('\n'));
      }
      if (!t.asignado_id) await evento(client, id, req, 'asignado', null, quien(req));
      await client.query('COMMIT');
      if (completo) {
        // El reloj de credenciales corre desde que el agente tiene correo
        const ms = Date.now() - new Date(t.activado_en || t.created_at).getTime();
        aviso = {
          persona_id: t.persona_id, nombre: datos.agente?.nombre, codigo: datos.agente?.codigo, edificio_id: t.edificio_id,
          edificio: datos.agente?.edificio, ticket_id: id, duracion: duracion(ms), minutos: Math.round(ms / 60000),
          sistemas: listos.map(x => ({ nombre: x.nombre, usuario: x.perfil.usuario, extension: x.perfil.extension })), usuario: quien(req),
        };
      }
      res.json({ ...(await cargarTicket(pool, id, req)), credenciales: await datosCredenciales(pool, t.persona_id), completo, duracion: aviso?.duracion ?? null });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally {
      client.release();
    }
    if (aviso) emitir('credenciales_listas', aviso);
  });

  // POST /:id/credenciales/:sistema/clave/ver — la contraseña guardada de ese
  // sistema. Admin, el encargado de credenciales y el IT del edificio del
  // ticket (cargarTicket ya limita por edificio). Cada vista queda en la línea
  // de tiempo del agente, sin el valor.
  r.post('/:id/credenciales/:sistema/clave/ver', gestor, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const t = Number.isInteger(id) ? await cargarTicket(pool, id, req) : null;
      if (!t || !CATEGORIAS_CRED.includes(t.categoria) || !t.persona_id) return res.status(404).json({ error: 'Ese ticket de credenciales no existe' });
      if (!SISTEMAS_TICKET.includes(req.params.sistema)) return res.status(400).json({ error: 'Sistema inválido' });
      const { rows: [x] } = await pool.query(
        `SELECT * FROM persona_perfiles WHERE persona_id = $1 AND sistema = $2 AND clave_cifrada IS NOT NULL
          ORDER BY (estado = 'activo') DESC, (estado <> 'revocado') DESC, id DESC LIMIT 1`, [t.persona_id, req.params.sistema]);
      if (!x) return res.status(404).json({ error: 'No hay contraseña guardada para ese sistema' });
      const clave = await verClave(pool, x, { id: req.user.id, nombre: quien(req) });
      res.set('Cache-Control', 'no-store');
      res.json({ clave, clave_actualizada: x.clave_actualizada });
    } catch (err) { error500(res, err); }
  });

  // ── Revocación (baja de un agente) ──────────────────────────────────────
  // Los accesos que tiene o se le pidieron en CRM, CROCO y VOISO
  async function datosRevocacion(db, personaId) {
    const base = await datosCredenciales(db, personaId);
    const { rows: perfiles } = await db.query(
      `SELECT DISTINCT ON (sistema) id, sistema, usuario, extension, estado, revocado_en
         FROM persona_perfiles WHERE persona_id = $1 AND sistema = ANY($2)
        ORDER BY sistema, (estado <> 'revocado') DESC, id DESC`, [personaId, SISTEMAS_TICKET]);
    const pend = await seguimiento.pendientesDeBaja(db, personaId);
    return {
      agente: base.agente,
      sistemas: base.sistemas.map(x => ({ id: x.id, nombre: x.nombre, perfil: perfiles.find(pf => pf.sistema === x.id) || null })),
      // Lo que cierra el IT del edificio (para ver el avance completo)
      correos: pend.correos, equipos: pend.equipos,
    };
  }

  // POST /:id/revocar — { sistemas: ['crm','croco','voiso'], nota }
  // Marca esos accesos como revocados. Sin accesos vivos el ticket se cierra
  // solo; la baja queda definitiva cuando además no tiene correo ni equipos.
  r.post('/:id/revocar', async (req, res) => {
    if (!puedeCargarCredenciales(req)) return res.status(403).json({ error: 'Los accesos los revoca el encargado de credenciales' });
    const b = req.body || {};
    const client = await pool.connect();
    let personaId = null;
    try {
      const id = parseInt(req.params.id);
      const t = Number.isInteger(id) ? await cargarTicket(client, id, req) : null;
      if (!t || t.categoria !== 'revocacion') return res.status(404).json({ error: 'Ese ticket de revocación no existe' });
      if (t.estado === 'resuelto') return res.status(400).json({ error: 'Este ticket ya está cerrado' });
      const sistemas = (Array.isArray(b.sistemas) ? b.sistemas : []).filter(x => SISTEMAS_TICKET.includes(x));
      if (!sistemas.length) return res.status(400).json({ error: 'Marca al menos un sistema' });
      const nota = String(b.nota || '').trim().slice(0, 500);
      const usuario = { id: req.user.id, nombre: quien(req) };
      personaId = t.persona_id;
      await client.query('BEGIN');
      const { rows: hechos } = await client.query(
        `UPDATE persona_perfiles SET estado = 'revocado', revocado_en = CURRENT_DATE, updated_at = NOW()
          WHERE persona_id = $1 AND sistema = ANY($2) AND estado <> 'revocado' RETURNING sistema, usuario`, [t.persona_id, sistemas]);
      for (const h of hechos) {
        await registrarEvento(client, t.persona_id, { tipo: 'perfil', titulo: `Acceso a ${catAgente.nombreDe(catAgente.SISTEMAS, h.sistema)} revocado`,
          ant: h.usuario || '', nuevo: 'Revocado' }, usuario);
      }
      const { rows: [{ vivos }] } = await client.query(
        `SELECT COUNT(*)::int AS vivos FROM persona_perfiles WHERE persona_id = $1 AND sistema = ANY($2) AND estado <> 'revocado'`,
        [t.persona_id, SISTEMAS_TICKET]);
      const nombres = hechos.map(h => catAgente.nombreDe(catAgente.SISTEMAS, h.sistema)).join(', ') || 'nada nuevo';
      if (!vivos) {
        await client.query(
          `UPDATE tickets SET estado = 'resuelto', resultado = 'resuelto', estado_desde = NOW(), cerrado_en = NOW(), actualizado_en = NOW(),
                  asignado_id = COALESCE(asignado_id, $2) WHERE id = $1`, [id, req.user.id]);
        await evento(client, id, req, 'estado', t.estado, 'resuelto', [`Revocado: ${nombres}. No le quedan accesos.`, nota].filter(Boolean).join('\n'));
      } else {
        await client.query(`UPDATE tickets SET estado = CASE WHEN estado = 'abierto' THEN 'en_curso' ELSE estado END, estado_desde = CASE WHEN estado = 'abierto' THEN NOW() ELSE estado_desde END,
                                   actualizado_en = NOW(), asignado_id = COALESCE(asignado_id, $2) WHERE id = $1`, [id, req.user.id]);
        await evento(client, id, req, 'comentario', null, null, [`Revocado: ${nombres}. Faltan ${vivos}.`, nota].filter(Boolean).join('\n'));
      }
      if (!t.asignado_id) await evento(client, id, req, 'asignado', null, quien(req));
      await client.query('COMMIT');
      // ¿Con esto la baja ya quedó cerrada? (aviso a Telegram si sí)
      await seguimiento.revisar(pool, t.persona_id);
      res.json({ ...(await cargarTicket(pool, id, req)), revocacion: await datosRevocacion(pool, t.persona_id), completo: !vivos });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally {
      client.release();
    }
  });

  return r;
};

module.exports.init = init;
module.exports.ESTADOS = ESTADOS;
module.exports.PRIORIDADES = PRIORIDADES;
