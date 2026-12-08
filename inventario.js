// ── Inventario por ciclo de vida (rediseño, ver docs/DISENO_UX.md §3 y §5) ──
// Un equipo pasa por Bodega → Asignado → Reparación → Baja. Cada paso es una
// acción con su propio endpoint (no un PUT de todos los campos), que deja
// constancia en historial_equipos y, si hay un agente de por medio, en la
// línea de tiempo de su ficha (persona_eventos).
//
// Los accesorios (audífonos, monitores, celulares) salen del stock del
// edificio (accesorios_stock) y quedan entregados a un agente como parte de
// su kit del puesto (persona_accesorios, creada aquí).
//
// Permisos: admin e IT ejecutan acciones; observador solo lee. Un usuario con
// edificio fijo (IT o un observador de un edificio) solo ve y toca lo suyo.
const express = require('express');
const personasReg = require('./personas');
const { registrarEvento, SIN_RECURSOS } = require('./fichaAgente');
const { emitir } = require('./eventos');

const BODEGA = 'BODEGA';
const txt = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const fechaValida = (f) => (/^\d{4}-\d{2}-\d{2}$/.test(String(f || '')) ? String(f) : null);
const quien = (req) => req.user.nombre || req.user.usuario;
const usuarioDe = (req) => ({ id: req.user.id, nombre: quien(req) });
const etiqueta = (eq) => eq.id_activo || eq.numero_serie || `Equipo #${eq.id}`;

class ErrorInv extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

async function init(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS persona_accesorios (
      id             SERIAL PRIMARY KEY,
      persona_id     INTEGER NOT NULL REFERENCES correo_personas(id) ON DELETE CASCADE,
      edificio_id    INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
      stock_id       INTEGER REFERENCES accesorios_stock(id) ON DELETE SET NULL,
      categoria      TEXT NOT NULL,
      modelo         TEXT NOT NULL,
      atributo       TEXT,
      nota           TEXT NOT NULL DEFAULT '',
      desde          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      hasta          TIMESTAMPTZ,
      usuario_nombre TEXT
    )`);
  await pool.query('CREATE INDEX IF NOT EXISTS persona_accesorios_persona_idx ON persona_accesorios (persona_id) WHERE hasta IS NULL');
}

module.exports = function inventarioRouter({ pool, error500, requireRol, scopeEdificio }) {
  // Aviso a Telegram de entregas y devoluciones (después de confirmar)
  async function avisar(evento, { persona_id, edificio_id, ...extra }, req) {
    try {
      let p = null;
      if (persona_id) {
        ({ rows: [p] } = await pool.query(
          `SELECT p.id, p.nombre, p.piso, p.equipo AS mesa, o.edificio_id, e.nombre AS edificio
             FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
            WHERE p.id = $1`, [persona_id]));
      }
      const edId = p?.edificio_id ?? edificio_id ?? null;
      const ed = p?.edificio ?? (edId ? (await pool.query('SELECT nombre FROM edificios WHERE id = $1', [edId])).rows[0]?.nombre : null);
      emitir(evento, { ...extra, edificio_id: edId, edificio: ed, nombre: p?.nombre, codigo: p ? personasReg.codigoAgente(p.id) : null,
        piso: p?.piso, mesa: p?.mesa, usuario: quien(req) });
    } catch (err) { console.error('[inventario] aviso', evento, err.message); }
  }

  const listo = require('./database').initPromise.then(() => init(pool)).catch(e => console.error('inventario.init', e));
  const r = express.Router();
  r.use((req, res, next) => { listo.then(() => next()); });
  const editar = requireRol('admin', 'it');

  // Un registro puntual (una ficha) solo se limita por el edificio fijo del
  // usuario: el edificio en foco de un admin no debe esconder un enlace directo.
  const fijo = (req) => (req.user.edificio_id != null ? req.user.edificio_id : null);
  const puedeVer = (req, edificioId) => fijo(req) == null || fijo(req) === edificioId;

  const manejar = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (err) {
      if (err instanceof ErrorInv || err.status === 400) return res.status(err.status).json({ error: err.message });
      error500(res, err);
    }
  };

  // Transacción: fn(client) y COMMIT, o ROLLBACK si falla
  async function enTx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { client.release(); }
  }

  async function equipoActivo(db, req) {
    const { rows: [eq] } = await db.query('SELECT * FROM equipos WHERE id = $1 AND eliminado_en IS NULL FOR UPDATE', [parseInt(req.params.id)]);
    if (!eq || !puedeVer(req, eq.edificio_id)) throw new ErrorInv(404, 'El equipo no existe o ya fue dado de baja');
    return eq;
  }

  const hist = (db, eq, req, campo, ant, nuevo, nota = '') => db.query(
    `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, nota, edificio_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [eq.id, etiqueta(eq), req.user.id, quien(req), campo, String(ant ?? ''), String(nuevo ?? ''), nota || null, eq.edificio_id]);

  // Cambia campos del equipo y deja una línea de historial por cada uno que cambió
  async function cambiar(db, eq, req, cambios, nota) {
    const claves = Object.keys(cambios).filter(k => String(eq[k] ?? '') !== String(cambios[k] ?? ''));
    if (!claves.length) return;
    await db.query(`UPDATE equipos SET ${claves.map((k, i) => `${k} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${claves.length + 1}`,
      [...claves.map(k => cambios[k]), eq.id]);
    for (const k of claves) {
      if (k === 'persona_id') continue; // queda reflejado en "responsable"
      await hist(db, eq, req, k, eq[k], cambios[k], nota);
    }
  }

  // ¿El catálogo de pisos del edificio tiene ese piso? Devuelve la escritura del catálogo
  async function pisoDelCatalogo(db, edificioId, piso) {
    if (!piso || edificioId == null) return null;
    const { rows: [c] } = await db.query(
      `SELECT valor FROM catalogos WHERE tipo = 'piso' AND padre = $1 AND UPPER(TRIM(valor)) = UPPER(TRIM($2)) LIMIT 1`,
      [String(edificioId), piso]);
    return c?.valor ?? null;
  }

  const SELECT_EQUIPO = `
    SELECT q.id, q.id_activo, q.id_activo_anterior, q.tipo, q.marca_modelo, q.numero_serie, q.estado, q.piso, q.edificio_id,
           e.nombre AS edificio, e.sigla, q.responsable, q.persona_id, q.ram, q.procesador, q.disco_duro, q.so, q.team, q.eliminado_en,
           q.cargador, q.audifonos, q.mouse, q.monitor, q.adaptador_tplink, q.estuche,
           p.nombre AS agente, p.estado AS agente_estado, p.jerarquia AS agente_jerarquia,
           NULLIF(TRIM(p.equipo), '') AS agente_mesa, NULLIF(TRIM(p.piso), '') AS agente_piso,
           COALESCE(h.created_at, q.created_at) AS estado_desde, h.nota AS estado_nota,
           FLOOR(EXTRACT(EPOCH FROM (NOW() - COALESCE(h.created_at, q.created_at))) / 86400)::int AS dias_estado
      FROM equipos q
      LEFT JOIN edificios e ON e.id = q.edificio_id
      LEFT JOIN correo_personas p ON p.id = q.persona_id
      LEFT JOIN LATERAL (SELECT created_at, nota FROM historial_equipos
                          WHERE equipo_id = q.id AND campo = 'estado' AND valor_nuevo = q.estado
                          ORDER BY created_at DESC LIMIT 1) h ON true`;

  // GET /equipos — todo el inventario activo del edificio en foco (o de todos)
  r.get('/equipos', manejar(async (req, res) => {
    const scope = scopeEdificio(req);
    const { rows } = await pool.query(
      `${SELECT_EQUIPO} WHERE q.eliminado_en IS NULL ${scope != null ? 'AND q.edificio_id = $1' : ''}
        ORDER BY q.id_activo NULLS LAST, q.id`, scope != null ? [scope] : []);
    res.json(rows.map(x => ({ ...x, codigo_agente: personasReg.codigoAgente(x.persona_id) })));
  }));

  // GET /equipos/:id — la ficha del equipo (también si está de baja)
  r.get('/equipos/:id', manejar(async (req, res) => {
    const id = parseInt(req.params.id);
    const { rows: [eq] } = await pool.query(`${SELECT_EQUIPO} WHERE q.id = $1`, [id]);
    if (!eq || !puedeVer(req, eq.edificio_id)) throw new ErrorInv(404, 'El equipo no existe');
    const { rows: [completo] } = await pool.query('SELECT * FROM equipos WHERE id = $1', [id]);
    const [{ rows: historial }, { rows: [baja] }, bodega] = await Promise.all([
      pool.query('SELECT * FROM historial_equipos WHERE equipo_id = $1 ORDER BY created_at DESC, id DESC', [id]),
      pool.query('SELECT * FROM bajas WHERE equipo_id = $1 ORDER BY id DESC LIMIT 1', [id]),
      pisoDelCatalogo(pool, eq.edificio_id, BODEGA),
    ]);
    // Un equipo eliminado que no está en bajas está en la papelera
    const ciclo = baja && eq.eliminado_en ? 'baja' : eq.eliminado_en ? 'papelera'
      : eq.estado === 'En revisión' ? 'reparacion' : (eq.persona_id || eq.estado === 'En uso') ? 'asignado' : 'bodega';
    res.json({
      ...completo, ...eq, codigo_agente: personasReg.codigoAgente(eq.persona_id),
      ciclo, baja: baja || null, historial, tiene_bodega: !!bodega,
    });
  }));

  // POST /equipos/:id/asignar { persona_id, nota }
  r.post('/equipos/:id/asignar', editar, manejar(async (req, res) => {
    const out = await enTx(async (db) => {
      const eq = await equipoActivo(db, req);
      if (eq.estado === 'En revisión') throw new ErrorInv(400, 'El equipo está en reparación: primero registra el resultado');
      if (!req.body.persona_id) throw new ErrorInv(400, 'Elige al agente');
      const agente = await personasReg.agenteElegido(db, req.body.persona_id);
      if (eq.persona_id === agente.persona.id) throw new ErrorInv(400, `El equipo ya está asignado a ${agente.persona.nombre}`);
      const nota = txt(req.body.nota);
      const { rows: [p] } = await db.query('SELECT piso FROM correo_personas WHERE id = $1', [agente.persona.id]);
      // Sale de bodega al piso del agente, si ese piso existe en el edificio
      const piso = (!eq.piso || eq.piso === BODEGA) ? (await pisoDelCatalogo(db, eq.edificio_id, p?.piso)) || eq.piso : eq.piso;
      const anterior = eq.persona_id;
      await cambiar(db, eq, req, { persona_id: agente.persona.id, responsable: agente.responsable, estado: 'En uso', piso }, nota);
      if (anterior) {
        await registrarEvento(db, anterior, { tipo: 'nota', titulo: `Se le retiró el equipo ${etiqueta(eq)}`, nuevo: `Reasignado a ${agente.persona.nombre}`, nota }, usuarioDe(req));
      }
      await registrarEvento(db, agente.persona.id, { tipo: 'nota', titulo: `Se le asignó el equipo ${etiqueta(eq)}`, nuevo: eq.marca_modelo || '', nota }, usuarioDe(req));
      return { ok: true, agente: agente.persona.nombre, aviso: { persona_id: agente.persona.id, edificio_id: eq.edificio_id, equipo: `${etiqueta(eq)}${eq.marca_modelo ? ` · ${eq.marca_modelo}` : ''}` } };
    });
    const { aviso, ...resto } = out;
    res.json(resto);
    avisar('equipo_asignado', aviso, req);
  }));

  // POST /equipos/:id/devolver { nota, a_bodega = true }
  r.post('/equipos/:id/devolver', editar, manejar(async (req, res) => {
    const out = await enTx(async (db) => {
      const eq = await equipoActivo(db, req);
      if (!eq.persona_id && !txt(eq.responsable) && eq.estado !== 'En uso') throw new ErrorInv(400, 'El equipo no está asignado a nadie');
      const nota = txt(req.body.nota);
      const bodega = req.body.a_bodega === false ? null : await pisoDelCatalogo(db, eq.edificio_id, BODEGA);
      const enReparacion = eq.estado === 'En revisión';
      await cambiar(db, eq, req, { persona_id: null, responsable: '', estado: enReparacion ? eq.estado : 'Disponible', piso: bodega || eq.piso }, nota);
      if (eq.persona_id) {
        await registrarEvento(db, eq.persona_id, { tipo: 'nota', titulo: `Devolvió el equipo ${etiqueta(eq)}`, nuevo: bodega ? 'A bodega' : 'Disponible', nota }, usuarioDe(req));
      }
      return { ok: true, bodega: !!bodega, aviso: { persona_id: eq.persona_id, edificio_id: eq.edificio_id, equipo: `${etiqueta(eq)}${eq.marca_modelo ? ` · ${eq.marca_modelo}` : ''}`,
        destino: enReparacion ? 'En reparación' : bodega ? 'En bodega, disponible' : 'Disponible' } };
    });
    const { aviso, ...resto } = out;
    res.json(resto);
    avisar('equipo_devuelto', aviso, req);
  }));

  // POST /equipos/:id/reparacion { motivo, nota, quitar_agente }
  r.post('/equipos/:id/reparacion', editar, manejar(async (req, res) => {
    const out = await enTx(async (db) => {
      const eq = await equipoActivo(db, req);
      if (eq.estado === 'En revisión') throw new ErrorInv(400, 'El equipo ya está en reparación');
      const motivo = txt(req.body.motivo, 120);
      if (!motivo) throw new ErrorInv(400, 'Elige el motivo de la reparación');
      const nota = [motivo, txt(req.body.nota)].filter(Boolean).join(' · ');
      const cambios = { estado: 'En revisión' };
      if (req.body.quitar_agente && (eq.persona_id || txt(eq.responsable))) Object.assign(cambios, { persona_id: null, responsable: '' });
      await cambiar(db, eq, req, cambios, nota);
      if (eq.persona_id) {
        await registrarEvento(db, eq.persona_id, { tipo: 'nota', titulo: `Su equipo ${etiqueta(eq)} fue a reparación`, nuevo: cambios.persona_id === null ? 'Se le retiró' : 'Sigue asignado', nota }, usuarioDe(req));
      }
      return { ok: true };
    });
    res.json(out);
  }));

  // POST /equipos/:id/resultado { resultado: 'reparado', nota } — vuelve a su
  // agente (si lo tiene) o queda disponible. "Sin reparación" es /baja.
  r.post('/equipos/:id/resultado', editar, manejar(async (req, res) => {
    const out = await enTx(async (db) => {
      const eq = await equipoActivo(db, req);
      if (eq.estado !== 'En revisión') throw new ErrorInv(400, 'El equipo no está en reparación');
      if (req.body.resultado !== 'reparado') throw new ErrorInv(400, 'Resultado inválido');
      const nota = ['Reparado', txt(req.body.nota)].filter(Boolean).join(' · ');
      const conAgente = !!(eq.persona_id || txt(eq.responsable));
      const piso = conAgente ? eq.piso : (await pisoDelCatalogo(db, eq.edificio_id, BODEGA)) || eq.piso;
      await cambiar(db, eq, req, { estado: conAgente ? 'En uso' : 'Disponible', piso }, nota);
      if (eq.persona_id) {
        await registrarEvento(db, eq.persona_id, { tipo: 'nota', titulo: `Su equipo ${etiqueta(eq)} volvió de reparación`, nota }, usuarioDe(req));
      }
      return { ok: true, estado: conAgente ? 'En uso' : 'Disponible' };
    });
    res.json(out);
  }));

  // POST /equipos/:id/baja { motivo, nota, fecha } — queda registrado en
  // bajas (lo que antes era el módulo Bajas) y sale del inventario activo.
  r.post('/equipos/:id/baja', editar, manejar(async (req, res) => {
    const out = await enTx(async (db) => {
      const eq = await equipoActivo(db, req);
      const motivo = txt(req.body.motivo, 120);
      if (!motivo) throw new ErrorInv(400, 'Elige el motivo de la baja');
      const nota = txt(req.body.nota);
      const fecha = fechaValida(req.body.fecha);
      const { rows: [b] } = await db.query(
        `INSERT INTO bajas (edificio_id, fecha, categoria, descripcion, numero_serie, cantidad, motivo, equipo_id, usuario_id, usuario_nombre)
         VALUES ($1, COALESCE($2::date, CURRENT_DATE), 'laptop', $3, $4, 1, $5, $6, $7, $8) RETURNING id`,
        [eq.edificio_id, fecha, [eq.id_activo, eq.marca_modelo].filter(Boolean).join(' · ') || 'Equipo', eq.numero_serie || '',
         [motivo, nota].filter(Boolean).join(' · '), eq.id, req.user.id, quien(req)]);
      await db.query('UPDATE equipos SET eliminado_en = NOW() WHERE id = $1', [eq.id]);
      await hist(db, eq, req, 'baja', eq.estado, 'Dado de baja', [motivo, nota].filter(Boolean).join(' · '));
      if (eq.persona_id) {
        await registrarEvento(db, eq.persona_id, { tipo: 'nota', titulo: `Su equipo ${etiqueta(eq)} fue dado de baja`, nuevo: motivo, nota }, usuarioDe(req));
      }
      return { ok: true, baja_id: b.id };
    });
    res.json(out);
  }));

  // ── Kit del puesto del agente ──────────────────────────────────────────────
  async function agenteDe(db, req, id) {
    const { rows: [p] } = await db.query(
      `SELECT p.id, p.nombre, p.estado, o.edificio_id FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id WHERE p.id = $1`, [id]);
    if (!p) throw new ErrorInv(404, 'El agente no existe');
    return p;
  }

  // GET /agente/:id — equipos y accesorios del agente + stock para entregarle
  r.get('/agente/:id', manejar(async (req, res) => {
    const id = parseInt(req.params.id);
    const p = await agenteDe(pool, req, id);
    const scope = fijo(req);
    const { rows: equipos } = await pool.query(
      `${SELECT_EQUIPO} WHERE q.persona_id = $1 AND q.eliminado_en IS NULL ${scope != null ? 'AND q.edificio_id = $2' : ''} ORDER BY q.id_activo`,
      scope != null ? [id, scope] : [id]);
    const { rows: accesorios } = await pool.query(
      `SELECT a.*, e.nombre AS edificio FROM persona_accesorios a LEFT JOIN edificios e ON e.id = a.edificio_id
        WHERE a.persona_id = $1 AND a.hasta IS NULL ${scope != null ? 'AND a.edificio_id = $2' : ''} ORDER BY a.categoria, a.desde`,
      scope != null ? [id, scope] : [id]);
    // Stock del que se le puede entregar: el de su edificio (o el del IT)
    const edStock = scope ?? p.edificio_id ?? equipos[0]?.edificio_id ?? null;
    const { rows: stock } = edStock == null ? { rows: [] } : await pool.query(
      `SELECT id, categoria, modelo, atributo, cantidad, edificio_id FROM accesorios_stock WHERE edificio_id = $1 AND cantidad > 0 ORDER BY categoria, modelo`, [edStock]);
    res.json({ agente: { ...p, codigo: personasReg.codigoAgente(p.id) }, equipos, accesorios, stock });
  }));

  // POST /agente/:id/accesorios { stock_id, nota } — entrega un accesorio del stock
  r.post('/agente/:id/accesorios', editar, manejar(async (req, res) => {
    const out = await enTx(async (db) => {
      const p = await agenteDe(db, req, parseInt(req.params.id));
      if (SIN_RECURSOS.includes(p.estado)) throw new ErrorInv(400, `${p.nombre} todavía no fue tomado: no se le entregan accesorios`);
      const { rows: [s] } = await db.query('SELECT * FROM accesorios_stock WHERE id = $1 FOR UPDATE', [parseInt(req.body.stock_id)]);
      if (!s || !puedeVer(req, s.edificio_id)) throw new ErrorInv(404, 'Ese accesorio no está en el stock');
      if (s.cantidad < 1) throw new ErrorInv(400, `No queda stock de ${s.modelo}`);
      const nota = txt(req.body.nota);
      await db.query('UPDATE accesorios_stock SET cantidad = cantidad - 1 WHERE id = $1', [s.id]);
      const { rows: [a] } = await db.query(
        `INSERT INTO persona_accesorios (persona_id, edificio_id, stock_id, categoria, modelo, atributo, nota, usuario_nombre)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [p.id, s.edificio_id, s.id, s.categoria, s.modelo, s.atributo, nota, quien(req)]);
      await registrarEvento(db, p.id, { tipo: 'nota', titulo: `Se le entregó ${s.modelo} (${s.categoria})`, nuevo: 'Del stock del edificio', nota }, usuarioDe(req));
      return { ok: true, id: a.id, aviso: { persona_id: p.id, edificio_id: s.edificio_id, accesorio: `${s.modelo} (${s.categoria})` } };
    });
    const { aviso, ...resto } = out;
    res.status(201).json(resto);
    avisar('equipo_asignado', aviso, req);
  }));

  // POST /accesorios/:aid/devolver { a_stock = true, nota } — el agente lo
  // devuelve; vuelve al stock salvo que venga dañado (a_stock: false).
  r.post('/accesorios/:aid/devolver', editar, manejar(async (req, res) => {
    const out = await enTx(async (db) => {
      const { rows: [a] } = await db.query('SELECT * FROM persona_accesorios WHERE id = $1 AND hasta IS NULL FOR UPDATE', [parseInt(req.params.aid)]);
      if (!a || !puedeVer(req, a.edificio_id)) throw new ErrorInv(404, 'Ese accesorio ya no está entregado');
      const nota = txt(req.body.nota);
      const aStock = req.body.a_stock !== false && a.stock_id != null;
      await db.query(`UPDATE persona_accesorios SET hasta = NOW(), nota = CONCAT_WS(' · ', NULLIF(nota, ''), NULLIF($2::text, '')) WHERE id = $1`, [a.id, nota]);
      if (aStock) await db.query('UPDATE accesorios_stock SET cantidad = cantidad + 1 WHERE id = $1', [a.stock_id]);
      await registrarEvento(db, a.persona_id, { tipo: 'nota', titulo: `Devolvió ${a.modelo} (${a.categoria})`, nuevo: aStock ? 'Vuelve al stock' : 'No vuelve al stock', nota }, usuarioDe(req));
      return { ok: true, a_stock: aStock, aviso: { persona_id: a.persona_id, edificio_id: a.edificio_id, accesorio: `${a.modelo} (${a.categoria})`, destino: aStock ? 'Vuelve al stock' : 'No vuelve al stock' } };
    });
    const { aviso, ...resto } = out;
    res.json(resto);
    avisar('equipo_devuelto', aviso, req);
  }));

  // GET /accesorios-entregados — accesorios en manos de agentes (vista Stock)
  r.get('/accesorios-entregados', manejar(async (req, res) => {
    const scope = scopeEdificio(req);
    const { rows } = await pool.query(
      `SELECT a.id, a.persona_id, p.nombre AS agente, a.categoria, a.modelo, a.atributo, a.desde, a.edificio_id, e.nombre AS edificio
         FROM persona_accesorios a JOIN correo_personas p ON p.id = a.persona_id LEFT JOIN edificios e ON e.id = a.edificio_id
        WHERE a.hasta IS NULL ${scope != null ? 'AND a.edificio_id = $1' : ''} ORDER BY a.categoria, a.modelo, p.nombre`,
      scope != null ? [scope] : []);
    res.json(rows.map(x => ({ ...x, codigo_agente: personasReg.codigoAgente(x.persona_id) })));
  }));

  return r;
};
