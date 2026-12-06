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

const ESTADOS = { abierto: 'Abierto', en_curso: 'En curso', esperando: 'Esperando', resuelto: 'Resuelto' };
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
  // Migración de los tickets que todavía no tienen estado
  await q(`UPDATE tickets SET
             estado = CASE resultado WHEN 'escalado' THEN 'en_curso' WHEN 'seguimiento' THEN 'abierto' ELSE 'resuelto' END,
             asignado_id = CASE WHEN resultado = 'escalado' AND usuario_id IN (SELECT id FROM usuarios) THEN usuario_id ELSE asignado_id END,
             cerrado_en = CASE WHEN resultado IN ('escalado','seguimiento') THEN NULL ELSE created_at END,
             estado_desde = created_at,
             actualizado_en = created_at
           WHERE estado IS NULL`);
  await q(`ALTER TABLE tickets ALTER COLUMN estado SET DEFAULT 'abierto'`);
  await q(`ALTER TABLE tickets ALTER COLUMN estado SET NOT NULL`);
  await q(`ALTER TABLE tickets ALTER COLUMN estado_desde SET DEFAULT NOW()`);
  await q(`ALTER TABLE tickets ALTER COLUMN actualizado_en SET DEFAULT NOW()`);
  await q(`ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_estado_check`);
  await q(`ALTER TABLE tickets ADD CONSTRAINT tickets_estado_check CHECK (estado IN ('abierto','en_curso','esperando','resuelto'))`);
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
}

// `resultado` (columna vieja) sincronizado con el estado
const resultadoDe = (estado, anterior) => (estado === 'resuelto' ? 'resuelto' : anterior === 'escalado' ? 'escalado' : 'seguimiento');

const SELECT = `
  SELECT t.id, t.categoria, t.descripcion, t.nota, t.pasos, t.resultado, t.estado, t.prioridad, t.origen,
         t.created_at, t.estado_desde, t.cerrado_en, t.actualizado_en,
         t.usuario_id, t.usuario_nombre, t.asignado_id, u.nombre AS asignado_nombre,
         t.tipo_id, tt.nombre AS tipo_nombre,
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
  const quien = (req) => req.user.nombre || req.user.usuario;
  const puedeEditar = (req) => ['admin', 'it'].includes(req.user.rol);

  async function evento(db, ticketId, req, tipo, ant, nuevo, texto = '') {
    await db.query(
      `INSERT INTO ticket_eventos (ticket_id, tipo, valor_ant, valor_nuevo, texto, usuario_id, usuario_nombre)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [ticketId, tipo, ant ?? null, nuevo ?? null, String(texto || '').slice(0, 1000), req.user.id, quien(req)]);
  }

  // IT que puede atender un ticket de un edificio: it/admin activos, del
  // edificio o sin edificio fijo
  async function itValido(db, usuarioId, edificioId) {
    const { rows: [u] } = await db.query(
      `SELECT id, nombre FROM usuarios WHERE id = $1 AND activo AND rol IN ('it','admin')
          AND (edificio_id IS NULL OR $2::int IS NULL OR edificio_id = $2)`, [usuarioId, edificioId ?? null]);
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

  // Un ticket se abre por su id aunque se esté mirando otro edificio; solo
  // quien tiene edificio fijo queda limitado al suyo
  async function cargarTicket(db, id, req) {
    const params = [id];
    let cond = 'WHERE t.id = $1';
    if (req.user.edificio_id != null) { params.push(req.user.edificio_id); cond += ' AND t.edificio_id = $2'; }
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
                     WHERE tt.activo ORDER BY tt.orden, tt.id`),
        pool.query(`SELECT u.id, u.nombre, u.rol, u.edificio_id, e.nombre AS edificio
                      FROM usuarios u LEFT JOIN edificios e ON e.id = u.edificio_id
                     WHERE u.activo AND u.rol IN ('it','admin')
                       AND (u.edificio_id IS NULL OR $1::int IS NULL OR u.edificio_id = $1)
                     ORDER BY (u.rol = 'it') DESC, u.nombre`, [ed]),
      ]);
      res.json({ estados: ESTADOS, prioridades: PRIORIDADES, tipos, it, puede_editar: puedeEditar(req) });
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
      res.json({ tickets: rows.map(conCodigo), puede_editar: puedeEditar(req), ahora: new Date().toISOString() });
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
      res.json({ ...t, eventos, puede_editar: puedeEditar(req), ahora: new Date().toISOString() });
    } catch (err) { error500(res, err); }
  });

  // POST / — crear. modo 'registro' (ya hecho → Resuelto) o 'pedido' (→ Abierto)
  // { modo, tipo_id, persona_id?, equipo_id?, nota?, pasos?, prioridad?, asignado_id? }
  r.post('/', editor, async (req, res) => {
    const b = req.body || {};
    const modo = b.modo === 'pedido' ? 'pedido' : 'registro';
    const client = await pool.connect();
    try {
      const { rows: [tipo] } = await client.query('SELECT * FROM ticket_tipos WHERE id = $1 AND activo', [parseInt(b.tipo_id)]);
      if (!tipo) return res.status(400).json({ error: modo === 'pedido' ? 'Elige qué se necesita' : 'Elige qué hiciste' });
      const nota = String(b.nota || '').trim().slice(0, 500);
      const pasos = Array.isArray(b.pasos) ? b.pasos.map(x => String(x).slice(0, 200)).slice(0, 40) : [];
      if (modo === 'registro' && tipo.pide_nota && !nota) return res.status(400).json({ error: 'Esta acción necesita un detalle corto' });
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
      if (tipo.pide_equipo && !equipo && modo === 'registro') return res.status(400).json({ error: 'Esta acción necesita el equipo' });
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
      const descripcion = [tipo.nombre, etiqueta, equipo && (equipo.id_activo || equipo.numero_serie), equipo?.piso, nota].filter(Boolean).join(' · ');

      await client.query('BEGIN');
      const { rows: [t] } = await client.query(
        `INSERT INTO tickets (categoria, descripcion, usuario_id, usuario_nombre, edificio_id, tipo_id, persona_id, equipo_id,
                              resultado, pasos, nota, estado, prioridad, asignado_id, origen, estado_desde, cerrado_en, actualizado_en)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW(),$16,NOW()) RETURNING id`,
        [tipo.categoria, descripcion, req.user.id, quien(req), edificioId, tipo.id, persona?.id ?? null, equipo?.id ?? null,
         resultadoDe(estado), JSON.stringify(pasos), nota, estado, prioridad, asignado?.id ?? null, modo,
         estado === 'resuelto' ? new Date() : null]);
      await evento(client, t.id, req, 'creado', null, estado, nota);
      if (modo === 'pedido' && asignado) await evento(client, t.id, req, 'asignado', null, asignado.nombre);
      const actualizado = estado === 'resuelto' ? await aplicarEntrega(client, req, tipo, equipo?.id) : null;
      await client.query('COMMIT');
      const creado = await cargarTicket(pool, t.id, req);
      res.status(201).json({ ...creado, equipo_actualizado: actualizado });
      const { rows: [ed] } = await pool.query('SELECT nombre FROM edificios WHERE id = $1', [edificioId]);
      emitir('ticket_creado', {
        ticket_id: t.id, edificio_id: edificioId, edificio: ed?.nombre ?? null, tipo: tipo.nombre, agente: etiqueta,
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
  r.patch('/:id', editor, async (req, res) => {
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
          asignado = await itValido(client, parseInt(b.asignado_id), t.edificio_id);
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
        if (!ESTADOS[b.estado]) return res.status(400).json({ error: 'Estado inválido' });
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
      if (b.estado === 'resuelto') {
        const { rows: [tipo] } = await client.query('SELECT * FROM ticket_tipos WHERE id = $1', [t.tipo_id]);
        actualizado = await aplicarEntrega(client, req, tipo, t.equipo_id);
      }
      await client.query('COMMIT');
      res.json({ ...(await cargarTicket(pool, id, req)), equipo_actualizado: actualizado });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally {
      client.release();
    }
  });

  // POST /:id/comentarios — { texto }
  r.post('/:id/comentarios', editor, async (req, res) => {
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

  return r;
};

module.exports.init = init;
module.exports.ESTADOS = ESTADOS;
module.exports.PRIORIDADES = PRIORIDADES;
