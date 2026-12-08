// ── Avisos por Telegram ───────────────────────────────────────────────────────
// Escucha los eventos del sistema (eventos.js) y los convierte en mensajes a
// los destinos configurados en Integraciones → Telegram:
//   - agente_tomado            → pedido de credenciales (CRM, CROCO, VOISO) y pedido de equipos a IT
//   - agente_paso_completado / agente_listo → avance, como respuesta al pedido original
//   - agente_no_tomado / agente_baja       → revocar accesos y recuperar equipos
//   - ticket_creado            → IT del edificio
//   - correo_pedido            → grupo de correos (gestores)
//   - alertas_registro         → resumen diario de alertas de consistencia
//
// Un destino recibe un evento si está activo, lo tiene en sus eventos y su
// edificio coincide (sin edificio = todos). El texto depende del tipo del
// destino: el mismo "agente tomado" es un pedido de credenciales para el
// grupo de credenciales y un pedido de equipos para IT.
//
// Nada de esto puede romper la operación que emitió el evento: todo error se
// registra en telegram_mensajes y en consola, nunca se propaga.
const express = require('express');
const telegram = require('./telegram');
const { escuchar } = require('./eventos');
const personasReg = require('./personas');

const e = telegram.escapar;

const TIPOS = {
  credenciales: 'Credenciales (CRM, CROCO, VOISO)',
  equipos_it:   'Pedido de equipos a IT',
  it_edificio:  'IT del edificio',
  correos:      'Correos (gestores)',
  general:      'General',
};

const EVENTOS = {
  agente_tomado:          'Agente listo para credenciales (con su correo)',
  credenciales_listas:    'Credenciales cargadas (con el tiempo que tomó)',
  agente_paso_completado: 'Paso del ingreso completado',
  agente_listo:           'Agente listo',
  agente_no_tomado:       'Agente no tomado',
  agente_baja:            'Baja de agente (revocar accesos)',
  baja_cerrada:           'Baja completada (con el tiempo que tomó)',
  seguimiento_vencido:    'Algo se demoró (correo, credenciales o revocación)',
  ticket_creado:          'Ticket creado',
  ticket_resuelto:        'Ticket resuelto',
  agente_actualizado:     'Cambio de datos de un agente (jerarquía, área, mesa, Team Leader)',
  agente_sistema:         'Acceso a un sistema activado, cambiado o revocado',
  equipo_asignado:        'Equipo o accesorio entregado a un agente',
  equipo_devuelto:        'Equipo o accesorio devuelto',
  correo_pedido:          'Pedido de correo',
  alertas_registro:       'Resumen de alertas',
};

// Eventos que se marcan solos al elegir el tipo (se pueden cambiar)
const EVENTOS_POR_TIPO = {
  credenciales: ['agente_tomado', 'credenciales_listas', 'agente_no_tomado', 'agente_baja', 'baja_cerrada', 'seguimiento_vencido'],
  equipos_it:   ['agente_tomado', 'credenciales_listas', 'agente_no_tomado', 'agente_baja', 'baja_cerrada', 'seguimiento_vencido', 'equipo_asignado', 'equipo_devuelto'],
  it_edificio:  ['agente_tomado', 'credenciales_listas', 'agente_no_tomado', 'agente_baja', 'baja_cerrada', 'seguimiento_vencido', 'ticket_creado', 'alertas_registro',
                 'ticket_resuelto', 'agente_actualizado', 'agente_sistema', 'equipo_asignado', 'equipo_devuelto'],
  correos:      ['correo_pedido'],
  general:      ['alertas_registro'],
};

// Eventos que siguen el hilo del pedido "agente_tomado" de la misma persona
const DE_SEGUIMIENTO = new Set(['agente_paso_completado', 'agente_listo', 'credenciales_listas', 'agente_no_tomado', 'agente_baja', 'baja_cerrada', 'seguimiento_vencido']);

// Datos inventados para probar cada aviso (nadie real; "AG-0000")
const AG = { persona_id: null, nombre: 'Agente de Prueba', codigo: 'AG-0000', edificio: 'Edificio de prueba', piso: 'PISO 1', mesa: 'Mesa 1' };
const MUESTRAS = {
  agente_tomado: { ...AG, sistemas: ['CRM', 'CROCO', 'VOISO', 'THEATLANT'], team_leader: 'Líder de Prueba', correo: 'agente.prueba@dominio-ejemplo.com', equipo: 'LAP-0000 · Equipo de prueba', ticket_id: 1234 },
  credenciales_listas: { ...AG, sistemas: [{ nombre: 'CRM', usuario: 'agente.prueba' }, { nombre: 'CROCO', usuario: 'agente.prueba' }, { nombre: 'VOISO', usuario: 'agente.prueba', extension: '1000' }], duracion: '25 min', ticket_id: 1234 },
  agente_paso_completado: { ...AG, paso: 'Capacitación' },
  agente_listo: { ...AG },
  agente_no_tomado: { ...AG, motivo: 'No se presentó' },
  agente_baja: { ...AG, motivo: 'Renuncia voluntaria', ticket_id: 1234, correos: ['agente.prueba@dominio-ejemplo.com'], equipos: ['LAP-0000'] },
  baja_cerrada: { ...AG, duracion: '45 min' },
  seguimiento_vencido: { ...AG, que: 'credenciales', ticket_id: 1234, duracion: '1 h 10 min' },
  ticket_creado: { ticket_id: 1234, edificio: AG.edificio, tipo: 'Entrega de mouse + Entrega de audífonos', agente: 'AG-0000 Agente de Prueba', equipo: 'LAP-0000', resultado: 'Abierto · prioridad media' },
  ticket_resuelto: { ticket_id: 1234, edificio: AG.edificio, tipo: 'Entrega de mouse', agente: 'AG-0000 Agente de Prueba', equipo: 'LAP-0000', duracion: '12 min', nota: 'Entregado en el puesto' },
  agente_actualizado: { ...AG, cambios: [{ campo: 'Jerarquía', antes: 'Agente', despues: 'Team Leader' }, { campo: 'Mesa', antes: 'Mesa 1', despues: 'Mesa 2' }] },
  agente_sistema: { ...AG, sistema: 'THEATLANT', accion: 'acceso agregado', usuario_sistema: 'agente.prueba', estado: 'Activo' },
  equipo_asignado: { ...AG, equipo: 'LAP-0000 · Equipo de prueba' },
  equipo_devuelto: { ...AG, equipo: 'LAP-0000 · Equipo de prueba', destino: 'En bodega, disponible' },
  correo_pedido: { ...AG, direccion: 'agente.prueba@dominio-ejemplo.com' },
  alertas_registro: { edificio: AG.edificio, items: [{ titulo: '3 responsables del inventario sin ficha', detalle: 'Ejemplo de alerta' }] },
};
const ENCABEZADO_PRUEBA = '🧪 <b>PRUEBA</b> — no es un aviso real\n\n';

const HORA_RX = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHAT_RX = /^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/;
const ZONA = process.env.TELEGRAM_ZONA_HORARIA || Intl.DateTimeFormat().resolvedOptions().timeZone;

// ── Textos ───────────────────────────────────────────────────────────────────
const linea = (etiqueta, valor) => (valor == null || valor === '' ? null : `${etiqueta}: <b>${e(valor)}</b>`);
const unir  = (...ls) => ls.flat().filter(Boolean).join('\n');
const agente = (p) => `<b>${e(p.nombre || 'Sin nombre')}</b>${p.codigo ? ` (${e(p.codigo)})` : ''}`;
const ubicacion = (p) => [p.edificio, p.piso != null && p.piso !== '' ? (/^piso/i.test(String(p.piso)) ? p.piso : `Piso ${p.piso}`) : null, p.mesa ? `Mesa ${p.mesa}` : null].filter(Boolean).join(' · ');
const pie = (p) => (p.usuario ? `<i>Desde OfficeTech, por ${e(p.usuario)}</i>` : '<i>Desde OfficeTech</i>');
const esIT = (tipo) => tipo === 'equipos_it' || tipo === 'it_edificio';

function textoAlertas(p) {
  const items = Array.isArray(p.items) ? p.items : [];
  if (!items.length) return null;
  return unir(
    `<b>Alertas de consistencia${p.edificio ? ` · ${e(p.edificio)}` : ' · todos los edificios'}</b>`,
    items.slice(0, 30).map(it => `• <b>${e(it.titulo)}</b>${it.detalle ? `: ${e(it.detalle)}` : ''}`),
    items.length > 30 ? `…y ${items.length - 30} más` : null,
    '<i>Se corrigen en OfficeTech → Correos → Revisor.</i>',
  );
}

// Devuelve el texto para (evento, tipo de destino), o null si ese destino no
// tiene nada que decir de ese evento.
function plantilla(evento, tipo, p) {
  switch (evento) {
    case 'agente_tomado': {
      // El agente ya tiene correo: el encargado de credenciales puede empezar.
      // Si el correo llegó después del alta, se dice cuánto tardó.
      const ticket = p.ticket_id ? `Ticket <b>#${e(p.ticket_id)}</b> abierto y <b>a la espera</b>.` : null;
      const titulo = p.correo_tardio ? '<b>Correo listo: proceder con credenciales</b>' : '<b>Nuevo agente creado</b>';
      const correo = linea('Correo', p.correo);
      const tardo = p.correo_tardio && p.duracion_correo ? `El correo se creó en <b>${e(p.duracion_correo)}</b> desde el alta.` : null;
      if (tipo === 'credenciales') return unir(
        titulo,
        `Agente: ${agente(p)}`, linea('Ubicación', ubicacion(p)), linea('Team Leader', p.team_leader), correo, tardo,
        `Proceder con la asignación de credenciales de: ${(Array.isArray(p.sistemas) && p.sistemas.length ? p.sistemas : ['CRM', 'CROCO', 'VOISO']).map(x => `<b>${e(x)}</b>`).join(', ')}.`,
        ticket, 'Cárguenlas en OfficeTech → Tickets; al terminar el ticket se cierra solo.', pie(p));
      if (esIT(tipo)) return unir(
        titulo,
        `Agente: ${agente(p)}`, linea('Ubicación', ubicacion(p)), linea('Team Leader', p.team_leader), correo, tardo,
        p.equipo ? linea('Equipo asignado', p.equipo) : 'Equipo: <b>todavía no tiene</b>. Preparar su puesto.',
        ticket ? `Credenciales: ${ticket}` : null, pie(p));
      return unir(titulo, `Agente: ${agente(p)}`, linea('Ubicación', ubicacion(p)), linea('Team Leader', p.team_leader), correo, tardo, ticket, pie(p));
    }

    case 'credenciales_listas': {
      const sistemas = Array.isArray(p.sistemas) ? p.sistemas : [];
      return unir(
        '<b>Credenciales listas</b> ✅',
        `Agente: ${agente(p)}`, linea('Edificio', p.edificio),
        sistemas.map(x => `• ${e(x.nombre)}: <b>${e(x.usuario)}</b>${x.extension ? ` (ext. ${e(x.extension)})` : ''}`),
        `Se demoró <b>${e(p.duracion || '—')}</b> en subir las credenciales.`,
        p.ticket_id ? `Ticket #${e(p.ticket_id)} cerrado.` : null, pie(p));
    }

    case 'agente_paso_completado':
      return unir(`<b>Paso completado</b>: ${e(p.paso || '—')}`, `Agente: ${agente(p)}`, pie(p));

    case 'agente_listo':
      return unir('<b>Ingreso completo</b>', `Agente: ${agente(p)} ya tiene todo lo necesario.`, pie(p));

    case 'agente_no_tomado':
      return unir('<b>Agente no tomado</b>', `Agente: ${agente(p)}`, linea('Edificio', p.edificio), linea('Motivo', p.motivo),
        tipo === 'credenciales' ? 'Revocar sus accesos a <b>CRM</b>, <b>CROCO</b> y <b>VOISO</b> (si se llegaron a crear).'
          : esIT(tipo) ? 'Recuperar los equipos y accesorios que tenga asignados.' : null, pie(p));

    case 'agente_baja': {
      // Baja: credenciales revoca, el IT suspende el correo y recupera equipos
      const correos = Array.isArray(p.correos) ? p.correos : [];
      const equipos = Array.isArray(p.equipos) ? p.equipos : [];
      const revocar = p.ticket_id
        ? `🔴 <b>Revocar ya</b> sus accesos a <b>CRM</b>, <b>CROCO</b> y <b>VOISO</b>: ticket <b>#${e(p.ticket_id)}</b> (urgente).`
        : 'No tenía accesos a CRM, CROCO ni VOISO.';
      const it = [
        correos.length ? `Suspender correo: <b>${e(correos.join(', '))}</b>` : null,
        equipos.length ? `Recuperar equipo: <b>${e(equipos.join(', '))}</b>` : null,
      ].filter(Boolean);
      return unir('<b>BAJA de agente</b>', `Agente: ${agente(p)}`, linea('Edificio', p.edificio), linea('Motivo', p.motivo),
        revocar, it.length ? it : null,
        'La baja queda definitiva cuando todo esto esté cerrado.', pie(p));
    }

    case 'baja_cerrada':
      return unir('<b>Baja completada</b> ✅', `Agente: ${agente(p)}`, linea('Edificio', p.edificio),
        'Sin accesos, sin correo activo y sin equipos asignados.',
        `Se cerró en <b>${e(p.duracion || '—')}</b> desde la baja.`, pie(p));

    case 'seguimiento_vencido': {
      const QUE = {
        correo: ['⏰ <b>Correo pendiente</b>', `Lleva <b>${e(p.duracion)}</b> sin correo. Crearlo y cargarlo en OfficeTech → Correos para que se puedan pedir las credenciales.`],
        credenciales: ['⏰ <b>Credenciales sin cargar</b>', `El ticket #${e(p.ticket_id)} lleva <b>${e(p.duracion)}</b> abierto sin que nadie lo tome.`],
        revocacion: ['🔴 <b>Baja sin revocar</b>', `El ticket #${e(p.ticket_id)} lleva <b>${e(p.duracion)}</b>: revocar CRM, CROCO y VOISO.`],
      }[p.que];
      if (!QUE) return null;
      return unir(QUE[0], `Agente: ${agente(p)}`, linea('Edificio', p.edificio), QUE[1], pie(p));
    }

    case 'ticket_creado':
      return unir(
        `<b>Ticket #${e(p.ticket_id)}</b>: ${e(p.tipo || '')}`,
        linea('Edificio', p.edificio), linea('Agente', p.agente), linea('Equipo', p.equipo), linea('Resultado', p.resultado), pie(p));

    case 'ticket_resuelto':
      return unir(
        `<b>Ticket #${e(p.ticket_id)} resuelto</b> ✅ ${e(p.tipo || '')}`,
        linea('Edificio', p.edificio), linea('Agente', p.agente), linea('Equipo', p.equipo),
        p.duracion ? `Se resolvió en <b>${e(p.duracion)}</b>.` : null, linea('Nota', p.nota), pie(p));

    case 'agente_actualizado': {
      const cambios = Array.isArray(p.cambios) ? p.cambios : [];
      if (!cambios.length) return null;
      return unir('<b>Cambio de datos</b>', `Agente: ${agente(p)}`, linea('Ubicación', ubicacion(p)),
        cambios.map(c => `• ${e(c.campo)}: ${c.antes ? `<s>${e(c.antes)}</s> → ` : ''}<b>${e(c.despues || '—')}</b>`), pie(p));
    }

    case 'agente_sistema':
      // Nunca lleva contraseñas: solo el sistema, el usuario y el estado
      return unir(`<b>${e(p.sistema || 'Sistema')}</b>: ${e(p.accion || 'actualizado')}`, `Agente: ${agente(p)}`, linea('Edificio', p.edificio),
        linea('Usuario', p.usuario_sistema), linea('Estado', p.estado), pie(p));

    case 'equipo_asignado':
      return unir('<b>Entrega a un agente</b>', `Agente: ${agente(p)}`, linea('Ubicación', ubicacion(p)),
        linea('Equipo', p.equipo), linea('Accesorio', p.accesorio), pie(p));

    case 'equipo_devuelto':
      return unir('<b>Devolución</b>', p.nombre ? `Agente: ${agente(p)}` : null, linea('Edificio', p.edificio),
        linea('Equipo', p.equipo), linea('Accesorio', p.accesorio), linea('Queda', p.destino), pie(p));

    case 'correo_pedido':
      return unir(
        '<b>Pedido de correo</b>',
        `Para: ${agente(p)}`, linea('Edificio', p.edificio),
        p.direccion ? linea('Dirección', p.direccion) : 'Dirección: <i>por definir</i>', pie(p));

    case 'alertas_registro':
      return textoAlertas(p);

    case 'prueba':
      return unir('<b>Mensaje de prueba</b>', `Este chat quedó configurado como <b>${e(TIPOS[tipo] || tipo)}</b> en OfficeTech.`, pie(p));

    default:
      return null;
  }
}

// ── Resumen de alertas de consistencia ───────────────────────────────────────
// Mismas reglas que GET /api/registro/alertas (server.js): personas sin
// edificio y buzones sin persona son globales; responsables del inventario
// sin ID de agente se cuentan por edificio.
async function calcularAlertas(pool) {
  const { rows: sinEd } = await pool.query(
    `SELECT COUNT(*)::int AS n,
            COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM correo_cuentas c WHERE c.persona_id = p.id))::int AS con_correo
       FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id
      WHERE o.edificio_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM equipos q WHERE q.persona_id = p.id AND q.eliminado_en IS NULL)`);
  const { rows: [{ libres }] } = await pool.query('SELECT COUNT(*)::int AS libres FROM correo_cuentas WHERE persona_id IS NULL');
  const { rows: eqs } = await pool.query(
    `SELECT q.responsable, q.edificio_id, ed.nombre AS edificio
       FROM equipos q LEFT JOIN edificios ed ON ed.id = q.edificio_id
      WHERE q.eliminado_en IS NULL AND q.persona_id IS NULL AND TRIM(COALESCE(q.responsable,'')) <> ''`);
  const { rows: ign } = await pool.query('SELECT clave FROM responsables_ignorados');
  const ignorados = new Set(ign.map(x => x.clave));
  const porEdificio = new Map(); // edificio_id → { edificio, nombres: Map(clave → texto) }
  for (const q of eqs) {
    const k = personasReg.claveResponsable(q.responsable);
    if (!k || ignorados.has(k) || q.edificio_id == null) continue;
    if (!porEdificio.has(q.edificio_id)) porEdificio.set(q.edificio_id, { edificio: q.edificio, nombres: new Map() });
    porEdificio.get(q.edificio_id).nombres.set(k, q.responsable.trim());
  }

  const resumenes = [];
  for (const [edificio_id, { edificio, nombres }] of porEdificio) {
    const lista = [...nombres.values()].sort((a, b) => a.localeCompare(b, 'es'));
    resumenes.push({ edificio_id, edificio, items: [{
      titulo: `${lista.length} responsable${lista.length === 1 ? '' : 's'} del inventario sin ID de agente`,
      detalle: lista.slice(0, 15).join(', ') + (lista.length > 15 ? '…' : ''),
    }] });
  }
  const global = [];
  const [s] = sinEd;
  if (s.n) global.push({ titulo: `${s.n} persona${s.n === 1 ? '' : 's'} sin edificio`, detalle: s.con_correo ? `${s.con_correo} con correo` : '' });
  if (libres) global.push({ titulo: `${libres} buzón${libres === 1 ? '' : 'es'} sin persona`, detalle: '' });
  for (const r of resumenes) global.push({ titulo: r.edificio || `Edificio ${r.edificio_id}`, detalle: r.items[0].titulo });
  resumenes.push({ edificio_id: null, edificio: null, items: global });
  return resumenes;
}

// ── Configuración ────────────────────────────────────────────────────────────
async function leerConfig(pool) {
  const { rows } = await pool.query('SELECT clave, valor FROM telegram_config');
  const c = Object.fromEntries(rows.map(r => [r.clave, r.valor]));
  return {
    resumen_activo: c.resumen_activo === '1',
    resumen_hora: HORA_RX.test(c.resumen_hora || '') ? c.resumen_hora : '08:00',
    ultimo_resumen: c.ultimo_resumen || null,
  };
}
const guardarConfig = (pool, clave, valor) => pool.query(
  `INSERT INTO telegram_config (clave, valor) VALUES ($1,$2) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [clave, String(valor)]);

// Fecha y hora "de pared" en la zona del resumen
function ahoraEnZona() {
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { fecha: `${partes.year}-${partes.month}-${partes.day}`, hora: `${partes.hour}:${partes.minute}` };
}

// ── Envío ────────────────────────────────────────────────────────────────────
function crearAvisos(pool) {
  async function registrar(d, { evento, persona_id = null, texto, estado, error = null, message_id = null, responde_a = null, usuario = null }) {
    const { rows: [m] } = await pool.query(
      `INSERT INTO telegram_mensajes (destino_id, destino_nombre, chat_id, evento, persona_id, texto, estado, error, message_id, responde_a, usuario)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [d?.id ?? null, d?.nombre || '', d?.chat_id ?? null, evento, persona_id, texto, estado,
       error ? String(error).slice(0, 500) : null, message_id, responde_a, usuario]);
    return m;
  }

  // Envía a un destino y deja el registro. Si Telegram avisa que el grupo
  // pasó a supergrupo (cambia el chat_id), se corrige el destino y se
  // reintenta una vez.
  async function enviarA(d, evento, texto, { persona_id = null, responderA = null, usuario = null } = {}) {
    let chatId = d.chat_id;
    for (let vuelta = 0; vuelta < 2; vuelta++) {
      try {
        const r = await telegram.enviarMensaje({ chatId, texto, hiloId: d.hilo_id, responderA });
        return await registrar({ ...d, chat_id: chatId }, { evento, persona_id, texto, estado: r.estado, message_id: r.message_id, responde_a: responderA, usuario });
      } catch (err) {
        const nuevo = err.parametros?.migrate_to_chat_id;
        if (nuevo && vuelta === 0) {
          chatId = String(nuevo);
          await pool.query('UPDATE telegram_destinos SET chat_id = $1 WHERE id = $2', [chatId, d.id]).catch(() => {});
          continue;
        }
        console.error(`[telegram] ${evento} → ${d.nombre}:`, telegram.sinToken(err.message));
        return registrar({ ...d, chat_id: chatId }, { evento, persona_id, texto, estado: 'error', error: telegram.sinToken(err.message), responde_a: responderA, usuario })
          .catch(e2 => { console.error('[telegram] no se pudo registrar el error:', e2.message); return null; });
      }
    }
  }

  // Completa lo que el emisor no mandó (nombre del edificio, código AG)
  async function completar(p) {
    const out = { ...p };
    if (out.persona_id != null && !out.codigo) out.codigo = personasReg.codigoAgente(out.persona_id);
    if (out.edificio_id != null && !out.edificio) {
      const { rows: [ed] } = await pool.query('SELECT nombre FROM edificios WHERE id = $1', [out.edificio_id]);
      out.edificio = ed?.nombre || null;
    }
    return out;
  }

  async function destinosPara(evento, edificioId) {
    // El resumen va solo al destino de ese edificio (o, el global, a los
    // destinos sin edificio); el resto de eventos también llega a los
    // destinos sin edificio.
    const filtroEd = evento === 'alertas_registro'
      ? 'edificio_id IS NOT DISTINCT FROM $2::int'
      : '(edificio_id IS NULL OR edificio_id = $2::int)';
    const { rows } = await pool.query(
      `SELECT * FROM telegram_destinos WHERE activo AND $1 = ANY(eventos) AND ${filtroEd} ORDER BY id`,
      [evento, edificioId ?? null]);
    return rows;
  }

  // Pedido original al que responder (el último "agente_tomado" de esa
  // persona que llegó a Telegram por ese mismo destino)
  async function pedidoOriginal(destinoId, personaId) {
    if (personaId == null) return null;
    const { rows: [m] } = await pool.query(
      `SELECT message_id FROM telegram_mensajes
        WHERE destino_id = $1 AND persona_id = $2 AND evento = 'agente_tomado' AND message_id IS NOT NULL
        ORDER BY id DESC LIMIT 1`, [destinoId, personaId]);
    return m?.message_id ?? null;
  }

  async function notificar(evento, payload = {}) {
    try {
      const p = await completar(payload);
      const destinos = await destinosPara(evento, p.edificio_id);
      const enviados = [];
      for (const d of destinos) {
        const texto = plantilla(evento, d.tipo, p);
        if (!texto) continue;
        const responderA = DE_SEGUIMIENTO.has(evento) ? await pedidoOriginal(d.id, p.persona_id) : null;
        enviados.push(await enviarA(d, evento, texto, { persona_id: p.persona_id ?? null, responderA, usuario: p.usuario || null }));
      }
      return enviados.filter(Boolean);
    } catch (err) {
      console.error(`[telegram] ${evento}:`, telegram.sinToken(err.message));
      return [];
    }
  }

  async function enviarResumen() {
    const resumenes = await calcularAlertas(pool);
    const enviados = [];
    for (const r of resumenes) enviados.push(...await notificar('alertas_registro', r));
    return enviados;
  }

  // Resumen diario: revisa cada minuto. La fecha se "reclama" en la BD antes
  // de enviar, así un reinicio (o dos procesos) no lo duplica.
  async function revisarResumen() {
    try {
      const cfg = await leerConfig(pool);
      if (!cfg.resumen_activo) return;
      const { fecha, hora } = ahoraEnZona();
      if (hora < cfg.resumen_hora || cfg.ultimo_resumen === fecha) return;
      const { rowCount } = await pool.query(
        `INSERT INTO telegram_config (clave, valor) VALUES ('ultimo_resumen', $1)
         ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor WHERE telegram_config.valor <> EXCLUDED.valor`, [fecha]);
      if (!rowCount) return;
      await enviarResumen();
    } catch (err) {
      console.error('[telegram] resumen diario:', telegram.sinToken(err.message));
    }
  }

  return { notificar, enviarA, enviarResumen, revisarResumen };
}

// ── Arranque: suscripciones y reloj del resumen ──────────────────────────────
let iniciado = null;
function iniciar(pool) {
  if (iniciado) return iniciado;
  const avisos = crearAvisos(pool);
  // Una sola vez: los destinos del IT que ya existían también reciben los
  // avisos nuevos (cambios de agentes, accesos, entregas y tickets resueltos)
  (async () => {
    const CLAVE = 'telegram_avisos_it_v2';
    const ya = await pool.query('SELECT 1 FROM migraciones_datos WHERE clave = $1', [CLAVE]).catch(() => null);
    if (!ya || ya.rowCount) return;
    for (const tipo of ['it_edificio', 'equipos_it']) {
      await pool.query(`UPDATE telegram_destinos SET eventos = ARRAY(SELECT DISTINCT unnest(eventos || $1::text[])) WHERE tipo = $2`,
        [EVENTOS_POR_TIPO[tipo], tipo]);
    }
    await pool.query('INSERT INTO migraciones_datos (clave) VALUES ($1) ON CONFLICT DO NOTHING', [CLAVE]);
  })().catch(err => console.error('[telegram] no se pudieron sumar los avisos nuevos:', err.message));
  for (const ev of Object.keys(EVENTOS)) escuchar(ev, (p) => avisos.notificar(ev, p));
  const reloj = setInterval(avisos.revisarResumen, 60 * 1000);
  reloj.unref();
  setTimeout(avisos.revisarResumen, 5000).unref();
  console.log(`[telegram] avisos activos (modo ${telegram.modo()}${telegram.modo() === 'simulado' ? ': sin TELEGRAM_BOT_TOKEN, no se envía nada' : ''}).`);
  iniciado = avisos;
  return avisos;
}

// ── API de administración (/api/telegram, solo admin) ────────────────────────
function router({ pool, error500 }) {
  const r = express.Router();
  const avisos = () => iniciado || crearAvisos(pool);

  async function validarDestino(b) {
    const out = {
      nombre: String(b.nombre || '').trim().slice(0, 80),
      chat_id: String(b.chat_id || '').trim(),
      hilo_id: b.hilo_id === '' || b.hilo_id == null ? null : parseInt(b.hilo_id),
      tipo: b.tipo,
      edificio_id: b.edificio_id === '' || b.edificio_id == null ? null : parseInt(b.edificio_id),
      eventos: Array.isArray(b.eventos) ? [...new Set(b.eventos.filter(x => EVENTOS[x]))] : [],
      activo: b.activo !== false,
      nota: String(b.nota || '').trim().slice(0, 300),
    };
    if (!out.nombre) return { error: 'Ponle un nombre al destino' };
    if (!TIPOS[out.tipo]) return { error: 'Elige el tipo de destino' };
    if (!CHAT_RX.test(out.chat_id)) return { error: 'Elige el chat (usa "Detectar grupos")' };
    if (out.hilo_id != null && !(Number.isInteger(out.hilo_id) && out.hilo_id > 0)) return { error: 'Tema inválido' };
    if (out.edificio_id != null) {
      if (!Number.isInteger(out.edificio_id)) return { error: 'Edificio inválido' };
      const { rows } = await pool.query('SELECT 1 FROM edificios WHERE id = $1', [out.edificio_id]);
      if (!rows.length) return { error: 'Ese edificio no existe' };
    }
    if (out.tipo === 'it_edificio' && out.edificio_id == null) return { error: 'El IT del edificio necesita su edificio' };
    if (!out.eventos.length) return { error: 'Elige al menos un aviso' };
    return { destino: out };
  }

  r.get('/estado', async (req, res) => {
    try {
      let bot = null, error = null;
      try { bot = await telegram.datosBot(); } catch (err) { error = telegram.sinToken(err.message); }
      res.json({
        modo: telegram.modo(), bot, error, zona: ZONA,
        config: await leerConfig(pool),
        tipos: TIPOS, eventos: EVENTOS, eventosPorTipo: EVENTOS_POR_TIPO,
      });
    } catch (err) { error500(res, err); }
  });

  r.put('/config', async (req, res) => {
    try {
      const { resumen_activo, resumen_hora } = req.body || {};
      if (resumen_hora !== undefined && !HORA_RX.test(String(resumen_hora))) return res.status(400).json({ error: 'Hora inválida' });
      if (resumen_activo !== undefined) await guardarConfig(pool, 'resumen_activo', resumen_activo ? '1' : '0');
      if (resumen_hora !== undefined) await guardarConfig(pool, 'resumen_hora', resumen_hora);
      res.json(await leerConfig(pool));
    } catch (err) { error500(res, err); }
  });

  r.get('/destinos', async (req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT d.*, ed.nombre AS edificio,
                (SELECT MAX(creado_en) FROM telegram_mensajes m WHERE m.destino_id = d.id) AS ultimo_mensaje
           FROM telegram_destinos d LEFT JOIN edificios ed ON ed.id = d.edificio_id ORDER BY d.nombre, d.id`);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  r.post('/destinos', async (req, res) => {
    try {
      const v = await validarDestino(req.body || {});
      if (v.error) return res.status(400).json({ error: v.error });
      const d = v.destino;
      const { rows: [row] } = await pool.query(
        `INSERT INTO telegram_destinos (nombre, chat_id, hilo_id, tipo, edificio_id, eventos, activo, nota)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [d.nombre, d.chat_id, d.hilo_id, d.tipo, d.edificio_id, d.eventos, d.activo, d.nota]);
      res.status(201).json(row);
    } catch (err) { error500(res, err); }
  });

  r.put('/destinos/:id', async (req, res) => {
    try {
      const v = await validarDestino(req.body || {});
      if (v.error) return res.status(400).json({ error: v.error });
      const d = v.destino;
      const { rows: [row] } = await pool.query(
        `UPDATE telegram_destinos SET nombre=$1, chat_id=$2, hilo_id=$3, tipo=$4, edificio_id=$5, eventos=$6, activo=$7, nota=$8
          WHERE id = $9 RETURNING *`,
        [d.nombre, d.chat_id, d.hilo_id, d.tipo, d.edificio_id, d.eventos, d.activo, d.nota, parseInt(req.params.id)]);
      if (!row) return res.status(404).json({ error: 'Destino no encontrado' });
      res.json(row);
    } catch (err) { error500(res, err); }
  });

  r.delete('/destinos/:id', async (req, res) => {
    try {
      const { rowCount } = await pool.query('DELETE FROM telegram_destinos WHERE id = $1', [parseInt(req.params.id)]);
      if (!rowCount) return res.status(404).json({ error: 'Destino no encontrado' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  r.post('/destinos/:id/prueba', async (req, res) => {
    try {
      const { rows: [d] } = await pool.query('SELECT * FROM telegram_destinos WHERE id = $1', [parseInt(req.params.id)]);
      if (!d) return res.status(404).json({ error: 'Destino no encontrado' });
      const usuario = req.user?.nombre || req.user?.usuario || null;
      const m = await avisos().enviarA(d, 'prueba', plantilla('prueba', d.tipo, { usuario }), { usuario });
      res.json(m);
    } catch (err) { error500(res, err); }
  });

  // GET /muestras — cómo se ve cada aviso y qué destinos lo reciben (no envía nada)
  r.get('/muestras', async (req, res) => {
    try {
      const { rows: destinos } = await pool.query('SELECT id, nombre, tipo, edificio_id, eventos, activo FROM telegram_destinos ORDER BY id');
      const usuario = req.user?.nombre || req.user?.usuario || null;
      res.json(Object.keys(EVENTOS).map(ev => ({
        evento: ev, nombre: EVENTOS[ev],
        destinos: destinos.filter(d => d.activo && (d.eventos || []).includes(ev)).map(d => ({ id: d.id, nombre: d.nombre, tipo: d.tipo })),
        // Texto tal como le llega a cada tipo de destino (cambia según el tipo)
        textos: Object.keys(TIPOS).map(t => ({ tipo: t, texto: plantilla(ev, t, { ...MUESTRAS[ev], usuario }) })).filter(x => x.texto),
      })));
    } catch (err) { error500(res, err); }
  });

  // POST /muestras/enviar — manda a Telegram un mensaje de PRUEBA por cada
  // aviso que tiene marcado cada destino activo. Solo admin. Entre mensajes
  // al mismo chat se espera ~1,1 s (límite de Telegram por grupo).
  r.post('/muestras/enviar', async (req, res) => {
    try {
      if (req.user?.rol !== 'admin') return res.status(403).json({ error: 'Solo un administrador puede enviar la prueba' });
      const pedidos = Array.isArray(req.body?.eventos) && req.body.eventos.length ? req.body.eventos.filter(x => EVENTOS[x]) : Object.keys(EVENTOS);
      const { rows: destinos } = await pool.query('SELECT * FROM telegram_destinos WHERE activo ORDER BY id');
      const usuario = req.user?.nombre || req.user?.usuario || null;
      const resultados = [];
      for (const d of destinos) {
        for (const ev of pedidos) {
          if (!(d.eventos || []).includes(ev)) { resultados.push({ evento: ev, destino_id: d.id, destino: d.nombre, estado: 'no_suscrito' }); continue; }
          const texto = plantilla(ev, d.tipo, { ...MUESTRAS[ev], usuario });
          if (!texto) { resultados.push({ evento: ev, destino_id: d.id, destino: d.nombre, estado: 'sin_texto' }); continue; }
          const m = await avisos().enviarA(d, 'prueba', ENCABEZADO_PRUEBA + texto, { usuario });
          resultados.push({ evento: ev, destino_id: d.id, destino: d.nombre, estado: m?.estado || 'error', error: m?.error || null });
          await new Promise(r2 => setTimeout(r2, 1100));
        }
      }
      res.json({ modo: telegram.modo(), destinos: destinos.length, resultados });
    } catch (err) { error500(res, err); }
  });

  r.get('/detectar', async (req, res) => {
    try {
      if (telegram.modo() === 'simulado') {
        return res.json({ modo: 'simulado', chats: [], aviso: 'Sin TELEGRAM_BOT_TOKEN no se pueden detectar grupos.' });
      }
      res.json({ modo: 'real', chats: await telegram.detectarChats() });
    } catch (err) {
      // Error de Telegram (p. ej. hay un webhook configurado): se muestra tal cual, sin el token
      res.status(502).json({ error: `Telegram: ${telegram.sinToken(err.message)}` });
    }
  });

  r.post('/resumen/enviar', async (req, res) => {
    try {
      const enviados = await avisos().enviarResumen();
      res.json({ enviados: enviados.length, mensajes: enviados });
    } catch (err) { error500(res, err); }
  });

  r.get('/mensajes', async (req, res) => {
    try {
      const limite = Math.min(500, Math.max(1, parseInt(req.query.limite) || 100));
      const params = [];
      let where = 'TRUE';
      if (['enviado', 'simulado', 'error'].includes(req.query.estado)) { params.push(req.query.estado); where += ` AND estado = $${params.length}`; }
      if (EVENTOS[req.query.evento] || req.query.evento === 'prueba') { params.push(req.query.evento); where += ` AND evento = $${params.length}`; }
      params.push(limite);
      const { rows } = await pool.query(
        `SELECT id, destino_id, destino_nombre, evento, persona_id, texto, estado, error, message_id, responde_a, usuario, creado_en
           FROM telegram_mensajes WHERE ${where} ORDER BY id DESC LIMIT $${params.length}`, params);
      res.json(rows);
    } catch (err) { error500(res, err); }
  });

  return r;
}

module.exports = { iniciar, router, plantilla, calcularAlertas, TIPOS, EVENTOS };
