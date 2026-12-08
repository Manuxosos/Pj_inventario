// ── Gobernanza y Sistema (rediseño, ver docs/DISENO_UX.md §7 y §8) ──────────
// Lo que las pantallas nuevas necesitan y que seguridad.js no tenía:
//   · Portadas: resumen de Gobernanza (políticas por aprobar, riesgos altos,
//     acciones vencidas, controles sin evidencia…) y de Sistema (Telegram,
//     Zoho, pedidos de catálogo).
//   · Plan de acción con responsable (un rol de la Organización) y fecha
//     límite. Las acciones siguen siendo las de seguridad_acciones; aquí solo
//     se suman esas columnas.
//   · Evidencia de cada control (qué demuestra que está funcionando y cuándo
//     se revisó por última vez).
//   · Registro técnico: eventos del sistema que quedan en la base.
// Todo el router requiere rol admin (montado en server.js con requireRol).
// El esquema se completa en init() con CREATE/ADD … IF NOT EXISTS.
const express = require('express');
const telegram = require('./telegram');
const { EVENTOS: EVENTOS_TELEGRAM } = require('./telegramAvisos');
const evidencias = require('./evidencias');

const FECHA_RX = /^\d{4}-\d{2}-\d{2}$/;

async function init(pool) {
  await pool.query(`ALTER TABLE seguridad_acciones ADD COLUMN IF NOT EXISTS responsable_rol_id INTEGER REFERENCES sgsi_roles(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE seguridad_acciones ADD COLUMN IF NOT EXISTS fecha_limite DATE`);
  await pool.query(`ALTER TABLE seguridad_acciones ADD COLUMN IF NOT EXISTS completado_en TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE seguridad_controles ADD COLUMN IF NOT EXISTS evidencia TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE seguridad_controles ADD COLUMN IF NOT EXISTS evidencia_fecha DATE`);
  // Evidencias registradas (manuales y automáticas), ver evidencias.js
  await evidencias.asegurar(pool);
}

module.exports = function gobernanzaRouter({ pool, error500 }) {
  const r = express.Router();
  const listo = init(pool).catch(err => { console.error('[gobernanza] init:', err.message); throw err; });
  r.use(async (req, res, next) => { try { await listo; next(); } catch (err) { error500(res, err); } });

  const uno = async (sql, params) => (await pool.query(sql, params)).rows[0];

  // ── Portada de Gobernanza ────────────────────────────────────────────────
  r.get('/resumen', async (req, res) => {
    try {
      const [politicas, procesos, roles, riesgos, controles, activos, acciones, accesos, gastos] = await Promise.all([
        uno(`SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE estado = 'borrador')::int AS borrador,
                    COUNT(*) FILTER (WHERE estado = 'revision')::int AS revision,
                    COUNT(*) FILTER (WHERE estado = 'aprobado')::int AS aprobado,
                    COUNT(*) FILTER (WHERE responsable_rol_id IS NULL)::int AS sin_responsable
               FROM seguridad_procedimientos WHERE tipo = 'politica'`),
        uno(`SELECT COUNT(*) FILTER (WHERE tipo = 'proceso')::int AS procesos,
                    COUNT(*) FILTER (WHERE tipo = 'procedimiento')::int AS procedimientos,
                    COUNT(*) FILTER (WHERE responsable_rol_id IS NULL)::int AS sin_rol,
                    COUNT(*) FILTER (WHERE estado <> 'aprobado')::int AS por_aprobar
               FROM seguridad_procedimientos WHERE tipo IN ('proceso','procedimiento')`),
        uno(`SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE btrim(titulares) = '' AND NOT nuevo)::int AS sin_titular,
                    COUNT(*) FILTER (WHERE nuevo)::int AS nuevos,
                    COUNT(*) FILTER (WHERE btrim(mision) = '' OR btrim(funciones) = '' OR btrim(informacion) = ''
                                        OR btrim(accesos) = '' OR sensibilidad = '' OR cardinality(reporta_a) = 0)::int AS incompletos,
                    COUNT(DISTINCT NULLIF(area, ''))::int AS areas
               FROM sgsi_roles`),
        uno(`SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE estado <> 'resuelto')::int AS abiertos,
                    COUNT(*) FILTER (WHERE estado <> 'resuelto' AND nivel = 'alto')::int AS altos_abiertos,
                    COUNT(*) FILTER (WHERE estado <> 'resuelto' AND nivel = 'alto'
                      AND NOT EXISTS (SELECT 1 FROM seguridad_controles c WHERE c.riesgo_relacionado = r.id))::int AS altos_sin_control
               FROM seguridad_riesgos r`),
        uno(`SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE estado = 'implementado')::int AS implementados,
                    COUNT(*) FILTER (WHERE estado <> 'no_implementado' AND btrim(evidencia) = ''
                      AND NOT EXISTS (SELECT 1 FROM seguridad_evidencias ev WHERE ev.control_id = c.id))::int AS sin_evidencia
               FROM seguridad_controles c`),
        uno(`SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE dueno_actor_id IS NULL)::int AS sin_dueno,
                    COUNT(*) FILTER (WHERE clasificacion = 'restringida')::int AS restringidos
               FROM seguridad_activos`),
        uno(`SELECT COUNT(*) FILTER (WHERE NOT completado)::int AS pendientes,
                    COUNT(*) FILTER (WHERE NOT completado AND fecha_limite < CURRENT_DATE)::int AS vencidas,
                    COUNT(*) FILTER (WHERE NOT completado AND fecha_limite BETWEEN CURRENT_DATE AND CURRENT_DATE + 7)::int AS proximas,
                    COUNT(*) FILTER (WHERE NOT completado AND responsable_rol_id IS NULL)::int AS sin_responsable,
                    COUNT(*) FILTER (WHERE NOT completado AND fecha_limite IS NULL)::int AS sin_fecha,
                    COUNT(*) FILTER (WHERE completado)::int AS completadas
               FROM seguridad_acciones`),
        uno(`SELECT COUNT(*) FILTER (WHERE activo)::int AS activos,
                    COUNT(*) FILTER (WHERE activo AND rol = 'admin')::int AS admins,
                    COUNT(*) FILTER (WHERE bloqueado_hasta > NOW())::int AS bloqueados,
                    (SELECT COUNT(*)::int FROM usuarios_permisos_historial WHERE created_at > NOW() - INTERVAL '30 days') AS cambios_30d
               FROM usuarios`),
        uno(`SELECT COUNT(*) FILTER (WHERE estado = 'pendiente')::int AS pendientes FROM gastos`),
      ]);
      res.json({ politicas, procesos, roles, riesgos, controles, activos, acciones, accesos, gastos });
    } catch (err) { error500(res, err); }
  });

  // ── Plan de acción: responsable y fecha ──────────────────────────────────
  // Igual que GET /api/seguridad/acciones, con el rol responsable y las
  // fechas como texto (AAAA-MM-DD, sin corrimiento de zona horaria).
  r.get('/acciones', async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT base.id, base.descripcion, base.nota_referencia, base.fase, base.completado, base.orden, base.edificio_id,
               ed.nombre AS edificio_nombre, base.responsable_rol_id, rol.nombre AS responsable_nombre, rol.titulares AS responsable_titulares,
               to_char(base.fecha_limite, 'YYYY-MM-DD') AS fecha_limite, base.completado_en,
               (base.fecha_limite - CURRENT_DATE) AS dias,
               COALESCE((SELECT json_agg(json_build_object('id', ac.id, 'tipo', ac.tipo, 'nombre', ac.nombre) ORDER BY ac.tipo, ac.nombre)
                           FROM seguridad_acciones_actores t JOIN seguridad_actores ac ON ac.id = t.actor_id WHERE t.accion_id = base.id), '[]') AS actores,
               COALESCE((SELECT json_agg(riesgo_id ORDER BY riesgo_id) FROM seguridad_acciones_riesgos WHERE accion_id = base.id), '[]') AS riesgo_ids,
               COALESCE((SELECT json_agg(control_id ORDER BY control_id) FROM seguridad_acciones_controles WHERE accion_id = base.id), '[]') AS control_ids
          FROM seguridad_acciones base
          LEFT JOIN edificios ed ON ed.id = base.edificio_id
          LEFT JOIN sgsi_roles rol ON rol.id = base.responsable_rol_id
         ORDER BY base.completado, base.fecha_limite NULLS LAST, base.fase, base.orden, base.id`);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  // Cambia solo lo que viene: responsable_rol_id, fecha_limite, completado
  r.put('/acciones/:id', async (req, res) => {
    try {
      const b = req.body || {};
      const sets = [];
      const params = [req.params.id];
      const add = (sql, v) => { params.push(v); sets.push(sql.replace('?', `$${params.length}`)); };
      if (b.responsable_rol_id !== undefined) {
        const v = b.responsable_rol_id ? Number(b.responsable_rol_id) : null;
        if (v !== null && !Number.isInteger(v)) return res.status(400).json({ error: 'Responsable inválido' });
        add('responsable_rol_id = ?', v);
      }
      if (b.fecha_limite !== undefined) {
        const v = b.fecha_limite || null;
        if (v !== null && !FECHA_RX.test(v)) return res.status(400).json({ error: 'Fecha inválida (AAAA-MM-DD)' });
        add('fecha_limite = ?::date', v);
      }
      if (b.completado !== undefined) {
        add('completado = ?', !!b.completado);
        sets.push(b.completado ? 'completado_en = COALESCE(completado_en, NOW())' : 'completado_en = NULL');
      }
      if (!sets.length) return res.status(400).json({ error: 'Nada que cambiar' });
      const { rows } = await pool.query(`UPDATE seguridad_acciones SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, params);
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json({ ok: true });
    } catch (err) {
      if (err.code === '23503') return res.status(400).json({ error: 'Ese rol no existe' });
      error500(res, err);
    }
  });

  // ── Evidencia de los controles ───────────────────────────────────────────
  r.get('/controles/evidencia', async (req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT c.id, c.evidencia, to_char(c.evidencia_fecha, 'YYYY-MM-DD') AS evidencia_fecha, c.evento_auto,
                COUNT(ev.id)::int AS evidencias_n,
                COUNT(ev.id) FILTER (WHERE ev.origen = 'automatica')::int AS evidencias_auto,
                COUNT(ev.id) FILTER (WHERE ev.cumple_sla = FALSE)::int AS evidencias_sla_vencido,
                MAX(ev.creado_en) AS evidencia_ultima
           FROM seguridad_controles c LEFT JOIN seguridad_evidencias ev ON ev.control_id = c.id
          GROUP BY c.id ORDER BY c.id`);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.put('/controles/:id/evidencia', async (req, res) => {
    try {
      const evidencia = String(req.body?.evidencia || '').trim().slice(0, 2000);
      const fecha = req.body?.evidencia_fecha || null;
      if (fecha !== null && !FECHA_RX.test(fecha)) return res.status(400).json({ error: 'Fecha inválida (AAAA-MM-DD)' });
      const { rows } = await pool.query(
        `UPDATE seguridad_controles
            SET evidencia = $2, evidencia_fecha = CASE WHEN $2 = '' THEN NULL ELSE COALESCE($3::date, CURRENT_DATE) END, updated_at = NOW()
          WHERE id = $1 RETURNING id`,
        [req.params.id, evidencia, fecha]);
      if (!rows[0]) return res.status(404).json({ error: 'No encontrado' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Portada de Sistema ───────────────────────────────────────────────────
  r.get('/sistema', async (req, res) => {
    try {
      const [destinos, mensajes, ultimo, zoho, pedidos] = await Promise.all([
        uno(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE activo)::int AS activos FROM telegram_destinos`),
        uno(`SELECT COUNT(*) FILTER (WHERE estado = 'enviado')::int AS enviado,
                    COUNT(*) FILTER (WHERE estado = 'simulado')::int AS simulado,
                    COUNT(*) FILTER (WHERE estado = 'error')::int AS error
               FROM telegram_mensajes WHERE creado_en > NOW() - INTERVAL '7 days'`),
        uno(`SELECT creado_en, estado, evento, destino_nombre FROM telegram_mensajes ORDER BY id DESC LIMIT 1`),
        pool.query(`SELECT id, nombre, proveedor, (refresh_token_enc IS NOT NULL) AS conectada, ultimo_sync,
                           (SELECT COUNT(*)::int FROM correo_servicios s WHERE s.zoho_cuenta_id = z.id) AS dominios
                      FROM correo_zoho_cuentas z ORDER BY nombre`),
        uno(`SELECT COUNT(*) FILTER (WHERE estado = 'pendiente')::int AS pendientes,
                    MIN(created_at) FILTER (WHERE estado = 'pendiente') AS mas_antiguo
               FROM catalogo_solicitudes`),
      ]);
      res.json({
        telegram: { modo: telegram.modo(), destinos, mensajes7d: mensajes, ultimo: ultimo || null },
        zoho: { cuentas: zoho.rows },
        catalogos: pedidos,
        eventosTelegram: EVENTOS_TELEGRAM,
      });
    } catch (err) { error500(res, err); }
  });

  // ── Registro técnico: eventos que quedan en la base ──────────────────────
  // Migraciones de datos aplicadas, pedidos de catálogo y sincronizaciones
  // de Zoho. (Los mensajes de Telegram se leen de /api/telegram/mensajes.)
  r.get('/registro/eventos', async (req, res) => {
    try {
      const limite = Math.min(500, Math.max(1, parseInt(req.query.limite) || 150));
      const { rows } = await pool.query(`
        SELECT * FROM (
          SELECT aplicada_en AS fecha, 'migracion' AS tipo, 'Migración de datos aplicada' AS titulo, clave AS detalle, '' AS usuario
            FROM migraciones_datos
          UNION ALL
          SELECT created_at, 'catalogo', 'Pedido de catálogo: ' || valor, tipo || CASE WHEN nota <> '' THEN ' · ' || nota ELSE '' END, usuario_nombre
            FROM catalogo_solicitudes
          UNION ALL
          SELECT resuelto_en, 'catalogo', 'Pedido de catálogo ' || estado || ': ' || valor, tipo || CASE WHEN respuesta <> '' THEN ' · ' || respuesta ELSE '' END, resuelto_por
            FROM catalogo_solicitudes WHERE resuelto_en IS NOT NULL
          UNION ALL
          SELECT ultimo_sync, 'zoho', 'Sincronización con ' || proveedor, nombre, ''
            FROM correo_zoho_cuentas WHERE ultimo_sync IS NOT NULL
        ) ev
        WHERE fecha IS NOT NULL
        ORDER BY fecha DESC
        LIMIT $1`, [limite]);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  return r;
};

module.exports.init = init;
