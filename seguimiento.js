// ── Seguimiento entre áreas (alta y baja del agente) ─────────────────────────
// Une piezas que ya existen sin pantallas nuevas:
//
//   Alta:  el ticket de credenciales nace "esperando_correo" si el agente
//          todavía no tiene correo. Apenas su correo queda Creado o Activo
//          (en Correos), el ticket pasa a Abierto, empieza a correr su reloj
//          (activado_en) y Telegram avisa al encargado de credenciales.
//
//   Baja:  la baja abre un ticket de "revocacion" (CRM, CROCO y VOISO). La
//          baja queda "en cierre" hasta que no quede nada vivo: ningún perfil
//          activo, ningún correo Creado/Activo y ningún equipo asignado.
//          Entonces pasa a "Baja definitiva" (baja_cerrada_en) y Telegram
//          avisa cuánto tomó.
//
//   Vencidos: cada minuto se revisa lo que se demoró más de lo esperado
//          (correo, credenciales o revocación) y se avisa una sola vez.
//
// Se llama al momento desde las rutas que cambian algo (Correos, Tickets,
// ficha del agente) y además cada minuto, por si algo cambió por otro lado
// (sincronización con Zoho, inventario, etc.).
const { emitir } = require('./eventos');
const { codigoAgente } = require('./personas');
const evidencias = require('./evidencias');

const CORREO_LISTO = ['Creado', 'Activo'];
// Minutos antes de avisar que algo se demoró
const UMBRAL = {
  correo: Number(process.env.SEGUIMIENTO_CORREO_MIN) || 240,
  credenciales: Number(process.env.SEGUIMIENTO_CREDENCIALES_MIN) || 60,
  revocacion: Number(process.env.SEGUIMIENTO_REVOCACION_MIN) || 60,
};

// "2 h 15 min", "3 días 4 h", "12 min"
function duracion(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  if (d) return `${d} día${d === 1 ? '' : 's'}${h ? ` ${h} h` : ''}`;
  if (h) return `${h} h${m ? ` ${m} min` : ''}`;
  return `${m} min`;
}

let migrado = null;
function asegurarColumnas(pool) {
  if (!migrado) {
    migrado = (async () => {
      await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS baja_iniciada_en TIMESTAMPTZ`);
      await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS baja_cerrada_en TIMESTAMPTZ`);
      // Las bajas que ya existían quedan como definitivas: no se reabren
      await pool.query(`UPDATE correo_personas SET baja_cerrada_en = COALESCE(updated_at, NOW())
                         WHERE estado = 'baja' AND baja_iniciada_en IS NULL AND baja_cerrada_en IS NULL`);
      // Tabla de evidencias del SGSI (si falla, el seguimiento sigue igual)
      await evidencias.asegurar(pool).catch(() => {});
    })();
    migrado.catch(() => { migrado = null; });
  }
  return migrado;
}

const lista = (ids) => (ids == null ? null : (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Number.isInteger));

// Correo principal (el más avanzado) de una persona
async function correoDe(db, personaId) {
  const { rows: [c] } = await db.query(
    `SELECT direccion, estado FROM correo_cuentas WHERE persona_id = $1 AND estado = ANY($2) AND direccion IS NOT NULL
      ORDER BY (estado = 'Activo') DESC, id LIMIT 1`, [personaId, CORREO_LISTO]);
  return c?.direccion || null;
}

// ── Alta: el correo libera el ticket de credenciales ─────────────────────────
// Devuelve los avisos a emitir (después del COMMIT, si hay transacción).
async function liberarPorCorreo(db, personaIds = null) {
  const ids = lista(personaIds);
  const { rows } = await db.query(
    `SELECT t.id, t.persona_id, t.edificio_id, t.created_at, p.nombre, NULLIF(TRIM(p.piso), '') AS piso, NULLIF(TRIM(p.equipo), '') AS mesa,
            e.nombre AS edificio, tl.nombre AS team_leader, q.id_activo, q.numero_serie
       FROM tickets t
       JOIN correo_personas p ON p.id = t.persona_id
       LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
       LEFT JOIN correo_personas tl ON tl.id = p.team_leader_id
       LEFT JOIN equipos q ON q.id = t.equipo_id
      WHERE t.categoria = 'credenciales' AND t.estado = 'esperando_correo' AND p.estado <> 'baja'
        AND EXISTS (SELECT 1 FROM correo_cuentas c WHERE c.persona_id = t.persona_id AND c.estado = ANY($1) AND c.direccion IS NOT NULL)
        ${ids ? 'AND t.persona_id = ANY($2)' : ''}
      FOR UPDATE OF t SKIP LOCKED`, ids ? [CORREO_LISTO, ids] : [CORREO_LISTO]);
  const avisos = [];
  for (const t of rows) {
    const correo = await correoDe(db, t.persona_id);
    await db.query(
      `UPDATE tickets SET estado = 'abierto', activado_en = NOW(), estado_desde = NOW(), actualizado_en = NOW(), alerta_en = NULL WHERE id = $1`, [t.id]);
    await db.query(
      `INSERT INTO ticket_eventos (ticket_id, tipo, valor_ant, valor_nuevo, texto, usuario_nombre) VALUES ($1,'estado','esperando_correo','abierto',$2,'Automático')`,
      [t.id, `Correo listo (${correo}): ya se pueden cargar las credenciales`]);
    const ms = Date.now() - new Date(t.created_at).getTime();
    // Los sistemas que usa (para que el aviso diga qué cargar)
    const { serviciosDe } = require('./fichaAgente');
    const { nombreDe, SISTEMAS } = require('./catalogosAgente');
    const sistemas = (await serviciosDe(db, t.persona_id)).map(x => nombreDe(SISTEMAS, x));
    avisos.push(['agente_tomado', {
      sistemas,
      persona_id: t.persona_id, nombre: t.nombre, codigo: codigoAgente(t.persona_id), edificio_id: t.edificio_id, edificio: t.edificio,
      piso: t.piso, mesa: t.mesa, team_leader: t.team_leader || '', equipo: t.id_activo || t.numero_serie || null,
      ticket_id: t.id, correo, correo_tardio: true, duracion_correo: duracion(ms), usuario: 'Automático',
    }]);
  }
  return avisos;
}

// ── Baja: queda definitiva cuando no queda nada vivo ─────────────────────────
// Qué le falta cerrar a una persona de baja
async function pendientesDeBaja(db, personaId) {
  const { rows: [d] } = await db.query(
    `SELECT ARRAY(SELECT DISTINCT sistema FROM persona_perfiles WHERE persona_id = $1 AND estado IN ('activo','pedido','suspendido') ORDER BY 1) AS perfiles,
            ARRAY(SELECT COALESCE(direccion, 'correo sin dirección') FROM correo_cuentas WHERE persona_id = $1 AND estado = ANY($2) ORDER BY id) AS correos,
            ARRAY(SELECT COALESCE(id_activo, numero_serie, 'Equipo #' || id) FROM equipos WHERE persona_id = $1 AND eliminado_en IS NULL ORDER BY id) AS equipos`,
    [personaId, CORREO_LISTO]);
  return d;
}

async function cerrarBajas(db, personaIds = null) {
  const ids = lista(personaIds);
  const { rows } = await db.query(
    `SELECT p.id, p.nombre, p.baja_iniciada_en, o.edificio_id, e.nombre AS edificio
       FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
      WHERE p.estado = 'baja' AND p.baja_iniciada_en IS NOT NULL AND p.baja_cerrada_en IS NULL
        ${ids ? 'AND p.id = ANY($1)' : ''}
      FOR UPDATE OF p SKIP LOCKED`, ids ? [ids] : []);
  const avisos = [];
  for (const p of rows) {
    const f = await pendientesDeBaja(db, p.id);
    if (f.perfiles.length || f.correos.length || f.equipos.length) continue;
    await db.query('UPDATE correo_personas SET baja_cerrada_en = NOW(), updated_at = NOW() WHERE id = $1', [p.id]);
    const ms = Date.now() - new Date(p.baja_iniciada_en).getTime();
    // Lo que quede abierto de esa baja se cierra solo
    const { rows: abiertos } = await db.query(
      `UPDATE tickets SET estado = 'resuelto', resultado = 'resuelto', estado_desde = NOW(), cerrado_en = NOW(), actualizado_en = NOW()
        WHERE persona_id = $1 AND categoria = 'revocacion' AND estado <> 'resuelto' RETURNING id`, [p.id]);
    for (const t of abiertos) {
      await db.query(`INSERT INTO ticket_eventos (ticket_id, tipo, valor_nuevo, texto, usuario_nombre) VALUES ($1,'estado','resuelto',$2,'Automático')`,
        [t.id, 'Baja cerrada: no le quedan accesos, correos ni equipos']);
    }
    const { registrarEvento } = require('./fichaAgente');
    await registrarEvento(db, p.id, { tipo: 'baja', titulo: 'Baja definitiva', ant: 'En baja', nuevo: `Todo cerrado en ${duracion(ms)}` }, { nombre: 'Automático' });
    // Evidencia para el SGSI (baja_cerrada o baja_temprana); nunca frena el cierre
    await evidencias.evidenciaBaja(db, { personaId: p.id, edificioId: p.edificio_id });
    avisos.push(['baja_cerrada', {
      persona_id: p.id, nombre: p.nombre, codigo: codigoAgente(p.id), edificio_id: p.edificio_id, edificio: p.edificio,
      duracion: duracion(ms), ticket_id: abiertos[0]?.id ?? null, usuario: 'Automático',
    }]);
  }
  return avisos;
}

// Corre lo anterior en una transacción propia y emite los avisos al final
async function revisar(pool, personaIds = null) {
  await asegurarColumnas(pool);
  const client = await pool.connect();
  let avisos = [];
  try {
    await client.query('BEGIN');
    avisos = [...await liberarPorCorreo(client, personaIds), ...await cerrarBajas(client, personaIds)];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[seguimiento]', err.message);
    avisos = [];
  } finally {
    client.release();
  }
  for (const [ev, p] of avisos) emitir(ev, p);
  return avisos.length;
}
// Para llamar desde una ruta sin hacerla esperar ni fallar
const revisarLuego = (pool, personaIds) => { revisar(pool, personaIds).catch(() => {}); };

// ── Vencidos: se avisa una sola vez por ticket (alerta_en) ───────────────────
async function revisarVencidos(pool) {
  const { rows } = await pool.query(
    `UPDATE tickets t SET alerta_en = NOW()
      FROM correo_personas p
     WHERE p.id = t.persona_id AND t.alerta_en IS NULL AND t.estado <> 'resuelto' AND (
           (t.categoria = 'credenciales' AND t.estado = 'esperando_correo' AND t.created_at < NOW() - make_interval(mins => $1))
        OR (t.categoria = 'credenciales' AND t.estado = 'abierto' AND COALESCE(t.activado_en, t.created_at) < NOW() - make_interval(mins => $2))
        OR (t.categoria = 'revocacion' AND t.created_at < NOW() - make_interval(mins => $3)))
     RETURNING t.id, t.categoria, t.estado, t.persona_id, t.edificio_id, t.created_at, t.activado_en, p.nombre`,
    [UMBRAL.correo, UMBRAL.credenciales, UMBRAL.revocacion]);
  for (const t of rows) {
    const que = t.categoria === 'revocacion' ? 'revocacion' : t.estado === 'esperando_correo' ? 'correo' : 'credenciales';
    const desde = que === 'credenciales' ? (t.activado_en || t.created_at) : t.created_at;
    emitir('seguimiento_vencido', {
      que, persona_id: t.persona_id, nombre: t.nombre, codigo: codigoAgente(t.persona_id), edificio_id: t.edificio_id,
      ticket_id: t.id, duracion: duracion(Date.now() - new Date(desde).getTime()), usuario: 'Automático',
    });
  }
  return rows.length;
}

let reloj = null;
function iniciar(pool) {
  if (reloj) return;
  const ciclo = async () => {
    try {
      await revisar(pool);
      await revisarVencidos(pool);
    } catch (err) { console.error('[seguimiento] ciclo:', err.message); }
  };
  reloj = setInterval(ciclo, 60 * 1000);
  reloj.unref();
  setTimeout(ciclo, 8000).unref();
}

module.exports = {
  CORREO_LISTO, UMBRAL, duracion, asegurarColumnas, correoDe, pendientesDeBaja,
  liberarPorCorreo, cerrarBajas, revisar, revisarLuego, revisarVencidos, iniciar,
};
