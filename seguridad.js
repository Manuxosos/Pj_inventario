// ── Módulo de Seguridad ───────────────────────────────────────────────────────
// Gestión de riesgos, controles, activos, plan de acción y procedimientos de
// seguridad de la empresa. Alcance global (sin edificio_id): el router entero
// requiere rol admin, montado en server.js con requireRol('admin').
const express = require('express');

const NIVELES    = ['alto', 'medio', 'bajo'];
const EST_RIESGO = ['pendiente', 'en_curso', 'resuelto'];
const EST_CTRL   = ['implementado', 'parcial', 'no_implementado'];
const CLASIF     = ['interna', 'confidencial', 'restringida'];
const FASES      = ['ahora', '30_60', '60_90'];

module.exports = function seguridadRouter({ pool, error500 }) {
  const r = express.Router();

  // ── Riesgos ──────────────────────────────────────────────────────────────
  r.get('/riesgos', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM seguridad_riesgos ORDER BY id');
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/riesgos', async (req, res) => {
    try {
      const { id, titulo, nivel, accion, responsable, estado } = req.body;
      if (!id?.trim() || !titulo?.trim()) return res.status(400).json({ error: 'id y título son obligatorios' });
      if (!NIVELES.includes(nivel)) return res.status(400).json({ error: 'Nivel inválido' });
      const { rows } = await pool.query(
        `INSERT INTO seguridad_riesgos (id, titulo, nivel, accion, responsable, estado)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [id.trim(), titulo.trim(), nivel, accion || '', responsable || '', EST_RIESGO.includes(estado) ? estado : 'pendiente']
      );
      res.status(201).json(rows[0]);
    } catch (err) { error500(res, err); }
  });

  r.put('/riesgos/:id', async (req, res) => {
    try {
      const { titulo, nivel, accion, responsable, estado } = req.body;
      if (nivel && !NIVELES.includes(nivel)) return res.status(400).json({ error: 'Nivel inválido' });
      if (estado && !EST_RIESGO.includes(estado)) return res.status(400).json({ error: 'Estado inválido' });
      const { rows } = await pool.query(
        `UPDATE seguridad_riesgos SET
           titulo = COALESCE($2, titulo), nivel = COALESCE($3, nivel),
           accion = COALESCE($4, accion), responsable = COALESCE($5, responsable),
           estado = COALESCE($6, estado), updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id, titulo, nivel, accion, responsable, estado]
      );
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json(rows[0]);
    } catch (err) { error500(res, err); }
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
      const { rows } = await pool.query('SELECT * FROM seguridad_controles ORDER BY id');
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/controles', async (req, res) => {
    try {
      const { id, nombre, categoria, estado, riesgo_relacionado } = req.body;
      if (!id?.trim() || !nombre?.trim() || !categoria?.trim()) {
        return res.status(400).json({ error: 'id, nombre y categoría son obligatorios' });
      }
      const { rows } = await pool.query(
        `INSERT INTO seguridad_controles (id, nombre, categoria, estado, riesgo_relacionado)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [id.trim(), nombre.trim(), categoria.trim(), EST_CTRL.includes(estado) ? estado : 'no_implementado', riesgo_relacionado || null]
      );
      res.status(201).json(rows[0]);
    } catch (err) { error500(res, err); }
  });

  r.put('/controles/:id', async (req, res) => {
    try {
      const { nombre, categoria, estado, riesgo_relacionado } = req.body;
      if (estado && !EST_CTRL.includes(estado)) return res.status(400).json({ error: 'Estado inválido' });
      const { rows } = await pool.query(
        `UPDATE seguridad_controles SET
           nombre = COALESCE($2, nombre), categoria = COALESCE($3, categoria),
           estado = COALESCE($4, estado), riesgo_relacionado = COALESCE($5, riesgo_relacionado),
           updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id, nombre, categoria, estado, riesgo_relacionado]
      );
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json(rows[0]);
    } catch (err) { error500(res, err); }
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
      const { rows } = await pool.query('SELECT * FROM seguridad_activos ORDER BY id');
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/activos', async (req, res) => {
    try {
      const { id, nombre, tipo, ubicacion, dueno, clasificacion } = req.body;
      if (!id?.trim() || !nombre?.trim() || !tipo?.trim()) {
        return res.status(400).json({ error: 'id, nombre y tipo son obligatorios' });
      }
      if (!CLASIF.includes(clasificacion)) return res.status(400).json({ error: 'Clasificación inválida' });
      const { rows } = await pool.query(
        `INSERT INTO seguridad_activos (id, nombre, tipo, ubicacion, dueno, clasificacion)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [id.trim(), nombre.trim(), tipo.trim(), ubicacion || '', dueno || '', clasificacion]
      );
      res.status(201).json(rows[0]);
    } catch (err) { error500(res, err); }
  });

  r.put('/activos/:id', async (req, res) => {
    try {
      const { nombre, tipo, ubicacion, dueno, clasificacion } = req.body;
      if (clasificacion && !CLASIF.includes(clasificacion)) return res.status(400).json({ error: 'Clasificación inválida' });
      const { rows } = await pool.query(
        `UPDATE seguridad_activos SET
           nombre = COALESCE($2, nombre), tipo = COALESCE($3, tipo),
           ubicacion = COALESCE($4, ubicacion), dueno = COALESCE($5, dueno),
           clasificacion = COALESCE($6, clasificacion), updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id, nombre, tipo, ubicacion, dueno, clasificacion]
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
      const { rows } = await pool.query('SELECT * FROM seguridad_acciones ORDER BY fase, orden');
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/acciones', async (req, res) => {
    try {
      const { descripcion, referencia, responsable, fase, orden } = req.body;
      if (!descripcion?.trim()) return res.status(400).json({ error: 'La descripción es obligatoria' });
      if (!FASES.includes(fase)) return res.status(400).json({ error: 'Fase inválida' });
      const { rows } = await pool.query(
        `INSERT INTO seguridad_acciones (descripcion, referencia, responsable, fase, orden)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [descripcion.trim(), referencia || '', responsable || '', fase, Number.isInteger(orden) ? orden : 0]
      );
      res.status(201).json(rows[0]);
    } catch (err) { error500(res, err); }
  });

  r.put('/acciones/:id', async (req, res) => {
    try {
      const { descripcion, referencia, responsable, fase, completado, orden } = req.body;
      if (fase && !FASES.includes(fase)) return res.status(400).json({ error: 'Fase inválida' });
      const { rows } = await pool.query(
        `UPDATE seguridad_acciones SET
           descripcion = COALESCE($2, descripcion), referencia = COALESCE($3, referencia),
           responsable = COALESCE($4, responsable), fase = COALESCE($5, fase),
           completado = COALESCE($6, completado), orden = COALESCE($7, orden)
         WHERE id = $1 RETURNING *`,
        [req.params.id, descripcion, referencia, responsable, fase, completado, orden]
      );
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json(rows[0]);
    } catch (err) { error500(res, err); }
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
      const { rows } = await pool.query('SELECT * FROM seguridad_procedimientos ORDER BY orden');
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  return r;
};
