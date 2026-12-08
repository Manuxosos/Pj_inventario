// ── Recorrido: Edificio › Piso › Mesa › Agente ──────────────────────────────
// Columna vertebral de Operación (ver docs/DISENO_UX.md). Cada nivel devuelve
// lo mismo: sus pendientes ("qué falta aquí"), un resumen y la lista del
// nivel siguiente. Además resuelve la ubicación de un agente o un equipo
// (para las migas) y la búsqueda universal.
//
// Ubicación de un agente: su oficina (correo_oficinas.edificio_id) + piso +
// mesa (correo_personas.equipo). Un equipo: equipos.edificio_id + piso, y su
// agente (equipos.persona_id) si lo tiene.
const express = require('express');
const { codigoAgente } = require('./personas');

const SIN_PISO = 'SIN PISO';
const SIN_MESA = 'Sin mesa';
const EN_RECORRIDO = ['candidato', 'tomado', 'activo'];
// Minutos para cargar credenciales / revocar accesos antes de marcarlo vencido
const SLA_CRED = Number(process.env.SEGUIMIENTO_CREDENCIALES_MIN) || 60;
const SLA_REV = Number(process.env.SEGUIMIENTO_REVOCACION_MIN) || 60;

// De quién es el siguiente paso de un agente (para no tener que memorizar la leyenda)
function turnoDe(a) {
  if (a.en_baja) return { turno: 'Baja por cerrar', turno_de: 'IT y Credenciales', turno_tono: 'rojo' };
  if (a.estado === 'candidato') return { turno: 'Candidato', turno_de: '', turno_tono: 'neutro' };
  if (!a.equipos) return { turno: 'Falta equipo', turno_de: 'IT', turno_tono: 'rojo' };
  if (a.correo !== 'ok') return { turno: 'Falta correo', turno_de: 'IT', turno_tono: a.correo === 'pedido' ? 'ambar' : 'rojo' };
  if (a.sistemas < a.sistemas_total) return { turno: 'En credenciales', turno_de: 'Credenciales', turno_tono: a.vencido ? 'rojo' : 'ambar' };
  return { turno: 'Listo', turno_de: '', turno_tono: 'ok' };
}
const CORREO_OK = ['Activo', 'Creado'];
const CORREO_PEDIDO = ['Pendiente', 'Solicitado'];
const SISTEMAS_INGRESO = ['crm', 'voiso', 'croco']; // los habituales (si el agente no tiene ninguno registrado)
const SISTEMAS_TICKET = [...SISTEMAS_INGRESO, 'theatlant'];

const ordenPiso = (a, b) => (a === SIN_PISO) - (b === SIN_PISO) || String(a).localeCompare(String(b), 'es', { numeric: true });
const ordenTexto = (a, b) => String(a).localeCompare(String(b), 'es', { numeric: true });

module.exports = function recorridoRouter({ pool, error500 }) {
  const r = express.Router();

  // El IT (o un observador) con edificio fijo solo recorre el suyo
  const fijo = (req) => (req.user.edificio_id != null ? req.user.edificio_id : null);
  const puedeVer = (req, edificioId) => fijo(req) == null || fijo(req) === edificioId;

  // Todos los agentes del recorrido de un edificio (o de todos) con su resumen
  async function agentesDe(edificioId) {
    const params = [EN_RECORRIDO];
    let cond = '';
    if (edificioId != null) { params.push(edificioId); cond = 'AND o.edificio_id = $2'; }
    const { rows } = await pool.query(
      `SELECT p.id, p.nombre, p.nombre_real, p.jerarquia, p.area, p.equipo AS mesa, p.estado,
              (p.estado = 'baja') AS en_baja,
              COALESCE(NULLIF(TRIM(p.piso), ''), '${SIN_PISO}') AS piso, o.edificio_id, p.team_leader_id,
              tl.nombre AS team_leader,
              (SELECT COUNT(*)::int FROM equipos q WHERE q.persona_id = p.id AND q.eliminado_en IS NULL) AS equipos,
              (SELECT COUNT(*)::int FROM equipos q WHERE q.persona_id = p.id AND q.eliminado_en IS NULL AND q.estado ILIKE 'En revisi%') AS en_revision,
              (SELECT array_agg(c.estado) FROM correo_cuentas c WHERE c.persona_id = p.id AND c.estado <> 'Dado de baja') AS correos,
              (SELECT COUNT(DISTINCT pf.sistema)::int FROM persona_perfiles pf
                WHERE pf.persona_id = p.id AND pf.estado = 'activo' AND pf.sistema = ANY($${params.length + 1}::text[])) AS sistemas,
              (SELECT COUNT(DISTINCT pf.sistema)::int FROM persona_perfiles pf
                WHERE pf.persona_id = p.id AND pf.estado <> 'revocado' AND pf.sistema = ANY($${params.length + 1}::text[])) AS sistemas_usa,
              (SELECT COUNT(*)::int FROM tickets t WHERE t.persona_id = p.id AND t.resultado <> 'resuelto') AS tickets_abiertos,
              EXISTS (SELECT 1 FROM tickets t WHERE t.persona_id = p.id AND t.estado NOT IN ('resuelto', 'esperando_correo')
                       AND ((t.categoria = 'credenciales' AND COALESCE(t.activado_en, t.created_at) < NOW() - make_interval(mins => ${SLA_CRED}))
                         OR (t.categoria = 'revocacion' AND t.created_at < NOW() - make_interval(mins => ${SLA_REV})))) AS vencido
         FROM correo_personas p
         JOIN correo_oficinas o ON o.id = p.oficina_id
         LEFT JOIN correo_personas tl ON tl.id = p.team_leader_id
        WHERE (p.estado = ANY($1::text[])
               -- Las bajas que siguen cerrándose se ven en el plano, marcadas como salida
               OR (p.estado = 'baja' AND p.baja_iniciada_en IS NOT NULL AND p.baja_cerrada_en IS NULL))
          AND o.edificio_id IS NOT NULL ${cond}`,
      [...params, SISTEMAS_TICKET]);
    return rows.map(a => {
      const correos = a.correos || [];
      const ag = {
        id: a.id, codigo: codigoAgente(a.id), nombre: a.nombre, nombre_real: a.nombre_real, jerarquia: a.jerarquia,
        area: a.area || '', mesa: a.mesa || SIN_MESA, piso: a.piso, edificio_id: a.edificio_id, estado: a.estado,
        team_leader: a.team_leader || '',
        equipos: a.equipos, en_revision: a.en_revision,
        correo: correos.some(e => CORREO_OK.includes(e)) ? 'ok' : correos.some(e => CORREO_PEDIDO.includes(e)) ? 'pedido' : 'falta',
        // No todos usan todos: cuenta los que usa (pedidos o cargados, sin revocar)
        sistemas: a.sistemas, sistemas_total: a.sistemas_usa || SISTEMAS_INGRESO.length,
        tickets_abiertos: a.tickets_abiertos, en_baja: a.en_baja, vencido: a.vencido,
      };
      return { ...ag, ...turnoDe(ag) };
    });
  }

  // Pendientes de un grupo de agentes. Cada uno lleva su filtro, para que la
  // vista muestre exactamente a quiénes se refiere.
  function pendientesDe(agentes, extra = {}) {
    const l = [];
    const add = (key, tono, lista, uno, varios, accion) => {
      if (lista.length) l.push({ key, tono, n: lista.length, titulo: lista.length === 1 ? uno : `${lista.length} ${varios}`, accion, ids: lista.map(a => a.id) });
    };
    const enBaja = agentes.filter(a => a.en_baja);
    agentes = agentes.filter(a => !a.en_baja);
    const trabajando = agentes.filter(a => a.estado !== 'candidato');
    add('ingreso', 'ambar', agentes.filter(a => a.estado === 'tomado'), '1 agente en ingreso', 'agentes en ingreso', 'Completar ingreso');
    add('sin_equipo', 'rojo', trabajando.filter(a => a.equipos === 0), '1 agente sin equipo', 'agentes sin equipo', 'Asignar equipo');
    add('sin_correo', 'rojo', trabajando.filter(a => a.correo === 'falta'), '1 agente sin correo', 'agentes sin correo', 'Pedir correo');
    add('correo_pedido', 'ambar', trabajando.filter(a => a.correo === 'pedido'), '1 correo pedido sin crear', 'correos pedidos sin crear', 'Ver pedidos');
    add('tickets', 'ambar', agentes.filter(a => a.tickets_abiertos > 0), '1 agente con tickets abiertos', 'agentes con tickets abiertos', 'Atender');
    add('candidatos', 'neutro', agentes.filter(a => a.estado === 'candidato'), '1 candidato por decidir', 'candidatos por decidir', 'Decidir');
    add('vencidos', 'rojo', [...enBaja, ...agentes].filter(a => a.vencido), '1 ticket de alta o baja vencido', 'tickets de alta o baja vencidos', 'Atender ya');
    // En el piso y la mesa las bajas salen de los mismos agentes (en el edificio llegan aparte)
    if (!extra.bajas) add('bajas', 'rojo', enBaja, `Baja por cerrar: ${enBaja[0]?.nombre}`, 'bajas por cerrar', 'Suspender correo y recuperar equipo');
    if (extra.equiposRevision) l.push({ key: 'revision', tono: 'ambar', n: extra.equiposRevision, titulo: `${extra.equiposRevision} ${extra.equiposRevision === 1 ? 'equipo en revisión' : 'equipos en revisión'}`, accion: 'Ver equipos', ids: [] });
    // Bajas que siguen abiertas: al IT le toca suspender el correo y recuperar el equipo
    if (extra.bajas?.length) {
      const n = extra.bajas.length;
      l.push({ key: 'bajas', tono: 'rojo', n, titulo: n === 1 ? `Baja por cerrar: ${extra.bajas[0].nombre}` : `${n} bajas por cerrar`,
        accion: 'Suspender correo y recuperar equipo', agente_id: extra.bajas[0].id, ids: [] });
    }
    if (extra.inventarioSinAgente) l.push({ key: 'inventario', tono: 'ambar', n: extra.inventarioSinAgente, titulo: `${extra.inventarioSinAgente} ${extra.inventarioSinAgente === 1 ? 'responsable del inventario sin ficha' : 'responsables del inventario sin ficha'}`, accion: 'Corregir', ids: [] });
    return l;
  }

  const resumenDe = (todos) => {
    const agentes = todos.filter(a => !a.en_baja);
    return {
    agentes: agentes.filter(a => a.estado !== 'candidato').length,
    candidatos: agentes.filter(a => a.estado === 'candidato').length,
    en_ingreso: agentes.filter(a => a.estado === 'tomado').length,
    con_equipo: agentes.filter(a => a.equipos > 0).length,
    con_correo: agentes.filter(a => a.correo === 'ok').length,
    // Listos para trabajar: con equipo, correo y las credenciales de los tres
    // sistemas (sin credenciales todavía no puede trabajar)
    listos: agentes.filter(a => a.estado !== 'candidato' && a.equipos > 0 && a.correo === 'ok' && a.sistemas >= a.sistemas_total).length,
    // Para las etiquetas del mapa: "2 esperan correo", "1 baja por cerrar"
    esperan_correo: agentes.filter(a => a.estado !== 'candidato' && a.correo !== 'ok').length,
    en_credenciales: agentes.filter(a => a.turno === 'En credenciales').length,
    vencidos: todos.filter(a => a.vencido).length,
    bajas: todos.filter(a => a.en_baja).length,
  };
  };

  async function equiposDe(edificioId, piso) {
    const params = [edificioId];
    let cond = '';
    if (piso != null) { params.push(piso); cond = `AND COALESCE(NULLIF(TRIM(piso), ''), '${SIN_PISO}') = $2`; }
    const { rows: [e] } = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE persona_id IS NULL)::int AS sin_agente,
              COUNT(*) FILTER (WHERE estado ILIKE 'Disponible%')::int AS disponibles,
              COUNT(*) FILTER (WHERE estado ILIKE 'En revisi%')::int AS en_revision
         FROM equipos WHERE eliminado_en IS NULL AND edificio_id = $1 ${cond}`, params);
    return e;
  }

  // Personas de baja en ese edificio con algo todavía vivo (ver seguimiento.js)
  async function bajasPorCerrar(edificioId) {
    const { rows } = await pool.query(
      `SELECT p.id, p.nombre FROM correo_personas p JOIN correo_oficinas o ON o.id = p.oficina_id
        WHERE o.edificio_id = $1 AND p.estado = 'baja' AND p.baja_iniciada_en IS NOT NULL AND p.baja_cerrada_en IS NULL
        ORDER BY p.baja_iniciada_en`, [edificioId]).catch(() => ({ rows: [] }));
    return rows;
  }

  async function inventarioSinAgente(edificioId) {
    const { rows: [x] } = await pool.query(
      `SELECT COUNT(DISTINCT UPPER(TRIM(responsable)))::int AS n FROM equipos
        WHERE eliminado_en IS NULL AND persona_id IS NULL AND edificio_id = $1 AND TRIM(COALESCE(responsable,'')) <> ''
          AND UPPER(TRIM(responsable)) NOT IN (SELECT UPPER(texto) FROM responsables_ignorados)`, [edificioId]);
    return x.n;
  }

  // GET /edificios — punto de partida
  r.get('/edificios', async (req, res) => {
    try {
      const { rows: eds } = await pool.query(
        `SELECT id, nombre, sigla FROM edificios ${fijo(req) != null ? 'WHERE id = $1' : ''} ORDER BY nombre`,
        fijo(req) != null ? [fijo(req)] : []);
      const todos = await agentesDe(fijo(req));
      const out = [];
      for (const e of eds) {
        const ag = todos.filter(a => a.edificio_id === e.id);
        const eq = await equiposDe(e.id);
        out.push({ ...e, resumen: resumenDe(ag), equipos: eq, pisos: new Set(ag.map(a => a.piso)).size,
          pendientes: pendientesDe(ag, { equiposRevision: eq.en_revision, bajas: await bajasPorCerrar(e.id) }).map(({ ids, ...p }) => p) });
      }
      res.json(out);
    } catch (err) { error500(res, err); }
  });

  // GET /edificios/:id — pisos del edificio
  r.get('/edificios/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (!puedeVer(req, id)) return res.status(403).json({ error: 'Solo puedes ver tu edificio' });
      const { rows: [edificio] } = await pool.query('SELECT id, nombre, sigla FROM edificios WHERE id = $1', [id]);
      if (!edificio) return res.status(404).json({ error: 'El edificio no existe' });
      const ag = await agentesDe(id);
      const eq = await equiposDe(id);
      const { rows: pisosEq } = await pool.query(
        `SELECT DISTINCT COALESCE(NULLIF(TRIM(piso), ''), '${SIN_PISO}') AS piso FROM equipos
          WHERE eliminado_en IS NULL AND edificio_id = $1 AND COALESCE(piso,'') <> 'BODEGA'`, [id]);
      const nombres = [...new Set([...ag.map(a => a.piso), ...pisosEq.map(p => p.piso)])].sort(ordenPiso);
      const pisos = [];
      for (const piso of nombres) {
        const delPiso = ag.filter(a => a.piso === piso);
        pisos.push({ piso, resumen: resumenDe(delPiso), mesas: new Set(delPiso.map(a => a.mesa)).size,
          equipos: await equiposDe(id, piso), pendientes: pendientesDe(delPiso).map(({ ids, ...p }) => p) });
      }
      res.json({ edificio, resumen: resumenDe(ag), equipos: eq, pisos,
        pendientes: pendientesDe(ag, { equiposRevision: eq.en_revision, inventarioSinAgente: await inventarioSinAgente(id), bajas: await bajasPorCerrar(id) }),
        agentes: ag });
    } catch (err) { error500(res, err); }
  });

  // GET /edificios/:id/pisos/:piso — mesas del piso
  r.get('/edificios/:id/pisos/:piso', async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (!puedeVer(req, id)) return res.status(403).json({ error: 'Solo puedes ver tu edificio' });
      const { rows: [edificio] } = await pool.query('SELECT id, nombre, sigla FROM edificios WHERE id = $1', [id]);
      if (!edificio) return res.status(404).json({ error: 'El edificio no existe' });
      const piso = req.params.piso;
      const ag = (await agentesDe(id)).filter(a => a.piso === piso);
      const eq = await equiposDe(id, piso);
      const mesas = [...new Set(ag.map(a => a.mesa))].sort((a, b) => (a === SIN_MESA) - (b === SIN_MESA) || ordenTexto(a, b)).map(mesa => {
        const de = ag.filter(a => a.mesa === mesa);
        const tl = de.find(a => a.jerarquia === 'Team Leader');
        return { mesa, area: [...new Set(de.map(a => a.area).filter(Boolean))].join(', '), team_leader: tl?.nombre || de.find(a => a.team_leader)?.team_leader || '',
          resumen: resumenDe(de), pendientes: pendientesDe(de).map(({ ids, ...p }) => p) };
      });
      res.json({ edificio, piso, resumen: resumenDe(ag), equipos: eq, mesas,
        pendientes: pendientesDe(ag, { equiposRevision: eq.en_revision }), agentes: ag });
    } catch (err) { error500(res, err); }
  });

  // GET /edificios/:id/pisos/:piso/mesas/:mesa — agentes de la mesa
  r.get('/edificios/:id/pisos/:piso/mesas/:mesa', async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (!puedeVer(req, id)) return res.status(403).json({ error: 'Solo puedes ver tu edificio' });
      const { rows: [edificio] } = await pool.query('SELECT id, nombre, sigla FROM edificios WHERE id = $1', [id]);
      if (!edificio) return res.status(404).json({ error: 'El edificio no existe' });
      const { piso, mesa } = req.params;
      const rango = { 'Head': 0, 'Responsable de área': 1, 'Team Leader': 2, 'Agente': 3 };
      const ag = (await agentesDe(id)).filter(a => a.piso === piso && a.mesa === mesa)
        .sort((a, b) => (rango[a.jerarquia] ?? 9) - (rango[b.jerarquia] ?? 9) || ordenTexto(a.nombre, b.nombre));
      res.json({ edificio, piso, mesa, resumen: resumenDe(ag), pendientes: pendientesDe(ag), agentes: ag });
    } catch (err) { error500(res, err); }
  });

  // GET /ubicacion/agente/:id y /ubicacion/equipo/:id — para las migas
  r.get('/ubicacion/agente/:id', async (req, res) => {
    try {
      const { rows: [p] } = await pool.query(
        `SELECT p.id, p.nombre, p.equipo AS mesa, COALESCE(NULLIF(TRIM(p.piso), ''), '${SIN_PISO}') AS piso, e.id AS edificio_id, e.nombre AS edificio
           FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
          WHERE p.id = $1`, [parseInt(req.params.id)]);
      if (!p) return res.status(404).json({ error: 'No existe' });
      res.json({ ...p, mesa: p.mesa || SIN_MESA, codigo: codigoAgente(p.id) });
    } catch (err) { error500(res, err); }
  });
  r.get('/ubicacion/equipo/:id', async (req, res) => {
    try {
      const { rows: [q] } = await pool.query(
        `SELECT q.id, q.id_activo, q.edificio_id, e.nombre AS edificio, COALESCE(NULLIF(TRIM(q.piso), ''), '${SIN_PISO}') AS piso,
                q.persona_id, p.nombre AS agente, p.equipo AS mesa
           FROM equipos q LEFT JOIN edificios e ON e.id = q.edificio_id LEFT JOIN correo_personas p ON p.id = q.persona_id
          WHERE q.id = $1`, [parseInt(req.params.id)]);
      if (!q) return res.status(404).json({ error: 'No existe' });
      if (!puedeVer(req, q.edificio_id)) return res.status(403).json({ error: 'Ese equipo no es de tu edificio' });
      res.json({ ...q, mesa: q.persona_id ? (q.mesa || SIN_MESA) : null });
    } catch (err) { error500(res, err); }
  });

  // GET /buscar?q= — búsqueda universal. Toda coincidencia lleva a una ficha
  // (agente o equipo) dentro del recorrido.
  r.get('/buscar', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (q.length < 2) return res.json([]);
      const like = `%${q}%`;
      const params = [like];
      const scope = fijo(req);
      const out = [];
      const codigo = /^ag-?0*(\d+)$/i.exec(q);
      const { rows: personas } = await pool.query(
        `SELECT p.id, p.nombre, p.nombre_real, p.doc_numero, p.estado, p.jerarquia, p.equipo AS mesa, p.piso, e.nombre AS edificio, o.edificio_id
           FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id LEFT JOIN edificios e ON e.id = o.edificio_id
          WHERE (p.nombre ILIKE $1 OR p.nombre_real ILIKE $1 OR p.nombre_interno ILIKE $1
                 OR REGEXP_REPLACE(COALESCE(p.doc_numero,''), '[^0-9A-Za-z]', '', 'g') ILIKE REGEXP_REPLACE($1, '[^0-9A-Za-z%]', '', 'g')
                 ${codigo ? `OR p.id = ${parseInt(codigo[1])}` : ''}
                 OR EXISTS (SELECT 1 FROM correo_cuentas c WHERE c.persona_id = p.id AND c.direccion ILIKE $1))
            ${scope != null ? `AND o.edificio_id = ${Number(scope)}` : ''}
          ORDER BY (p.estado = ANY('{activo,tomado}')) DESC, p.nombre LIMIT 12`, params);
      for (const p of personas) {
        const dondeEsta = [p.edificio, p.piso, p.mesa].filter(Boolean).join(' › ');
        out.push({ tipo: 'agente', id: p.id, titulo: p.nombre, codigo: codigoAgente(p.id),
          detalle: [p.jerarquia, dondeEsta, p.estado !== 'activo' ? p.estado.replace('_', ' ') : ''].filter(Boolean).join(' · '),
          ruta: `/agentes/${p.id}` });
      }
      const { rows: equipos } = await pool.query(
        `SELECT q.id, q.id_activo, q.id_activo_anterior, q.numero_serie, q.marca_modelo, q.estado, q.piso, e.nombre AS edificio, p.nombre AS agente
           FROM equipos q LEFT JOIN edificios e ON e.id = q.edificio_id LEFT JOIN correo_personas p ON p.id = q.persona_id
          WHERE q.eliminado_en IS NULL AND (q.id_activo ILIKE $1 OR q.id_activo_anterior ILIKE $1 OR q.numero_serie ILIKE $1 OR q.marca_modelo ILIKE $1)
            ${scope != null ? `AND q.edificio_id = ${Number(scope)}` : ''}
          ORDER BY q.id_activo LIMIT 8`, params);
      for (const e of equipos) {
        out.push({ tipo: 'equipo', id: e.id, titulo: `${e.id_activo || 'Sin ID'} · ${e.marca_modelo || 'Equipo'}`,
          detalle: [e.agente ? `de ${e.agente}` : 'sin asignar', [e.edificio, e.piso].filter(Boolean).join(' › '), e.estado].filter(Boolean).join(' · '),
          ruta: `/equipos/${e.id}` });
      }
      if (/^#?\d+$/.test(q)) {
        const { rows: [t] } = await pool.query(
          `SELECT t.id, t.persona_id, t.equipo_id, t.descripcion FROM tickets t WHERE t.id = $1 ${scope != null ? `AND t.edificio_id = ${Number(scope)}` : ''}`,
          [parseInt(q.replace('#', ''))]);
        if (t) out.push({ tipo: 'ticket', id: t.id, titulo: `Ticket #${t.id}`, detalle: String(t.descripcion || '').slice(0, 80),
          ruta: `/tickets/${t.id}` });
      }
      res.json(out);
    } catch (err) { error500(res, err); }
  });

  return r;
};
