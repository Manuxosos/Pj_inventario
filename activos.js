// ── ID de activo estándar ─────────────────────────────────────────────────────
// Formato: SIGLA-TIPO-NNNN (ej. JAP-LAP-0012).
//   SIGLA: 3 letras del edificio (automática, se guarda en edificios.sigla).
//   TIPO:  tipo de dispositivo (equipos.tipo).
//   NNNN:  correlativo por edificio + tipo (tabla activo_secuencias).
// El ID lo asigna siempre el sistema: al crear, al cambiar de tipo y al
// trasladar a otro edificio. El ID que tenía antes queda en
// equipos.id_activo_anterior (y en el historial) y se puede seguir buscando.

const TIPOS_EQUIPO = {
  LAP: 'Laptop',
  PC: 'PC de escritorio',
  AIO: 'Todo en uno',
  MIN: 'Mini PC',
  SRV: 'Servidor',
  TAB: 'Tablet',
  OTR: 'Otro',
};
const FORMATO_ID = /^[A-Z]{3}-[A-Z]{2,3}-\d{4}$/;

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const normModelo = (s) => sinTildes(s).toUpperCase().replace(/\s+/g, ' ').trim();

// Tipo probable a partir de la marca/modelo (casi todo el parque son laptops)
function inferirTipo(modelo) {
  const m = normModelo(modelo);
  if (/THINKSTATION|THINKCENTRE|OPTIPLEX|PRODESK|ELITEDESK|VOSTRO \d{4} (MT|SFF)|TORRE|DESKTOP|\bCPU\b/.test(m)) return 'PC';
  if (/ALL ?IN ?ONE|\bAIO\b|IMAC/.test(m)) return 'AIO';
  if (/NUC|MINI ?PC|TINY|MAC MINI/.test(m)) return 'MIN';
  if (/POWEREDGE|PROLIANT|SERVER|SERVIDOR/.test(m)) return 'SRV';
  if (/IPAD|TABLET|GALAXY TAB/.test(m)) return 'TAB';
  return 'LAP';
}

// Sigla automática: primeras 3 letras del nombre (solo letras). Si ya la usa
// otro edificio, se toma la siguiente letra del nombre hasta que sea única.
function siglaDe(nombre, usadas) {
  const letras = sinTildes(nombre).toUpperCase().replace(/[^A-Z]/g, '') || 'EDF';
  let sigla = letras.slice(0, 3).padEnd(3, 'X');
  for (let i = 3; usadas.has(sigla) && i < letras.length; i++) sigla = letras.slice(0, 2) + letras[i];
  for (let n = 1; usadas.has(sigla); n++) sigla = letras.slice(0, 2) + String(n % 10);
  return sigla;
}

async function asegurarSiglas(db) {
  const { rows } = await db.query('SELECT id, nombre, sigla FROM edificios ORDER BY id');
  const usadas = new Set(rows.map(r => r.sigla).filter(Boolean));
  for (const e of rows) {
    if (e.sigla) continue;
    const s = siglaDe(e.nombre, usadas);
    usadas.add(s);
    await db.query('UPDATE edificios SET sigla = $1 WHERE id = $2', [s, e.id]);
  }
}

// Siguiente correlativo para un prefijo (ej. "JAP-LAP"), seguro con
// concurrencia. Nunca repite uno que ya exista en equipos.
async function siguiente(db, prefijo) {
  const { rows: [r] } = await db.query(
    `INSERT INTO activo_secuencias (prefijo, ultimo)
     VALUES ($1, (SELECT COALESCE(MAX(SUBSTRING(id_activo FROM '(\\d{4})$')::int), 0) + 1
                    FROM equipos WHERE id_activo LIKE $1 || '-____'))
     ON CONFLICT (prefijo) DO UPDATE SET ultimo = activo_secuencias.ultimo + 1
     RETURNING ultimo`, [prefijo]);
  return `${prefijo}-${String(r.ultimo).padStart(4, '0')}`;
}

// ¿El ID actual ya corresponde a su edificio y tipo?
const idCorrecto = (eq, sigla) => FORMATO_ID.test(eq.id_activo || '') && eq.id_activo.startsWith(`${sigla}-${eq.tipo}-`);

// Asigna (o corrige) el ID de un equipo. Devuelve el ID nuevo o null si ya
// estaba bien. Deja el anterior en id_activo_anterior y en el historial.
async function asignarIdActivo(db, equipoId, usuario = {}, nota = '') {
  const { rows: [eq] } = await db.query(
    `SELECT q.id, q.id_activo, q.tipo, q.marca_modelo, q.numero_serie, q.edificio_id, e.sigla
       FROM equipos q JOIN edificios e ON e.id = q.edificio_id WHERE q.id = $1`, [equipoId]);
  if (!eq || !eq.sigla) return null;
  if (!TIPOS_EQUIPO[eq.tipo]) {
    eq.tipo = inferirTipo(eq.marca_modelo);
    await db.query('UPDATE equipos SET tipo = $1 WHERE id = $2', [eq.tipo, eq.id]);
  }
  if (idCorrecto(eq, eq.sigla)) return null;
  const nuevo = await siguiente(db, `${eq.sigla}-${eq.tipo}`);
  const anterior = String(eq.id_activo || '').trim();
  await db.query(
    `UPDATE equipos SET id_activo = $1, id_activo_anterior = CASE WHEN $2 <> '' THEN $2 ELSE id_activo_anterior END WHERE id = $3`,
    [nuevo, anterior, eq.id]);
  await db.query(
    `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, nota, edificio_id)
     VALUES ($1,$2,$3,$4,'id_activo',$5,$6,$7,$8)`,
    [eq.id, nuevo, usuario.id ?? null, usuario.nombre || usuario.usuario || 'Sistema', anterior, nuevo, nota, eq.edificio_id]);
  return nuevo;
}

// Equipos activos cuyo ID no cumple el estándar (o no corresponde a su
// edificio/tipo), en el orden en que se van a numerar.
async function pendientes(db) {
  const { rows } = await db.query(
    `SELECT q.id, q.id_activo, q.tipo, q.marca_modelo, q.piso, q.edificio_id, e.nombre AS edificio, e.sigla
       FROM equipos q JOIN edificios e ON e.id = q.edificio_id
      WHERE q.eliminado_en IS NULL`);
  const natural = (a, b) => String(a || '').localeCompare(String(b || ''), 'es', { numeric: true });
  return rows
    .filter(eq => !idCorrecto({ ...eq, tipo: TIPOS_EQUIPO[eq.tipo] ? eq.tipo : inferirTipo(eq.marca_modelo) }, eq.sigla))
    .sort((a, b) => natural(a.edificio, b.edificio) || natural(a.piso, b.piso) || natural(a.id_activo, b.id_activo) || a.id - b.id);
}

module.exports = { TIPOS_EQUIPO, FORMATO_ID, inferirTipo, normModelo, siglaDe, asegurarSiglas, asignarIdActivo, pendientes };
