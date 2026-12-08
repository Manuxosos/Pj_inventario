// ── Eventos del sistema ──────────────────────────────────────────────────────
// Bus interno para que un módulo avise "pasó X" sin conocer a quién le importa
// (por ejemplo Telegram). Quien emite no espera ni falla si un oyente falla.
//
// Eventos conocidos (payload):
//   'agente_tomado'      { persona_id, nombre, codigo, edificio_id, edificio, piso, team_leader, usuario }
//   'agente_no_tomado'   { persona_id, nombre, edificio_id, motivo, usuario }
//   'agente_baja'        { persona_id, nombre, codigo, edificio_id, motivo, usuario }
//   'agente_paso_completado' { persona_id, nombre, codigo, edificio_id, paso, usuario }
//   'agente_listo'       { persona_id, nombre, codigo, edificio_id, usuario }
//   'catalogo_solicitud' (pedido de un valor nuevo para un catálogo)
//   'ticket_creado'      { ticket_id, edificio_id, edificio, tipo, agente, equipo, resultado, usuario }
//   'correo_pedido'      { cuenta_id, persona_id, nombre, direccion, edificio_id, usuario }
//   'alertas_registro'   { edificio_id|null, items: [{ titulo, detalle }] }
const { EventEmitter } = require('events');

const bus = new EventEmitter();
bus.setMaxListeners(50);

function emitir(tipo, payload = {}) {
  setImmediate(() => {
    for (const fn of bus.listeners(tipo)) {
      Promise.resolve().then(() => fn(payload)).catch(err => console.error(`[eventos] ${tipo}:`, err.message));
    }
  });
}

function escuchar(tipo, fn) { bus.on(tipo, fn); }

module.exports = { emitir, escuchar };
