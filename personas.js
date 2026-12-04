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

module.exports = { normNombre, claveResponsable, internos, clavesPersona, mapaPersonas, personaDeResponsable, enlazarPendientes };
