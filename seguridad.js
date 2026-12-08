// ── Módulo de Seguridad ───────────────────────────────────────────────────────
// Gestión de riesgos, controles, activos, plan de acción y procedimientos de
// seguridad de la empresa. Alcance global por defecto (edificio_id NULL); el
// router entero requiere rol admin, montado en server.js con requireRol('admin').
//
// Todo lo repetible (categoría, frecuencia, responsable) se elige de un
// catálogo — no hay texto libre salvo en descripciones/notas. Un mismo
// riesgo/control/acción puede tener varios actores responsables a la vez
// (ej. "RRHH + IT"), por eso esas relaciones son tablas de unión y no una
// columna; actor_ids siempre reemplaza la lista completa en POST/PUT.
const express = require('express');

const NIVELES    = ['alto', 'medio', 'bajo'];
const EST_RIESGO = ['pendiente', 'en_curso', 'resuelto'];
const EST_CTRL   = ['implementado', 'parcial', 'no_implementado'];
const CLASIF     = ['interna', 'confidencial', 'restringida'];
const FASES      = ['ahora', '30_60', '60_90'];

module.exports = function seguridadRouter({ pool, error500 }) {
  const r = express.Router();

  // Reemplaza por completo los actores de una fila en una tabla de unión
  // (borra todos los que tenía y carga los nuevos), dentro de una transacción
  // ya abierta por el caller.
  async function setActores(client, tabla, columnaId, idValor, actorIds) {
    await client.query(`DELETE FROM ${tabla} WHERE ${columnaId} = $1`, [idValor]);
    for (const actorId of actorIds || []) {
      await client.query(`INSERT INTO ${tabla} (${columnaId}, actor_id) VALUES ($1,$2)`, [idValor, actorId]);
    }
  }

  async function setRelacion(client, tabla, columnaId, idValor, columnaOtro, otrosIds) {
    await client.query(`DELETE FROM ${tabla} WHERE ${columnaId} = $1`, [idValor]);
    for (const otroId of otrosIds || []) {
      await client.query(`INSERT INTO ${tabla} (${columnaId}, ${columnaOtro}) VALUES ($1,$2)`, [idValor, otroId]);
    }
  }

  const actoresAgg = (tabla, columnaId) => `
    COALESCE((
      SELECT json_agg(json_build_object('id', ac.id, 'tipo', ac.tipo, 'nombre', ac.nombre) ORDER BY ac.tipo, ac.nombre)
      FROM ${tabla} t JOIN seguridad_actores ac ON ac.id = t.actor_id
      WHERE t.${columnaId} = base.id
    ), '[]') AS actores`;

  // ── Catálogos (categorías, frecuencias, actores, edificios) ──────────────
  r.get('/catalogos', async (req, res) => {
    try {
      const [categorias, frecuencias, actores, edificios] = await Promise.all([
        pool.query('SELECT * FROM seguridad_categorias ORDER BY orden'),
        pool.query('SELECT * FROM seguridad_frecuencias ORDER BY orden'),
        pool.query('SELECT * FROM seguridad_actores ORDER BY tipo, nombre'),
        pool.query('SELECT id, nombre FROM edificios ORDER BY nombre'),
      ]);
      res.json({
        categorias: categorias.rows, frecuencias: frecuencias.rows,
        actores: actores.rows, edificios: edificios.rows,
      });
    } catch (err) { error500(res, err); }
  });

  r.post('/actores', async (req, res) => {
    try {
      const { tipo, nombre, descripcion } = req.body;
      if (!['area', 'automatizacion'].includes(tipo)) return res.status(400).json({ error: 'Tipo inválido' });
      if (!nombre?.trim()) return res.status(400).json({ error: 'El nombre es obligatorio' });
      const { rows } = await pool.query(
        `INSERT INTO seguridad_actores (tipo, nombre, descripcion) VALUES ($1,$2,$3) RETURNING *`,
        [tipo, nombre.trim(), descripcion || '']
      );
      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ error: 'Ya existe un actor con ese nombre y tipo' });
      error500(res, err);
    }
  });

  r.delete('/actores/:id', async (req, res) => {
    try {
      const { rows } = await pool.query('DELETE FROM seguridad_actores WHERE id = $1 RETURNING id', [req.params.id]);
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Riesgos ──────────────────────────────────────────────────────────────
  r.get('/riesgos', async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT base.*, ed.nombre AS edificio_nombre, ${actoresAgg('seguridad_riesgos_actores', 'riesgo_id')}
        FROM seguridad_riesgos base
        LEFT JOIN edificios ed ON ed.id = base.edificio_id
        ORDER BY base.id
      `);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/riesgos', async (req, res) => {
    const client = await pool.connect();
    try {
      const { id, titulo, nivel, accion, estado, edificio_id, actor_ids } = req.body;
      if (!id?.trim() || !titulo?.trim()) { client.release(); return res.status(400).json({ error: 'id y título son obligatorios' }); }
      if (!NIVELES.includes(nivel)) { client.release(); return res.status(400).json({ error: 'Nivel inválido' }); }
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO seguridad_riesgos (id, titulo, nivel, accion, estado, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [id.trim(), titulo.trim(), nivel, accion || '', EST_RIESGO.includes(estado) ? estado : 'pendiente', edificio_id || null]
      );
      await setActores(client, 'seguridad_riesgos_actores', 'riesgo_id', rows[0].id, actor_ids);
      await client.query('COMMIT');
      res.status(201).json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  r.put('/riesgos/:id', async (req, res) => {
    const client = await pool.connect();
    try {
      const { titulo, nivel, accion, estado, edificio_id, actor_ids } = req.body;
      if (nivel && !NIVELES.includes(nivel)) { client.release(); return res.status(400).json({ error: 'Nivel inválido' }); }
      if (estado && !EST_RIESGO.includes(estado)) { client.release(); return res.status(400).json({ error: 'Estado inválido' }); }
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE seguridad_riesgos SET
           titulo = COALESCE($2, titulo), nivel = COALESCE($3, nivel),
           accion = COALESCE($4, accion), estado = COALESCE($5, estado),
           edificio_id = CASE WHEN $7::boolean THEN edificio_id ELSE $6 END, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id, titulo, nivel, accion, estado, edificio_id, edificio_id === undefined]
      );
      if (!rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'No encontrado' }); }
      if (actor_ids !== undefined) await setActores(client, 'seguridad_riesgos_actores', 'riesgo_id', req.params.id, actor_ids);
      await client.query('COMMIT');
      res.json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  r.delete('/riesgos/:id', async (req, res) => {
    try {
      const { rows } = await pool.query('DELETE FROM seguridad_riesgos WHERE id = $1 RETURNING id', [req.params.id]);
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Controles ────────────────────────────────────────────────────────────
  r.get('/controles', async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT base.*, cat.nombre AS categoria_nombre, fr.nombre AS frecuencia_nombre,
               ed.nombre AS edificio_nombre, ${actoresAgg('seguridad_controles_actores', 'control_id')}
        FROM seguridad_controles base
        LEFT JOIN seguridad_categorias cat ON cat.id = base.categoria_id
        LEFT JOIN seguridad_frecuencias fr ON fr.id = base.frecuencia_id
        LEFT JOIN edificios ed ON ed.id = base.edificio_id
        ORDER BY base.id
      `);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/controles', async (req, res) => {
    const client = await pool.connect();
    try {
      const { id, nombre, categoria_id, frecuencia_id, estado, riesgo_relacionado, edificio_id, actor_ids } = req.body;
      if (!id?.trim() || !nombre?.trim() || !categoria_id) {
        client.release(); return res.status(400).json({ error: 'id, nombre y categoría son obligatorios' });
      }
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO seguridad_controles (id, nombre, categoria_id, frecuencia_id, estado, riesgo_relacionado, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [id.trim(), nombre.trim(), categoria_id, frecuencia_id || null,
         EST_CTRL.includes(estado) ? estado : 'no_implementado', riesgo_relacionado || null, edificio_id || null]
      );
      await setActores(client, 'seguridad_controles_actores', 'control_id', rows[0].id, actor_ids);
      await client.query('COMMIT');
      res.status(201).json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  r.put('/controles/:id', async (req, res) => {
    const client = await pool.connect();
    try {
      const { nombre, categoria_id, frecuencia_id, estado, riesgo_relacionado, edificio_id, actor_ids } = req.body;
      if (estado && !EST_CTRL.includes(estado)) { client.release(); return res.status(400).json({ error: 'Estado inválido' }); }
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE seguridad_controles SET
           nombre = COALESCE($2, nombre), categoria_id = COALESCE($3, categoria_id),
           frecuencia_id = CASE WHEN $8::boolean THEN frecuencia_id ELSE $4 END, estado = COALESCE($5, estado),
           riesgo_relacionado = CASE WHEN $9::boolean THEN riesgo_relacionado ELSE $6 END, edificio_id = CASE WHEN $10::boolean THEN edificio_id ELSE $7 END, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id, nombre, categoria_id, frecuencia_id, estado, riesgo_relacionado, edificio_id, frecuencia_id === undefined, riesgo_relacionado === undefined, edificio_id === undefined]
      );
      if (!rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'No encontrado' }); }
      if (actor_ids !== undefined) await setActores(client, 'seguridad_controles_actores', 'control_id', req.params.id, actor_ids);
      await client.query('COMMIT');
      res.json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  r.delete('/controles/:id', async (req, res) => {
    try {
      const { rows } = await pool.query('DELETE FROM seguridad_controles WHERE id = $1 RETURNING id', [req.params.id]);
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Activos ──────────────────────────────────────────────────────────────
  r.get('/activos', async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT base.*, ed.nombre AS edificio_nombre,
               CASE WHEN ac.id IS NULL THEN NULL ELSE json_build_object('id', ac.id, 'tipo', ac.tipo, 'nombre', ac.nombre) END AS dueno_actor
        FROM seguridad_activos base
        LEFT JOIN edificios ed ON ed.id = base.edificio_id
        LEFT JOIN seguridad_actores ac ON ac.id = base.dueno_actor_id
        ORDER BY base.id
      `);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/activos', async (req, res) => {
    try {
      const { id, nombre, tipo, ubicacion, dueno_actor_id, dueno_nota, clasificacion, edificio_id } = req.body;
      if (!id?.trim() || !nombre?.trim() || !tipo?.trim()) {
        return res.status(400).json({ error: 'id, nombre y tipo son obligatorios' });
      }
      if (!CLASIF.includes(clasificacion)) return res.status(400).json({ error: 'Clasificación inválida' });
      const { rows } = await pool.query(
        `INSERT INTO seguridad_activos (id, nombre, tipo, ubicacion, dueno_actor_id, dueno_nota, clasificacion, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [id.trim(), nombre.trim(), tipo.trim(), ubicacion || '', dueno_actor_id || null, dueno_nota || '', clasificacion, edificio_id || null]
      );
      res.status(201).json(rows[0]);
    } catch (err) { error500(res, err); }
  });

  r.put('/activos/:id', async (req, res) => {
    try {
      const { nombre, tipo, ubicacion, dueno_actor_id, dueno_nota, clasificacion, edificio_id } = req.body;
      if (clasificacion && !CLASIF.includes(clasificacion)) return res.status(400).json({ error: 'Clasificación inválida' });
      const { rows } = await pool.query(
        `UPDATE seguridad_activos SET
           nombre = COALESCE($2, nombre), tipo = COALESCE($3, tipo),
           ubicacion = COALESCE($4, ubicacion), dueno_actor_id = CASE WHEN $9::boolean THEN dueno_actor_id ELSE $5 END, dueno_nota = COALESCE($6, dueno_nota),
           clasificacion = COALESCE($7, clasificacion), edificio_id = CASE WHEN $10::boolean THEN edificio_id ELSE $8 END, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id, nombre, tipo, ubicacion, dueno_actor_id, dueno_nota, clasificacion, edificio_id, dueno_actor_id === undefined, edificio_id === undefined]
      );
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json(rows[0]);
    } catch (err) { error500(res, err); }
  });

  r.delete('/activos/:id', async (req, res) => {
    try {
      const { rows } = await pool.query('DELETE FROM seguridad_activos WHERE id = $1 RETURNING id', [req.params.id]);
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Plan de acción ───────────────────────────────────────────────────────
  r.get('/acciones', async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT base.*, ed.nombre AS edificio_nombre, ${actoresAgg('seguridad_acciones_actores', 'accion_id')},
          COALESCE((SELECT json_agg(riesgo_id ORDER BY riesgo_id) FROM seguridad_acciones_riesgos WHERE accion_id = base.id), '[]') AS riesgo_ids,
          COALESCE((SELECT json_agg(control_id ORDER BY control_id) FROM seguridad_acciones_controles WHERE accion_id = base.id), '[]') AS control_ids
        FROM seguridad_acciones base
        LEFT JOIN edificios ed ON ed.id = base.edificio_id
        ORDER BY base.fase, base.orden
      `);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/acciones', async (req, res) => {
    const client = await pool.connect();
    try {
      const { descripcion, nota_referencia, fase, orden, edificio_id, actor_ids, riesgo_ids, control_ids } = req.body;
      if (!descripcion?.trim()) { client.release(); return res.status(400).json({ error: 'La descripción es obligatoria' }); }
      if (!FASES.includes(fase)) { client.release(); return res.status(400).json({ error: 'Fase inválida' }); }
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO seguridad_acciones (descripcion, nota_referencia, fase, orden, edificio_id)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [descripcion.trim(), nota_referencia || '', fase, Number.isInteger(orden) ? orden : 0, edificio_id || null]
      );
      await setActores(client, 'seguridad_acciones_actores', 'accion_id', rows[0].id, actor_ids);
      await setRelacion(client, 'seguridad_acciones_riesgos', 'accion_id', rows[0].id, 'riesgo_id', riesgo_ids);
      await setRelacion(client, 'seguridad_acciones_controles', 'accion_id', rows[0].id, 'control_id', control_ids);
      await client.query('COMMIT');
      res.status(201).json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  r.put('/acciones/:id', async (req, res) => {
    const client = await pool.connect();
    try {
      const { descripcion, nota_referencia, fase, completado, orden, edificio_id, actor_ids, riesgo_ids, control_ids } = req.body;
      if (fase && !FASES.includes(fase)) { client.release(); return res.status(400).json({ error: 'Fase inválida' }); }
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE seguridad_acciones SET
           descripcion = COALESCE($2, descripcion), nota_referencia = COALESCE($3, nota_referencia),
           fase = COALESCE($4, fase), completado = COALESCE($5, completado),
           orden = COALESCE($6, orden), edificio_id = CASE WHEN $8::boolean THEN edificio_id ELSE $7 END
         WHERE id = $1 RETURNING *`,
        [req.params.id, descripcion, nota_referencia, fase, completado, orden, edificio_id, edificio_id === undefined]
      );
      if (!rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'No encontrado' }); }
      if (actor_ids !== undefined) await setActores(client, 'seguridad_acciones_actores', 'accion_id', req.params.id, actor_ids);
      if (riesgo_ids !== undefined) await setRelacion(client, 'seguridad_acciones_riesgos', 'accion_id', req.params.id, 'riesgo_id', riesgo_ids);
      if (control_ids !== undefined) await setRelacion(client, 'seguridad_acciones_controles', 'accion_id', req.params.id, 'control_id', control_ids);
      await client.query('COMMIT');
      res.json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  r.delete('/acciones/:id', async (req, res) => {
    try {
      const { rows } = await pool.query('DELETE FROM seguridad_acciones WHERE id = $1 RETURNING id', [req.params.id]);
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Procedimientos (referencia, solo lectura) ───────────────────────────
  r.get('/procedimientos', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM seguridad_procedimientos ORDER BY orden, id');
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  // ── SGSI: documentos (políticas, procesos, procedimientos) ───────────────
  const TIPOS_DOC   = ['politica', 'proceso', 'procedimiento'];
  const ESTADOS_DOC = ['borrador', 'revision', 'aprobado'];
  const datosDoc = (b) => {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) return { error: 'El título es obligatorio' };
    if (!TIPOS_DOC.includes(b.tipo)) return { error: 'Tipo inválido' };
    if (!ESTADOS_DOC.includes(b.estado)) return { error: 'Estado inválido' };
    return { v: [titulo, String(b.contenido || ''), b.tipo, String(b.codigo || '').trim(), b.estado,
      String(b.version || '1.0').trim(), String(b.objetivo || '').trim(),
      b.responsable_rol_id ? Number(b.responsable_rol_id) : null, b.padre_id ? Number(b.padre_id) : null] };
  };
  r.post('/procedimientos', async (req, res) => {
    const d = datosDoc(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    try {
      const { rows } = await pool.query(
        `INSERT INTO seguridad_procedimientos (titulo, contenido, tipo, codigo, estado, version, objetivo, responsable_rol_id, padre_id, orden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, (SELECT COALESCE(MAX(orden),0)+1 FROM seguridad_procedimientos)) RETURNING *`, d.v);
      res.status(201).json(rows[0]);
    } catch (err) { error500(res, err); }
  });
  r.put('/procedimientos/:id', async (req, res) => {
    const d = datosDoc(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    if (Number(req.body.padre_id) === Number(req.params.id)) return res.status(400).json({ error: 'Un documento no puede depender de sí mismo' });
    try {
      const { rows } = await pool.query(
        `UPDATE seguridad_procedimientos SET titulo=$1, contenido=$2, tipo=$3, codigo=$4, estado=$5, version=$6, objetivo=$7,
           responsable_rol_id=$8, padre_id=$9, updated_at=NOW() WHERE id=$10 RETURNING *`,
        [...d.v, req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'No existe' });
      res.json(rows[0]);
    } catch (err) { error500(res, err); }
  });
  r.delete('/procedimientos/:id', async (req, res) => {
    try {
      await pool.query('DELETE FROM seguridad_procedimientos WHERE id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── SGSI: estructura funcional (roles) ───────────────────────────────────
  const SENSIB = ['', 'critica', 'alta', 'media', 'baja'];
  // Áreas de la empresa a las que pertenece cada rol ('' = sin área)
  const AREAS = ['', 'Dirección', 'Operaciones', 'Correos', 'CRM', 'Telefonía', 'Infraestructura / IT', 'Seguridad'];
  const datosRol = (b) => {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) return { error: 'El nombre del rol es obligatorio' };
    if (!SENSIB.includes(b.sensibilidad || '')) return { error: 'Sensibilidad inválida' };
    if (!AREAS.includes(b.area || '')) return { error: 'Área inválida' };
    const reporta = Array.isArray(b.reporta_a) ? b.reporta_a.map(Number).filter(Number.isInteger) : [];
    const t = (k) => String(b[k] || '').trim();
    return { v: [nombre, t('mision'), t('funciones'), reporta, t('informacion'), t('accesos'), b.sensibilidad || '', t('nota'), !!b.nuevo, b.area || '', t('titulares')] };
  };
  r.get('/sgsi/areas', (req, res) => res.json(AREAS.filter(Boolean)));
  r.get('/sgsi/roles', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM sgsi_roles ORDER BY orden, id');
      res.json(rows);
    } catch (err) { error500(res, err); }
  });
  r.post('/sgsi/roles', async (req, res) => {
    const d = datosRol(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    try {
      const { rows } = await pool.query(
        `INSERT INTO sgsi_roles (nombre, mision, funciones, reporta_a, informacion, accesos, sensibilidad, nota, nuevo, area, titulares, orden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, (SELECT COALESCE(MAX(orden),0)+1 FROM sgsi_roles)) RETURNING *`, d.v);
      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === '23505') return res.status(400).json({ error: 'Ya existe un rol con ese nombre' });
      error500(res, err);
    }
  });
  r.put('/sgsi/roles/:id', async (req, res) => {
    const d = datosRol(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    if (d.v[3].includes(Number(req.params.id))) return res.status(400).json({ error: 'Un rol no puede reportarse a sí mismo' });
    try {
      const { rows } = await pool.query(
        `UPDATE sgsi_roles SET nombre=$1, mision=$2, funciones=$3, reporta_a=$4, informacion=$5, accesos=$6, sensibilidad=$7,
           nota=$8, nuevo=$9, area=$10, titulares=$11, updated_at=NOW() WHERE id=$12 RETURNING *`,
        [...d.v, req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'No existe' });
      res.json(rows[0]);
    } catch (err) {
      if (err.code === '23505') return res.status(400).json({ error: 'Ya existe un rol con ese nombre' });
      error500(res, err);
    }
  });
  r.delete('/sgsi/roles/:id', async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE sgsi_roles SET reporta_a = array_remove(reporta_a, $1::int)', [req.params.id]);
      await client.query('DELETE FROM sgsi_roles WHERE id = $1', [req.params.id]);
      await client.query('COMMIT');
      res.json({ ok: true });
    } catch (err) { await client.query('ROLLBACK'); error500(res, err); }
    finally { client.release(); }
  });

  return r;
};
