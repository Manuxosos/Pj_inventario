// ── Evidencias de los controles del SGSI ─────────────────────────────────────
// Cada control (seguridad_controles) puede tener varias evidencias:
//   · manual: la que registra el admin (además del texto libre "evidencia"
//     que ya tenía cada control).
//   · automática: la deja el sistema cuando pasa algo que demuestra que el
//     control funciona. Hoy:
//       alta_completa  el agente quedó con equipo, correo y CRM/CROCO/Voiso.
//       baja_cerrada   la baja quedó definitiva (sin accesos, correos ni equipos).
//       baja_temprana  la baja llegó antes de que se le crearan los accesos y
//                      se cerró sola (no hubo nada que revocar).
//
// Qué controles reciben cada evento: columna seguridad_controles.evento_auto,
// una lista separada por comas (ej.: 'baja_cerrada,baja_temprana'). Si ningún
// control tiene el evento, no pasa nada: el alta y la baja siguen igual.
//
// La evidencia guarda una foto (detalle_json) de cómo quedó todo en ese
// momento: código y nombre del agente, edificio, equipos, correo, usuarios
// de cada sistema (nunca contraseñas), quién lo hizo y cuándo.
const express = require('express');
const { codigoAgente } = require('./personas');

const EVENTOS_AUTO = {
  alta_completa: 'Alta completa del agente',
  baja_cerrada: 'Baja cerrada del agente',
  baja_temprana: 'Baja temprana del agente',
};
// Nota que deja la baja en el ticket de alta cuando el agente se va antes de
// tener accesos (ver fichaAgente.js); con ella se reconoce la baja temprana.
const NOTA_BAJA_TEMPRANA = 'Cancelado por baja temprana del agente';
const SLA_MIN = {
  credenciales: () => Number(process.env.SEGUIMIENTO_CREDENCIALES_MIN) || 60,
  revocacion: () => Number(process.env.SEGUIMIENTO_REVOCACION_MIN) || 60,
};
const SISTEMAS = [['crm', 'CRM'], ['croco', 'CROCO'], ['voiso', 'Voiso']];

// Controles que se marcan solos la primera vez (ISO 27001:2022). Se buscan
// por el código del anexo en el nombre o por cómo está redactado el control.
const REGLAS_SEMILLA = [
  // A.5.18 Derechos de acceso: se dan al entrar y se quitan al salir
  { rx: /\bA\.?\s?5\.18\b/i, eventos: ['alta_completa', 'baja_cerrada'] },
  // A.5.9 Inventario de activos (equipo asignado y registrado)
  { rx: /\bA\.?\s?5\.9\b/i, eventos: ['alta_completa'] },
  // A.6.5 Responsabilidades tras la desvinculación
  { rx: /\bA\.?\s?6\.5\b/i, eventos: ['baja_cerrada'] },
  // A.5.11 Devolución de activos
  { rx: /\bA\.?\s?5\.11\b/i, eventos: ['baja_cerrada', 'baja_temprana'] },
  // Redacción de los controles que trae OfficeTech
  { rx: /revocaci[oó]n de accesos.*baja/i, eventos: ['baja_cerrada', 'baja_temprana'] },
  { rx: /credenciales personales/i, eventos: ['alta_completa'] },
  { rx: /entrega de equipos/i, eventos: ['alta_completa'] },
];

let migrado = null;
function asegurar(pool) {
  if (!migrado) {
    migrado = (async () => {
      await pool.query(`ALTER TABLE seguridad_controles ADD COLUMN IF NOT EXISTS evento_auto VARCHAR(40)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_seg_controles_evento_auto ON seguridad_controles(evento_auto)`);
      // seguridad_controles.id es TEXT (C-01, C-02…), por eso control_id es TEXT
      await pool.query(`
        CREATE TABLE IF NOT EXISTS seguridad_evidencias (
          id              SERIAL PRIMARY KEY,
          control_id      TEXT NOT NULL REFERENCES seguridad_controles(id) ON DELETE CASCADE,
          origen          VARCHAR(16) NOT NULL DEFAULT 'manual' CHECK (origen IN ('manual','automatica')),
          descripcion     TEXT NOT NULL,
          evento_clave    VARCHAR(80),
          referencia_tipo VARCHAR(24),
          referencia_id   INTEGER,
          edificio_id     INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
          duracion_min    INTEGER,
          cumple_sla      BOOLEAN,
          detalle_json    JSONB,
          creado_en       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          creado_por      INTEGER
        )`);
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_seg_evidencias_evento ON seguridad_evidencias(control_id, evento_clave) WHERE evento_clave IS NOT NULL`);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_seg_evidencias_control ON seguridad_evidencias(control_id, creado_en DESC)`);
      await sembrar(pool);
    })();
    migrado.catch((err) => { console.error('[evidencias] migración:', err.message); migrado = null; });
  }
  return migrado;
}

// Marca una sola vez los controles que corresponden a cada evento automático
async function sembrar(pool) {
  const CLAVE = 'evidencias_evento_auto_v1';
  const { rowCount } = await pool.query('SELECT 1 FROM migraciones_datos WHERE clave = $1', [CLAVE]).catch(() => ({ rowCount: 0 }));
  if (rowCount) return;
  const { rows } = await pool.query(`SELECT id, nombre FROM seguridad_controles WHERE evento_auto IS NULL ORDER BY id`);
  const marcados = [];
  for (const c of rows) {
    const texto = `${c.id} ${c.nombre}`;
    const ev = [...new Set(REGLAS_SEMILLA.filter(r => r.rx.test(texto)).flatMap(r => r.eventos))];
    if (!ev.length) continue;
    const valor = ev.join(',').slice(0, 40);
    const { rowCount: n } = await pool.query(`UPDATE seguridad_controles SET evento_auto = $2 WHERE id = $1 AND evento_auto IS NULL`, [c.id, valor]);
    if (n) marcados.push(`${c.id} → ${valor}`);
  }
  console.log(marcados.length ? `[evidencias] controles con evidencia automática: ${marcados.join(' · ')}` : '[evidencias] ningún control coincide con los eventos automáticos');
  await pool.query('INSERT INTO migraciones_datos (clave) VALUES ($1) ON CONFLICT DO NOTHING', [CLAVE]).catch(() => {});
}

// ── Foto del agente para el detalle de la evidencia ─────────────────────────
async function fotoAgente(db, personaId) {
  const { rows: [p] } = await db.query(
    `SELECT p.id, p.nombre, p.estado, p.estado_motivo, p.baja_iniciada_en, p.baja_cerrada_en,
            NULLIF(TRIM(p.piso), '') AS piso, o.edificio_id, e.nombre AS edificio
       FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
      WHERE p.id = $1`, [personaId]);
  if (!p) return null;
  const { rows: equipos } = await db.query(
    `SELECT id, id_activo, numero_serie, tipo, estado FROM equipos WHERE persona_id = $1 AND eliminado_en IS NULL ORDER BY id`, [personaId]);
  const { rows: correos } = await db.query(
    `SELECT id, direccion, estado FROM correo_cuentas WHERE persona_id = $1 ORDER BY (estado = 'Activo') DESC, id`, [personaId]);
  // Solo nombres de usuario y extensión: nunca contraseñas
  const { rows: perfiles } = await db.query(
    `SELECT DISTINCT ON (sistema) sistema, usuario, extension, estado, activo_en, revocado_en, (nota LIKE '%Nunca se creó%') AS nunca_creado
       FROM persona_perfiles WHERE persona_id = $1 AND sistema = ANY($2)
      ORDER BY sistema, (estado <> 'revocado') DESC, id DESC`, [personaId, SISTEMAS.map(s => s[0])]);
  return { ...p, codigo: codigoAgente(p.id), equipos, correos, perfiles };
}

// Corre fn dentro de un SAVEPOINT (si hay transacción): si falla, la
// transacción de afuera sigue sana. Nunca lanza; devuelve 0 al fallar.
async function aSalvo(db, nombre, fn) {
  let sp = false;
  try { await db.query('SAVEPOINT evidencia_foto'); sp = true; } catch { sp = false; }
  try {
    const out = await fn();
    if (sp) await db.query('RELEASE SAVEPOINT evidencia_foto');
    return out;
  } catch (err) {
    if (sp) await db.query('ROLLBACK TO SAVEPOINT evidencia_foto').catch(() => {});
    console.error(`[evidencias] ${nombre}:`, err.message);
    return 0;
  }
}

const etiquetaEquipo = (q) => q.id_activo || q.numero_serie || `Equipo #${q.id}`;
const fmtSla = (min, sla) => `${min} min (SLA ${sla})`;

// ── Registrar una evidencia automática ──────────────────────────────────────
// Nunca lanza ni rompe el alta/baja: si algo falla queda en el log. Dentro de
// una transacción usa un SAVEPOINT para no abortar la transacción de afuera.
// Devuelve cuántas evidencias nuevas quedaron.
async function registrarEvidenciaAuto(db, { eventoAuto, eventoClave, referenciaTipo = null, referenciaId = null, edificioId = null,
  duracionMin = null, cumpleSla = null, descripcion, detalle = null, creadoPor = null }) {
  let sp = false;
  try {
    try { await db.query('SAVEPOINT evidencia_auto'); sp = true; } catch { sp = false; }
    const { rows: controles } = await db.query(
      `SELECT id FROM seguridad_controles WHERE string_to_array(replace(COALESCE(evento_auto, ''), ' ', ''), ',') @> ARRAY[$1]::text[] ORDER BY id`,
      [eventoAuto]);
    if (!controles.length) {
      console.log(`[evidencias] "${eventoAuto}" (${eventoClave}): ningún control lo tiene en evento_auto; no se registra evidencia`);
      if (sp) await db.query('RELEASE SAVEPOINT evidencia_auto');
      return 0;
    }
    let n = 0;
    for (const c of controles) {
      const { rowCount } = await db.query(
        `INSERT INTO seguridad_evidencias (control_id, origen, descripcion, evento_clave, referencia_tipo, referencia_id, edificio_id,
                                           duracion_min, cumple_sla, detalle_json, creado_por)
         VALUES ($1,'automatica',$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (control_id, evento_clave) WHERE evento_clave IS NOT NULL DO NOTHING`,
        [c.id, descripcion, eventoClave, referenciaTipo, referenciaId, edificioId, duracionMin, cumpleSla,
         detalle ? JSON.stringify(detalle) : null, creadoPor]);
      n += rowCount;
    }
    if (sp) await db.query('RELEASE SAVEPOINT evidencia_auto');
    return n;
  } catch (err) {
    if (sp) await db.query('ROLLBACK TO SAVEPOINT evidencia_auto').catch(() => {});
    console.error(`[evidencias] no se pudo registrar "${eventoAuto}" (${eventoClave}):`, err.message);
    return 0;
  }
}

// ── Alta completa ───────────────────────────────────────────────────────────
// Se llama cuando el ticket de credenciales se cierra solo con los tres
// sistemas cargados. Solo deja evidencia si además tiene equipo y correo.
async function evidenciaAltaCompleta(db, { personaId, ticketId, desde, edificioId = null, usuario = {} }) {
  return aSalvo(db, 'alta_completa', async () => {
    const f = await fotoAgente(db, personaId);
    if (!f) return 0;
    const correo = f.correos.find(c => ['Creado', 'Activo'].includes(c.estado) && c.direccion);
    const activos = f.perfiles.filter(x => x.estado === 'activo' && x.usuario);
    if (!f.equipos.length || !correo || activos.length < SISTEMAS.length) {
      console.log(`[evidencias] alta de ${f.codigo} sin evidencia: falta ${[!f.equipos.length && 'equipo', !correo && 'correo listo', activos.length < SISTEMAS.length && 'algún sistema'].filter(Boolean).join(', ')}`);
      return 0;
    }
    const min = Math.max(0, Math.round((Date.now() - new Date(desde).getTime()) / 60000));
    const sla = SLA_MIN.credenciales();
    const nombresSis = SISTEMAS.map(s => s[1]).join('/');
    const descripcion = `Alta completa de ${f.codigo} ${f.nombre}${f.edificio ? ` (${f.edificio})` : ''}: equipo ${f.equipos.map(etiquetaEquipo).join(', ')}, ` +
      `correo ${correo.direccion}, ${nombresSis} con usuario. ${fmtSla(min, sla)}`;
    return await registrarEvidenciaAuto(db, {
      eventoAuto: 'alta_completa', eventoClave: `alta:${personaId}:${ticketId}`, referenciaTipo: 'agente', referenciaId: personaId,
      edificioId: edificioId ?? f.edificio_id ?? null, duracionMin: min, cumpleSla: min <= sla, descripcion, creadoPor: usuario.id ?? null,
      detalle: {
        codigo: f.codigo, nombre: f.nombre, edificio: f.edificio, piso: f.piso, ticket_id: ticketId,
        equipos: f.equipos.map(q => ({ id: q.id, etiqueta: etiquetaEquipo(q), serie: q.numero_serie, tipo: q.tipo, estado: q.estado })),
        correo: correo.direccion,
        sistemas: activos.map(x => ({ sistema: x.sistema, usuario: x.usuario, extension: x.extension || null })),
        sla_min: sla, desde, hasta: new Date().toISOString(), hecho_por: usuario.nombre || null,
      },
    });
  });
}

// ── Baja cerrada / baja temprana ────────────────────────────────────────────
// Se llama cuando la baja queda definitiva (seguimiento.cerrarBajas).
async function evidenciaBaja(db, { personaId, edificioId = null }) {
  return aSalvo(db, 'baja', async () => {
    const f = await fotoAgente(db, personaId);
    if (!f || !f.baja_iniciada_en) return 0;
    const inicio = new Date(f.baja_iniciada_en);
    const fin = f.baja_cerrada_en ? new Date(f.baja_cerrada_en) : new Date();
    const min = Math.max(0, Math.round((fin.getTime() - inicio.getTime()) / 60000));
    const sla = SLA_MIN.revocacion();
    const epoch = Math.floor(inicio.getTime() / 1000);
    // ¿Fue una baja temprana? (el alta se canceló al darle de baja)
    const { rows: [tmp] } = await db.query(
      `SELECT EXISTS (SELECT 1 FROM tickets t JOIN ticket_eventos e ON e.ticket_id = t.id
                       WHERE t.persona_id = $1 AND t.categoria = 'credenciales' AND e.texto = $2 AND e.created_at >= $3) AS temprana`,
      [personaId, NOTA_BAJA_TEMPRANA, f.baja_iniciada_en]);
    const temprana = !!tmp?.temprana;
    // Quién revocó (eventos del ticket de revocación) y en qué quedaron los equipos del alta
    const { rows: revocadores } = await db.query(
      `SELECT DISTINCT e.usuario_nombre FROM tickets t JOIN ticket_eventos e ON e.ticket_id = t.id
        WHERE t.persona_id = $1 AND t.categoria = 'revocacion' AND t.created_at >= $2 AND e.texto LIKE 'Revocado:%'`, [personaId, f.baja_iniciada_en]);
    const { rows: equipos } = await db.query(
      `SELECT DISTINCT q.id, q.id_activo, q.numero_serie, q.estado, q.persona_id
         FROM tickets t JOIN equipos q ON q.id = t.equipo_id WHERE t.persona_id = $1 ORDER BY q.id`, [personaId]);
    const { rows: [mot] } = await db.query(`SELECT estado_motivo, estado_nota, estado_usuario FROM correo_personas WHERE id = $1`, [personaId]);
    const correosCerrados = f.correos.filter(c => ['Suspendido', 'Dado de baja'].includes(c.estado));
    const revocados = f.perfiles.filter(x => x.estado === 'revocado');
    let motivo = mot?.estado_motivo || '';
    try { motivo = require('./catalogosAgente').nombreDe(require('./catalogosAgente').MOTIVOS_BAJA, motivo) || motivo; } catch { /* sin catálogo */ }

    const partes = [];
    if (equipos.length) partes.push(`equipo ${equipos.map(q => `${etiquetaEquipo(q)} → ${q.persona_id === personaId ? 'sigue asignado' : q.estado}`).join(', ')}`);
    const nomSis = (lista) => lista.map(x => SISTEMAS.find(s => s[0] === x.sistema)?.[1] || x.sistema).join('/');
    const conDir = correosCerrados.filter(c => c.direccion);
    if (conDir.length) partes.push(`correo ${conDir.map(c => `${c.direccion} ${c.estado.toLowerCase()}`).join(', ')}`);
    if (correosCerrados.some(c => !c.direccion)) partes.push('pedido de correo cancelado');
    const deVerdad = revocados.filter(x => !x.nunca_creado), sinCrear = revocados.filter(x => x.nunca_creado);
    if (deVerdad.length) partes.push(`${nomSis(deVerdad)} revocado`);
    if (sinCrear.length) partes.push(`${nomSis(sinCrear)} cancelado (nunca se creó)`);
    const titulo = temprana ? 'Baja temprana' : 'Baja cerrada';
    const descripcion = `${titulo} de ${f.codigo} ${f.nombre}${f.edificio ? ` (${f.edificio})` : ''}${motivo ? ` · ${motivo}` : ''}: ` +
      `${partes.length ? partes.join(', ') : temprana ? 'no llegó a tener accesos' : 'nada pendiente'}. ${fmtSla(min, sla)}`;
    const eventoAuto = temprana ? 'baja_temprana' : 'baja_cerrada';
    return await registrarEvidenciaAuto(db, {
      eventoAuto, eventoClave: `${temprana ? 'baja_temprana' : 'baja'}:${personaId}:${epoch}`, referenciaTipo: 'agente', referenciaId: personaId,
      edificioId: edificioId ?? f.edificio_id ?? null, duracionMin: min, cumpleSla: min <= sla, descripcion,
      detalle: {
        codigo: f.codigo, nombre: f.nombre, edificio: f.edificio, motivo, nota: mot?.estado_nota || '', dado_de_baja_por: mot?.estado_usuario || null,
        temprana, equipos: equipos.map(q => ({ id: q.id, etiqueta: etiquetaEquipo(q), serie: q.numero_serie, estado: q.estado, sigue_asignado: q.persona_id === personaId })),
        correos: f.correos.map(c => ({ direccion: c.direccion, estado: c.estado })),
        sistemas: f.perfiles.map(x => ({ sistema: x.sistema, usuario: x.usuario || null, estado: x.estado, revocado_en: x.revocado_en })),
        revocado_por: revocadores.map(r => r.usuario_nombre).filter(Boolean),
        sla_min: sla, desde: f.baja_iniciada_en, hasta: fin.toISOString(),
      },
    });
  });
}

// ── API: /api/gobernanza/evidencias ─────────────────────────────────────────
// GET  /?control_id=&origen=automatica|manual&sla=vencido&limite=
// POST /  { control_id, descripcion }  (solo admin) — evidencia manual
function router({ pool, error500 }) {
  const r = express.Router();
  const listo = asegurar(pool);
  r.use(async (req, res, next) => { try { await listo; next(); } catch (err) { error500(res, err); } });

  r.get('/', async (req, res) => {
    try {
      const w = [];
      const params = [];
      const add = (sql, v) => { params.push(v); w.push(sql.replace('?', `$${params.length}`)); };
      if (req.query.control_id) add('ev.control_id = ?', String(req.query.control_id));
      if (['automatica', 'manual'].includes(req.query.origen)) add('ev.origen = ?', req.query.origen);
      if (req.query.sla === 'vencido') w.push('ev.cumple_sla = FALSE');
      const limite = Math.min(2000, Math.max(1, parseInt(req.query.limite) || 500));
      params.push(limite);
      const { rows } = await pool.query(`
        SELECT ev.id, ev.control_id, c.nombre AS control_nombre, ev.origen, ev.descripcion, ev.evento_clave,
               split_part(ev.evento_clave, ':', 1) AS evento,
               ev.referencia_tipo, ev.referencia_id, ev.edificio_id, ed.nombre AS edificio_nombre,
               ev.duracion_min, ev.cumple_sla, ev.detalle_json, ev.creado_en, ev.creado_por, u.nombre AS creado_por_nombre,
               CASE WHEN ev.referencia_tipo = 'agente' THEN p.nombre END AS persona_nombre,
               CASE WHEN ev.referencia_tipo = 'agente' THEN 'AG-' || lpad(ev.referencia_id::text, 4, '0') END AS persona_codigo
          FROM seguridad_evidencias ev
          JOIN seguridad_controles c ON c.id = ev.control_id
          LEFT JOIN edificios ed ON ed.id = ev.edificio_id
          LEFT JOIN usuarios u ON u.id = ev.creado_por
          LEFT JOIN correo_personas p ON ev.referencia_tipo = 'agente' AND p.id = ev.referencia_id
         ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
         ORDER BY ev.creado_en DESC, ev.id DESC
         LIMIT $${params.length}`, params);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/', async (req, res) => {
    if (req.user?.rol !== 'admin') return res.status(403).json({ error: 'Solo un administrador registra evidencia' });
    try {
      const controlId = String(req.body?.control_id || '').trim();
      const descripcion = String(req.body?.descripcion || '').trim().slice(0, 2000);
      if (!controlId || !descripcion) return res.status(400).json({ error: 'Falta el control o la descripción' });
      const { rows: [ev] } = await pool.query(
        `INSERT INTO seguridad_evidencias (control_id, origen, descripcion, creado_por) VALUES ($1,'manual',$2,$3) RETURNING id`,
        [controlId, descripcion, req.user.id ?? null]);
      res.status(201).json({ id: ev.id });
    } catch (err) {
      if (err.code === '23503') return res.status(404).json({ error: 'Ese control no existe' });
      error500(res, err);
    }
  });

  return r;
}

module.exports = {
  EVENTOS_AUTO, NOTA_BAJA_TEMPRANA, asegurar, registrarEvidenciaAuto, evidenciaAltaCompleta, evidenciaBaja, fotoAgente, router,
};
