// ── Registro único de personas ────────────────────────────────────────────────
// La lista de personas de Correos (correo_personas) es el registro maestro. El
// inventario guarda en "responsable" el nombre INTERNO del agente (el que se le
// asigna al ingresar), que no coincide con su nombre real. Por eso cada persona
// puede tener uno o más nombres internos (correo_personas.nombre_interno,
// separados por coma) y cada equipo queda enlazado a su persona en
// equipos.persona_id. Con eso Correos, Agentes e Inventario hablan de la misma
// persona, y el edificio/piso de la persona sale de sus equipos.

// Clave de comparación: sin tildes, mayúsculas, sin el rol pegado al final
// ("Paula Vega TL", "Sol Vega / Agente", "Milton Burbano IT").
const normNombre = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const claveResponsable = (s) => normNombre(String(s || '').split('/')[0])
  .replace(/\s+(TL|TEAM LEADER|AGENTE|HEAD|IT|SUPERVISOR)(\s+\d+)?$/, '').trim();
const internos = (txt) => String(txt || '').split(',').map(x => x.trim()).filter(Boolean);
const clavesPersona = (p) => [p.nombre, ...internos(p.nombre_interno)].map(claveResponsable).filter(Boolean);

// Mapa clave → persona_id. Si dos personas comparten una clave, esa clave no
// enlaza sola (es ambigua) y queda para elegir a mano.
async function mapaPersonas(db) {
  const { rows } = await db.query('SELECT id, nombre, nombre_interno FROM correo_personas');
  const mapa = new Map();
  const ambiguas = new Set();
  for (const p of rows) {
    for (const k of new Set(clavesPersona(p))) {
      if (mapa.has(k) && mapa.get(k) !== p.id) ambiguas.add(k);
      else mapa.set(k, p.id);
    }
  }
  for (const k of ambiguas) mapa.delete(k);
  return mapa;
}

// Persona que corresponde a un texto de responsable (o null)
async function personaDeResponsable(db, responsable) {
  const k = claveResponsable(responsable);
  if (!k) return null;
  return (await mapaPersonas(db)).get(k) ?? null;
}

// Enlaza los equipos que todavía no tienen persona y cuyo responsable
// coincide con el nombre real o un nombre interno. Devuelve cuántos enlazó.
async function enlazarPendientes(db) {
  const mapa = await mapaPersonas(db);
  const { rows } = await db.query(
    `SELECT id, responsable FROM equipos WHERE persona_id IS NULL AND eliminado_en IS NULL
       AND responsable IS NOT NULL AND TRIM(responsable) <> ''`);
  const porPersona = new Map();
  for (const e of rows) {
    const pid = mapa.get(claveResponsable(e.responsable));
    if (pid == null) continue;
    if (!porPersona.has(pid)) porPersona.set(pid, []);
    porPersona.get(pid).push(e.id);
  }
  let n = 0;
  for (const [pid, ids] of porPersona) {
    const r = await db.query('UPDATE equipos SET persona_id = $1 WHERE id = ANY($2::int[])', [pid, ids]);
    n += r.rowCount;
  }
  return n;
}

// ID único del agente: sale de su registro (correo_personas.id) y es el que
// se muestra en Inventario, Agentes, Correos y Tickets.
const codigoAgente = (id) => (id == null ? '' : `AG-${String(id).padStart(4, '0')}`);

// Texto que se guarda en equipos.responsable para un agente: su primer
// nombre interno (el que usa el inventario) o su nombre real.
const etiquetaInventario = (p) => internos(p.nombre_interno)[0] || p.nombre;

// Resuelve el agente que viene de un formulario (persona_id). Devuelve
// { persona, responsable } o null si no se eligió ninguno.
async function agenteElegido(db, personaId, textoResponsable) {
  if (personaId === undefined) return undefined;          // el formulario no lo manda: no se toca
  if (personaId === null || personaId === '') return null; // se quitó el agente
  const { rows: [p] } = await db.query('SELECT id, nombre, nombre_interno, estado FROM correo_personas WHERE id = $1', [Number(personaId)]);
  if (!p) throw Object.assign(new Error('El agente no existe'), { status: 400 });
  // Un candidato o alguien no tomado no recibe equipos (ver ficha del agente)
  if (p.estado === 'candidato' || p.estado === 'no_tomado') {
    throw Object.assign(new Error(`${p.nombre} está ${p.estado === 'candidato' ? 'como candidato' : 'como no tomado'}: no se le asignan equipos hasta que sea tomado`), { status: 400 });
  }
  // Si el texto que vino ya es uno de sus nombres, se respeta; si no, se usa el suyo
  const responsable = textoResponsable && clavesPersona(p).includes(claveResponsable(textoResponsable))
    ? String(textoResponsable).trim() : etiquetaInventario(p);
  return { persona: p, responsable };
}

// Agentes del registro ubicados en un edificio (por su oficina) que todavía
// no tienen ningún equipo activo: también son agentes de ese edificio aunque
// el inventario aún no los conozca. Devuelve [{ id, nombre, key, piso }].
async function agentesSinEquipo(db, edificioId) {
  const { rows } = await db.query(
    `SELECT p.id, p.nombre, p.nombre_interno, COALESCE(NULLIF(TRIM(p.piso), ''), 'SIN PISO') AS piso
       FROM correo_personas p JOIN correo_oficinas o ON o.id = p.oficina_id
      WHERE o.edificio_id = $1 AND p.estado IN ('activo', 'tomado')
        AND NOT EXISTS (SELECT 1 FROM equipos q WHERE q.persona_id = p.id AND q.eliminado_en IS NULL)`, [edificioId]);
  return rows.map(p => ({ id: p.id, nombre: etiquetaInventario(p), key: etiquetaInventario(p).trim().toUpperCase(), piso: p.piso }));
}

module.exports = { agentesSinEquipo, normNombre, claveResponsable, internos, clavesPersona, mapaPersonas, personaDeResponsable, enlazarPendientes,
  codigoAgente, etiquetaInventario, agenteElegido };
