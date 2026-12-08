// ── Subir agentes desde Excel (una fila = un agente) ─────────────────────────
// POST / { nombre, archivo (base64 .xlsx o .csv), aplicar }
// Cada fila trae todo lo del agente: lugar (edificio › piso › mesa), persona,
// correo, CRM, CROCO, VOISO, THEATLANT (opcional) y su equipo. Nombres,
// documento y correo pasan por validar.js (mismas reglas que el alta). Busca a la persona por documento o
// por nombre real dentro del edificio; si no está, la crea ya activa. Solo
// cambia lo que la fila trae (una celda vacía no toca nada). Contraseñas
// cifradas igual que en Correos (correo) y en Credenciales (perfiles); nunca
// vuelven en la respuesta ni quedan en historiales.
// Todo corre en UNA transacción; la vista previa (aplicar=false) hace lo mismo
// y deshace al final. Una fila con error se salta (savepoint) y el resto sigue.
// No abre tickets de credenciales: devuelve en `faltantes` a quién le falta
// correo o algún sistema.
// Permisos: admin cualquier edificio; it solo el suyo (req.user.edificio_id).
const express = require('express');
const ExcelJS = require('exceljs');
const cat = require('./catalogosAgente');
const personasReg = require('./personas');
const seguimiento = require('./seguimiento');
const correos = require('./correos');
const ficha = require('./fichaAgente');
const { nombrePropio, limpiarDocumento, correoValido } = require('./validar');

const { registrarEvento, registrarHistorial, moverPertenencia, oficinaDelEdificio, normDoc,
  asegurarClaves, cifrarClave, SISTEMAS_CREDENCIALES, JER_LIDER } = ficha;

// Encabezados: mayúsculas, sin tildes (Ñ → N), sin "*" ni lo que va entre
// paréntesis, espacios simples.
const normCab = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
  .replace(/\(.*?\)/g, ' ').replace(/[*:]/g, ' ').replace(/[_\s]+/g, ' ').trim();
const normNombre = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

// Columnas de la plantilla, en orden. grupo = banda de color del encabezado.
// La plantilla (frontend/public/plantillas/plantilla-subir-agentes.xlsx) se
// genera desde esta lista.
const COLUMNAS = [
  { key: 'edificio', h: 'Edificio', grupo: 'Lugar', nota: 'Nombre o sigla del edificio. Si eres IT y lo dejas vacío, va a tu edificio.' },
  { key: 'piso', h: 'Piso', grupo: 'Lugar', nota: 'Ej. PISO 3' },
  { key: 'mesa', h: 'Mesa', grupo: 'Lugar', nota: 'Nombre de la mesa o equipo de trabajo.' },
  { key: 'nombre_real', h: 'Nombre real*', grupo: 'Persona', nota: 'Obligatorio. Como figura en su documento.' },
  { key: 'nombre', h: 'Nombre de uso', grupo: 'Persona', nota: 'Cómo lo llaman en la oficina. Vacío = el nombre real.' },
  { key: 'doc_tipo', h: 'Tipo de documento', grupo: 'Persona', nota: 'Elige de la lista.', lista: 'tiposDoc' },
  { key: 'doc_numero', h: 'Documento', grupo: 'Persona', nota: 'Número de documento. Sirve para encontrar a la persona si ya existe.' },
  { key: 'jerarquia', h: 'Jerarquía', grupo: 'Persona', nota: 'Elige de la lista. Vacío en uno nuevo = Agente.', lista: 'jerarquias' },
  { key: 'area', h: 'Área', grupo: 'Persona', nota: 'Elige de la lista o escribe otra.', lista: 'areas' },
  { key: 'team_leader', h: 'Team Leader', grupo: 'Persona', nota: 'Código AG-0000, documento o nombre exacto de su Team Leader.' },
  { key: 'correo', h: 'Correo', grupo: 'Correo', nota: 'Correo corporativo completo (nombre@dominio).', alias: ['EMAIL', 'CORREO CORPORATIVO'] },
  { key: 'correo_clave', h: 'Contraseña del correo', grupo: 'Correo', nota: 'Se guarda cifrada. Vacío = no se cambia.', alias: ['CLAVE DEL CORREO', 'CONTRASENA CORREO'] },
  { key: 'crm_usuario', h: 'CRM usuario', grupo: 'CRM', nota: 'Usuario en el CRM.' },
  { key: 'crm_clave', h: 'CRM contraseña', grupo: 'CRM', nota: 'Se guarda cifrada. Necesita el usuario.', alias: ['CRM CLAVE'] },
  { key: 'crm_marca', h: 'CRM marca', grupo: 'CRM', nota: 'Marca o proyecto en el CRM.' },
  { key: 'crm_rol', h: 'CRM rol', grupo: 'CRM', nota: 'Elige de la lista.', lista: 'rolesCrm' },
  { key: 'croco_usuario', h: 'CROCO usuario', grupo: 'CROCO', nota: 'Usuario en CROCO.' },
  { key: 'croco_clave', h: 'CROCO contraseña', grupo: 'CROCO', nota: 'Se guarda cifrada. Necesita el usuario.', alias: ['CROCO CLAVE'] },
  { key: 'voiso_usuario', h: 'VOISO usuario', grupo: 'VOISO', nota: 'Usuario en VOISO.' },
  { key: 'voiso_clave', h: 'VOISO contraseña', grupo: 'VOISO', nota: 'Se guarda cifrada. Necesita el usuario.', alias: ['VOISO CLAVE'] },
  { key: 'voiso_extension', h: 'VOISO extensión', grupo: 'VOISO', nota: 'Ej. 1043' },
  { key: 'theatlant_usuario', h: 'THEATLANT usuario', grupo: 'THEATLANT', nota: 'Usuario en THEATLANT (opcional).' },
  { key: 'theatlant_clave', h: 'THEATLANT contraseña', grupo: 'THEATLANT', nota: 'Se guarda cifrada. Necesita el usuario.', alias: ['THEATLANT CLAVE'] },
  { key: 'equipo', h: 'Equipo (ID de activo o serie)', grupo: 'Equipo', nota: 'ID de activo o número de serie de un equipo del edificio. Se le asigna si está libre.' },
  { key: 'nota', h: 'Nota', grupo: 'Equipo', nota: 'Comentario libre. Las filas cuya nota empieza con EJEMPLO se ignoran.' },
];
// Sistemas que se cargan desde la fila: los 3 de credenciales (cuentan para
// "faltantes") más THEATLANT, opcional. Campos según catalogosAgente.SISTEMAS.
const SISTEMAS_FILA = [...SISTEMAS_CREDENCIALES, 'theatlant'];
// Campo de la fila → campo de cada sistema (definidos en catalogosAgente.SISTEMAS)
const CAMPO_SISTEMA = { usuario: 'usuario', clave: 'clave', marca: 'marca', rol: 'rol', extension: 'extension' };

// Valor de una celda de Excel como texto
function textoCelda(v) {
  if (v == null) return '';
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map(x => x.text || '').join('');
    if (v.text != null) return textoCelda(v.text);
    if (v.result != null) return textoCelda(v.result);
    if (v.error) return '';
    return '';
  }
  return String(v);
}

// Filas del archivo con su número real de fila: [{ n, celdas: [] }]
async function leer(nombre, base64) {
  const buf = Buffer.from(String(base64 || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (/\.xlsx$/i.test(nombre)) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf); } catch { throw Object.assign(new Error('xlsx'), { status: 400, msg: 'No se pudo abrir el Excel. Guárdalo como .xlsx y vuelve a subirlo.' }); }
    const ws = wb.worksheets.find(w => w.state !== 'hidden' && w.state !== 'veryHidden') || wb.worksheets[0];
    if (!ws) return [];
    const filas = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const celdas = [];
      for (let c = 1; c <= ws.columnCount; c++) celdas.push(textoCelda(row.getCell(c).value).trim());
      filas.push({ n, celdas });
    });
    return filas;
  }
  // CSV: las líneas vacías no se cuentan, así que el número es aproximado
  return correos.parseCsv(buf.toString('utf8')).map((celdas, i) => ({ n: i + 1, celdas: celdas.map(c => String(c).trim()) }));
}

// Busca la fila de encabezados (la que tiene "Nombre real") entre las primeras
function interpretar(filas) {
  const esperado = new Map();
  for (const c of COLUMNAS) for (const n of [c.h, ...(c.alias || [])]) esperado.set(normCab(n), c.key);
  const iCab = filas.slice(0, 6).findIndex(f => f.celdas.some(x => normCab(x) === 'NOMBRE REAL'));
  if (iCab < 0) throw Object.assign(new Error('formato'), { status: 400, msg: 'No se reconoce el archivo: falta la columna "Nombre real". Usa la plantilla "Subir agentes".' });
  const idx = {};
  filas[iCab].celdas.forEach((h, i) => { const k = esperado.get(normCab(h)); if (k && idx[k] == null) idx[k] = i; });
  const registros = [];
  for (const f of filas.slice(iCab + 1)) {
    const r = { fila: f.n };
    for (const c of COLUMNAS) r[c.key] = idx[c.key] != null ? String(f.celdas[idx[c.key]] ?? '').trim() : '';
    if (!COLUMNAS.some(c => r[c.key])) continue;                 // fila vacía
    if (/^EJEMPLO/.test(normNombre(r.nota))) continue;          // filas de ejemplo
    registros.push(r);
  }
  return registros;
}

const opcion = (lista, v) => {
  const n = normNombre(v);
  return lista.find(x => normNombre(x.id) === n || normNombre(x.nombre) === n);
};
const CORREO_LISTO = ['Creado', 'Activo'];

class ErrorFila extends Error {}

module.exports = function importarAgentesRouter({ pool, error500 }) {
  const r = express.Router();
  asegurarClaves(pool).catch(err => console.error('[importar agentes] columnas de contraseñas:', err.message));

  r.post('/', async (req, res) => {
    if (!['admin', 'it'].includes(req.user?.rol)) return res.status(403).json({ error: 'No tienes permisos para esta acción' });
    const { nombre, archivo } = req.body || {};
    const aplicar = req.body?.aplicar === true;
    if (!nombre || !archivo) return res.status(400).json({ error: 'Falta el archivo' });
    if (!/\.(xlsx|csv)$/i.test(nombre)) return res.status(400).json({ error: 'El archivo debe ser .xlsx (o .csv)' });

    let registros;
    try { registros = interpretar(await leer(nombre, archivo)); } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.msg });
      return error500(res, err);
    }
    if (!registros.length) return res.status(400).json({ error: 'El archivo no tiene agentes para cargar (las filas de ejemplo no cuentan).' });
    if (registros.length > 1000) return res.status(400).json({ error: 'Máximo 1000 agentes por archivo.' });

    const fijo = req.user.edificio_id ?? null;
    const usuario = { id: req.user.id, nombre: req.user.nombre || req.user.usuario };
    const out = { filas: registros.length, nuevos: [], actualizados: [], equiposAsignados: 0, correos: 0, perfiles: 0, contrasenas: 0,
      avisos: [], errores: [], faltantes: [], aplicado: false };
    const tocados = new Set();
    // Edificios por nombre o sigla
    let edificios = [];
    const edificioDe = (texto) => {
      const n = normNombre(texto);
      return edificios.find(e => normNombre(e.nombre) === n) || edificios.find(e => e.sigla && normNombre(e.sigla) === n);
    };
    const nombreEdificio = (id) => edificios.find(e => e.id === id)?.nombre || '';

    await asegurarClaves(pool);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      ({ rows: edificios } = await client.query('SELECT id, nombre, sigla, marca FROM edificios'));

      for (const reg of registros) {
        const F = `Fila ${reg.fila}`;
        // Resultado parcial de la fila: se suma al total solo si la fila sale bien
        const parcial = { nuevo: null, cambios: [], equipos: 0, correos: 0, perfiles: 0, contrasenas: 0, avisos: [], persona: null };
        await client.query('SAVEPOINT fila');
        try {
          await procesarFila(client, reg, parcial);
          await client.query('RELEASE SAVEPOINT fila');
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT fila');
          if (err instanceof ErrorFila) { out.errores.push(`${F}: ${err.message}`); continue; }
          if (err.code === '23505') { out.errores.push(`${F}: choca con un dato que ya existe (${/doc/.test(err.constraint || '') ? 'documento' : /direccion/.test(err.constraint || '') ? 'correo' : 'dato repetido'})`); continue; }
          throw err;
        }
        if (parcial.nuevo) out.nuevos.push(parcial.nuevo);
        else if (parcial.cambios.length) out.actualizados.push({ nombre: parcial.persona.nombre, cambios: parcial.cambios });
        out.equiposAsignados += parcial.equipos; out.correos += parcial.correos; out.perfiles += parcial.perfiles; out.contrasenas += parcial.contrasenas;
        out.avisos.push(...parcial.avisos.map(a => `${F}: ${a}`));
        if (parcial.persona.id) tocados.add(parcial.persona.id);
      }

      // A quién le falta correo o algún sistema (queda para Credenciales)
      if (tocados.size) {
        const { rows } = await client.query(
          `SELECT p.id, p.nombre,
                  EXISTS (SELECT 1 FROM correo_cuentas c WHERE c.persona_id = p.id AND c.direccion IS NOT NULL AND c.direccion <> '' AND c.estado = ANY($2)) AS correo,
                  ARRAY(SELECT DISTINCT sistema FROM persona_perfiles pf WHERE pf.persona_id = p.id AND pf.estado = 'activo' AND pf.usuario <> '') AS sistemas
             FROM correo_personas p WHERE p.id = ANY($1) ORDER BY p.nombre`, [[...tocados], CORREO_LISTO]);
        for (const x of rows) {
          const falta = [...(x.correo ? [] : ['correo']),
            ...SISTEMAS_CREDENCIALES.filter(s => !x.sistemas.includes(s)).map(s => cat.nombreDe(cat.SISTEMAS, s))];
          if (falta.length) out.faltantes.push({ nombre: x.nombre, codigo: personasReg.codigoAgente(x.id), falta });
        }
      }

      if (aplicar) { await client.query('COMMIT'); out.aplicado = true; }
      else await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      return error500(res, err);
    } finally { client.release(); }
    // Si alguno esperaba su correo para el ticket de credenciales, se libera
    if (out.aplicado && tocados.size) seguimiento.revisarLuego(pool, [...tocados]);
    res.set('Cache-Control', 'no-store');
    res.json(out);

    // ── Una fila ─────────────────────────────────────────────────────────
    async function procesarFila(db, reg, parcial) {
      const nombreReal = nombrePropio(reg.nombre_real.slice(0, 200));
      if (!nombreReal) throw new ErrorFila('falta el Nombre real');

      // Validaciones que no necesitan la base
      const docTipo = reg.doc_tipo ? opcion(cat.TIPOS_DOCUMENTO, reg.doc_tipo)?.id : '';
      if (reg.doc_tipo && !docTipo) throw new ErrorFila(`el tipo de documento "${reg.doc_tipo}" no existe`);
      const doc = limpiarDocumento(docTipo, reg.doc_numero);
      if (doc.error) throw new ErrorFila(doc.error);
      const docNumero = doc.valor;
      if (docNumero && docNumero.length < 4) throw new ErrorFila('el documento es muy corto');
      const jerarquia = reg.jerarquia ? opcion(cat.JERARQUIAS, reg.jerarquia)?.id : '';
      if (reg.jerarquia && !jerarquia) throw new ErrorFila(`la jerarquía "${reg.jerarquia}" no existe`);
      const area = reg.area ? (opcion(cat.AREAS, reg.area)?.id || reg.area.slice(0, 100)) : '';
      const piso = reg.piso.slice(0, 40).toUpperCase();
      const mesa = reg.mesa.slice(0, 100);
      const direccion = reg.correo.toLowerCase().replace(/^mailto:/, '').slice(0, 200);
      if (direccion && !correoValido(direccion)) throw new ErrorFila(`el correo "${reg.correo}" no es válido`);
      if (reg.correo_clave && !direccion) throw new ErrorFila('la contraseña del correo necesita el correo');
      if (reg.correo_clave.length > 200) throw new ErrorFila('la contraseña del correo es demasiado larga');
      // Sistemas (campos según catalogosAgente.SISTEMAS)
      const sistemas = [];
      for (const s of SISTEMAS_FILA) {
        const def = cat.SISTEMAS.find(d => d.id === s);
        if (!def) continue;
        const d = { sistema: s, nombre: def.nombre };
        for (const campo of def.campos) d[campo] = cat.valorCampo(campo, reg[`${s}_${CAMPO_SISTEMA[campo]}`]);
        const otros = def.campos.filter(c => c !== 'usuario' && d[c]);
        if (!d.usuario) {
          if (otros.includes('clave')) throw new ErrorFila(`hay contraseña de ${def.nombre} pero falta el usuario`);
          if (otros.length) throw new ErrorFila(`hay datos de ${def.nombre} pero falta el usuario`);
          continue;
        }
        if (d.rol) {
          const rol = opcion(cat.ROLES_CRM, d.rol);
          if (!rol) throw new ErrorFila(`el rol de ${def.nombre} "${d.rol}" no existe`);
          d.rol = rol.id;
        }
        sistemas.push(d);
      }

      // Edificio
      let ed = null;
      if (reg.edificio) {
        ed = edificioDe(reg.edificio);
        if (!ed) throw new ErrorFila(`el edificio "${reg.edificio}" no existe`);
        if (fijo != null && ed.id !== fijo) throw new ErrorFila(`solo puedes cargar agentes de tu edificio (${nombreEdificio(fijo)})`);
      } else if (fijo != null) ed = edificios.find(e => e.id === fijo);

      // Persona: por documento; si no, por nombre real dentro del edificio
      let p = null;
      if (docNumero) ({ rows: [p] } = await db.query('SELECT * FROM correo_personas WHERE doc_numero = $1', [docNumero]));
      const edificioPersona = async (persona) => (persona.oficina_id == null ? null
        : (await db.query('SELECT edificio_id FROM correo_oficinas WHERE id = $1', [persona.oficina_id])).rows[0]?.edificio_id ?? null);
      if (!p && ed) {
        const { rows } = await db.query(
          `SELECT p.* FROM correo_personas p JOIN correo_oficinas o ON o.id = p.oficina_id
            WHERE o.edificio_id = $1 AND UPPER(TRIM(COALESCE(NULLIF(p.nombre_real, ''), p.nombre))) <> ''`, [ed.id]);
        const iguales = rows.filter(x => normNombre(x.nombre_real || x.nombre) === normNombre(nombreReal));
        if (iguales.length > 1) throw new ErrorFila(`hay ${iguales.length} personas llamadas "${nombreReal}" en ${ed.nombre}: agrega el documento`);
        p = iguales[0] || null;
        if (p && docNumero && p.doc_numero && p.doc_numero !== docNumero) {
          throw new ErrorFila(`${nombreReal} ya tiene otro documento registrado: revisa el número`);
        }
      }
      if (!p && !ed) throw new ErrorFila('falta el edificio');

      if (p) {
        const edActual = await edificioPersona(p);
        if (fijo != null && edActual != null && edActual !== fijo) throw new ErrorFila(`${p.nombre} es de otro edificio (${nombreEdificio(edActual)})`);
        if (!['activo', 'tomado'].includes(p.estado)) {
          throw new ErrorFila(`${p.nombre} está ${cat.nombreDe(cat.ESTADOS_AGENTE, p.estado).toLowerCase()}: cámbialo desde su ficha antes de cargarlo`);
        }
        if (!ed) ed = edificios.find(e => e.id === edActual);
        if (!ed) throw new ErrorFila('falta el edificio');
      }
      const of = await oficinaDelEdificio(db, ed);
      if (!of) throw new ErrorFila(`${ed.nombre} todavía no tiene oficina en Correos: pide a un administrador que la cree`);

      // Team Leader: AG-0000, documento o nombre exacto dentro del edificio
      let lider;
      if (reg.team_leader) {
        const t = reg.team_leader.trim();
        const cod = t.match(/^AG-?0*(\d+)$/i);
        let cands = [];
        if (cod) cands = (await db.query('SELECT id, nombre, jerarquia FROM correo_personas WHERE id = $1', [Number(cod[1])])).rows;
        if (!cands.length && normDoc(t).length >= 4) cands = (await db.query('SELECT id, nombre, jerarquia FROM correo_personas WHERE doc_numero = $1', [normDoc(t)])).rows;
        if (!cands.length) {
          const { rows } = await db.query(
            `SELECT p.id, p.nombre, p.nombre_real, p.nombre_interno, p.jerarquia FROM correo_personas p JOIN correo_oficinas o ON o.id = p.oficina_id
              WHERE o.edificio_id = $1 AND p.estado IN ('activo','tomado')`, [ed.id]);
          cands = rows.filter(x => [x.nombre, x.nombre_real, ...personasReg.internos(x.nombre_interno)].some(n => n && normNombre(n) === normNombre(t)));
        }
        if (cands.length === 1) {
          lider = cands[0];
          if (!JER_LIDER.includes(lider.jerarquia)) parcial.avisos.push(`${lider.nombre} figura como ${lider.jerarquia}, no como Team Leader (se le asignó igual)`);
        } else if (cands.length > 1) parcial.avisos.push(`hay varios "${t}": el Team Leader no se cambió`);
        else parcial.avisos.push(`Team Leader '${t}' no encontrado`);
      }

      // Crear o actualizar a la persona
      if (!p) {
        const nombre = nombrePropio(reg.nombre.slice(0, 200)) || nombreReal;
        ({ rows: [p] } = await db.query(
          `INSERT INTO correo_personas (orden, nombre, nombre_real, doc_tipo, doc_numero, area, equipo, jerarquia, nota, oficina_id, piso,
                                        team_leader_id, estado, estado_fecha, estado_usuario)
           VALUES ((SELECT COALESCE(MAX(orden),0)+1 FROM correo_personas),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'activo',CURRENT_DATE,$12) RETURNING *`,
          [nombre, nombreReal, docTipo || (docNumero ? 'cedula' : ''), docNumero, area, mesa, jerarquia || 'Agente', reg.nota.slice(0, 2000), of.id, piso, lider?.id ?? null, usuario.nombre]));
        const codigo = personasReg.codigoAgente(p.id);
        const lugar = [ed.nombre, piso, mesa].filter(Boolean).join(' · ');
        await registrarHistorial(db, p, 'creacion', '', `Agente ${codigo} cargado desde Excel en ${lugar}`, usuario);
        await registrarEvento(db, p.id, { tipo: 'ingreso', titulo: 'Cargado desde Excel', nuevo: `Activo en ${lugar}`, nota: reg.nota.slice(0, 2000) }, usuario);
        await moverPertenencia(db, { ...p, oficina_id: null }, of.id, usuario);
        parcial.nuevo = p.nombre;
      } else {
        const cambios = {};
        const nombre = nombrePropio(reg.nombre.slice(0, 200));
        if (nombre && nombre !== p.nombre) cambios.nombre = nombre;
        if (!p.nombre_real) cambios.nombre_real = nombreReal;
        else if (normNombre(p.nombre_real) !== normNombre(nombreReal)) parcial.avisos.push(`el nombre real no coincide con el registrado (${p.nombre_real}); se dejó el registrado`);
        if (docNumero && docNumero !== p.doc_numero) cambios.doc_numero = docNumero;
        if (docTipo && docTipo !== p.doc_tipo) cambios.doc_tipo = docTipo;
        else if (!docTipo && docNumero && !p.doc_tipo) cambios.doc_tipo = 'cedula';
        if (jerarquia && jerarquia !== p.jerarquia) cambios.jerarquia = jerarquia;
        if (area && area !== p.area) cambios.area = area;
        if (mesa && mesa !== p.equipo) cambios.equipo = mesa;
        if (piso && piso !== p.piso) cambios.piso = piso;
        if (lider && lider.id !== p.team_leader_id && lider.id !== p.id) cambios.team_leader_id = lider.id;
        if (of.id !== p.oficina_id) cambios.oficina_id = of.id;
        if (reg.nota && reg.nota !== p.nota) cambios.nota = reg.nota.slice(0, 2000);
        const claves = Object.keys(cambios);
        if (claves.length) {
          await db.query(`UPDATE correo_personas SET ${claves.map((k, i) => `${k} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${claves.length + 1}`,
            [...claves.map(k => cambios[k]), p.id]);
          const ETIQ = { nombre: 'Nombre de uso', nombre_real: 'Nombre real', doc_numero: 'Documento', doc_tipo: 'Tipo de documento', jerarquia: 'Jerarquía',
            area: 'Área', equipo: 'Mesa', piso: 'Piso', team_leader_id: 'Team Leader', oficina_id: 'Edificio', nota: 'Nota' };
          const TIPO = { jerarquia: 'cambio_jerarquia', equipo: 'cambio_mesa', area: 'cambio_area', piso: 'cambio_oficina', oficina_id: 'cambio_oficina',
            team_leader_id: 'cambio_tl', doc_numero: 'identidad', doc_tipo: 'identidad', nombre_real: 'identidad', nombre: 'identidad', nota: 'nota' };
          const nombreTL = async (id) => (id == null ? '' : (await db.query('SELECT nombre FROM correo_personas WHERE id = $1', [id])).rows[0]?.nombre || '');
          for (const k of claves) {
            let ant = p[k], nue = cambios[k];
            if (k === 'team_leader_id') { ant = await nombreTL(ant); nue = lider.nombre; }
            if (k === 'oficina_id') { ant = nombreEdificio(await edificioPersona(p)) || 'Sin edificio'; nue = ed.nombre; }
            await registrarEvento(db, p.id, { tipo: TIPO[k], titulo: `${ETIQ[k]} (desde Excel)`, ant, nuevo: nue }, usuario);
            await registrarHistorial(db, p, k === 'equipo' ? 'equipo' : k, ant, nue, usuario);
            parcial.cambios.push(ETIQ[k]);
          }
          if ('oficina_id' in cambios) await moverPertenencia(db, p, of.id, usuario);
          p = { ...p, ...cambios };
        }
      }
      parcial.persona = p;

      // Correo
      if (direccion) {
        const { rows: [ya] } = await db.query(
          `SELECT c.*, p.nombre AS dueno FROM correo_cuentas c LEFT JOIN correo_personas p ON p.id = c.persona_id WHERE LOWER(c.direccion) = $1 FOR UPDATE OF c`, [direccion]);
        let cuenta = ya;
        const hist = (cuentaId, campo, nue) => db.query(
          `INSERT INTO correo_historial (persona_id, cuenta_id, persona_nombre, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo)
           VALUES ($1,$2,$3,$4,$5,$6,'',$7)`, [p.id, cuentaId, p.nombre, usuario.id ?? null, usuario.nombre, campo, nue]);
        if (ya && ya.persona_id != null && ya.persona_id !== p.id) throw new ErrorFila(`el correo ${direccion} ya es de ${ya.dueno}`);
        if (!ya) {
          // Servicio por el dominio (si no existe, se agrega en Correos)
          const dominio = direccion.split('@')[1];
          let servicioId = (await db.query('SELECT id FROM correo_servicios WHERE LOWER(dominio) = $1', [dominio])).rows[0]?.id;
          if (!servicioId) {
            servicioId = (await db.query(`INSERT INTO correo_servicios (nombre, dominio, proveedor, pais) VALUES ('Otro',$1,'Otro','') RETURNING id`, [dominio])).rows[0].id;
            parcial.avisos.push(`el dominio ${dominio} es nuevo: se agregó en Correos (revisa su proveedor)`);
          }
          // Si tenía un correo pedido sin dirección (del alta), se completa ese
          const { rows: [pend] } = await db.query(
            `SELECT id FROM correo_cuentas WHERE persona_id = $1 AND (direccion IS NULL OR direccion = '') AND estado IN ('Pendiente','Solicitado') ORDER BY id LIMIT 1 FOR UPDATE`, [p.id]);
          if (pend) {
            ({ rows: [cuenta] } = await db.query(
              `UPDATE correo_cuentas SET direccion = $1, servicio_id = $2, estado = 'Activo', updated_at = NOW() WHERE id = $3 RETURNING *`, [direccion, servicioId, pend.id]));
          } else {
            ({ rows: [cuenta] } = await db.query(
              `INSERT INTO correo_cuentas (persona_id, servicio_id, direccion, estado, notas) VALUES ($1,$2,$3,'Activo','Cargado desde Excel (Subir agentes)') RETURNING *`,
              [p.id, servicioId, direccion]));
          }
          await hist(cuenta.id, 'importacion', `Correo ${direccion} cargado desde Excel`);
          await registrarEvento(db, p.id, { tipo: 'nota', titulo: 'Correo corporativo (desde Excel)', nuevo: direccion }, usuario);
          parcial.correos++;
          parcial.cambios.push('Correo');
        } else if (ya.persona_id == null) {
          await db.query(`UPDATE correo_cuentas SET persona_id = $1, estado = CASE WHEN estado IN ('Creado','Activo') THEN estado ELSE 'Activo' END, updated_at = NOW() WHERE id = $2`, [p.id, ya.id]);
          await hist(ya.id, 'asignacion', `${direccion} → ${p.nombre} (desde Excel)`);
          await registrarEvento(db, p.id, { tipo: 'nota', titulo: 'Correo corporativo (desde Excel)', nuevo: direccion }, usuario);
          parcial.correos++;
          parcial.cambios.push('Correo');
        }
        if (reg.correo_clave) {
          await db.query('UPDATE correo_cuentas SET clave_cifrada = $1, clave_actualizada = NOW() WHERE id = $2', [correos.cifrar(reg.correo_clave), cuenta.id]);
          await hist(cuenta.id, 'clave', 'Contraseña cargada desde Excel');
          parcial.contrasenas++;
          parcial.cambios.push('Contraseña del correo');
        }
      }

      // Perfiles en CRM, CROCO y VOISO (activos), igual que el ticket de credenciales
      for (const d of sistemas) {
        const { rows: [ant] } = await db.query(
          `SELECT * FROM persona_perfiles WHERE persona_id = $1 AND sistema = $2 AND estado <> 'revocado'
            ORDER BY (estado = 'activo') DESC, id DESC LIMIT 1 FOR UPDATE`, [p.id, d.sistema]);
        const val = (c) => (d[c] !== undefined ? d[c] : '');
        // Lo que viene vacío en la fila no borra lo que había
        const marca = val('marca') || ant?.marca || (d.sistema === 'crm' ? (ed?.marca || '') : ''), rol = val('rol') || ant?.rol || '', extension = val('extension') || ant?.extension || '';
        const clave = d.clave ? cifrarClave(d.clave) : null;
        const igual = ant && ant.estado === 'activo' && ant.usuario === d.usuario && ant.marca === marca && ant.rol === rol && ant.extension === extension && !clave;
        if (igual) continue;
        if (ant) {
          await db.query(
            `UPDATE persona_perfiles SET usuario = $1, extension = $2, marca = $3, rol = $4, estado = 'activo',
                    activo_en = COALESCE(activo_en, CURRENT_DATE), updated_at = NOW(),
                    clave_cifrada = COALESCE($6, clave_cifrada),
                    clave_actualizada = CASE WHEN $6::bytea IS NULL THEN clave_actualizada ELSE NOW() END
              WHERE id = $5`, [d.usuario, extension, marca, rol, ant.id, clave]);
        } else {
          await db.query(
            `INSERT INTO persona_perfiles (persona_id, sistema, usuario, extension, marca, rol, estado, pedido_en, activo_en, clave_cifrada, clave_actualizada)
             VALUES ($1,$2,$3,$4,$5,$6,'activo',CURRENT_DATE,CURRENT_DATE,$7,CASE WHEN $7::bytea IS NULL THEN NULL ELSE NOW() END)`,
            [p.id, d.sistema, d.usuario, extension, marca, rol, clave]);
        }
        const desc = [d.usuario, extension && `ext. ${extension}`, marca, rol && cat.nombreDe(cat.ROLES_CRM, rol), clave && 'contraseña guardada'].filter(Boolean).join(' · ');
        await registrarEvento(db, p.id, { tipo: 'perfil', titulo: `Credenciales de ${d.nombre} (desde Excel)`, ant: ant ? ant.usuario : '', nuevo: `Activo · ${desc}` }, usuario);
        parcial.perfiles++;
        if (clave) parcial.contrasenas++;
        parcial.cambios.push(d.nombre);
      }

      // Equipo del edificio, por ID de activo o número de serie
      if (reg.equipo) {
        const t = reg.equipo.trim();
        const { rows: eqs } = await db.query(
          `SELECT * FROM equipos WHERE edificio_id = $1 AND eliminado_en IS NULL AND (UPPER(id_activo) = UPPER($2) OR UPPER(numero_serie) = UPPER($2)) FOR UPDATE`, [ed.id, t]);
        if (!eqs.length) throw new ErrorFila(`no se encontró el equipo "${t}" en ${ed.nombre}`);
        if (eqs.length > 1) throw new ErrorFila(`hay ${eqs.length} equipos con "${t}": usa el ID de activo`);
        const eq = eqs[0];
        const etiqueta = eq.id_activo || eq.numero_serie || `Equipo #${eq.id}`;
        if (eq.persona_id && eq.persona_id !== p.id) {
          const { rows: [o] } = await db.query('SELECT nombre FROM correo_personas WHERE id = $1', [eq.persona_id]);
          throw new ErrorFila(`el equipo ${etiqueta} ya es de ${o?.nombre || 'otro agente'}`);
        }
        if (eq.persona_id !== p.id) {
          if (eq.estado === 'En revisión') throw new ErrorFila(`el equipo ${etiqueta} está en reparación`);
          if (eq.estado === 'De baja') throw new ErrorFila(`el equipo ${etiqueta} está dado de baja`);
          // Piso del equipo: el del catálogo del edificio si existe con esa escritura
          let pisoEq = eq.piso;
          if (p.piso) {
            const { rows: [pc] } = await db.query(
              `SELECT valor FROM catalogos WHERE tipo = 'piso' AND padre = $1 AND UPPER(TRIM(valor)) = $2 LIMIT 1`, [String(ed.id), p.piso]);
            pisoEq = pc?.valor || p.piso;
          }
          const cambios = { persona_id: p.id, responsable: personasReg.etiquetaInventario(p), estado: 'En uso', piso: pisoEq };
          const claves = Object.keys(cambios).filter(k => String(eq[k] ?? '') !== String(cambios[k] ?? ''));
          await db.query(`UPDATE equipos SET ${claves.map((k, i) => `${k} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${claves.length + 1}`,
            [...claves.map(k => cambios[k]), eq.id]);
          for (const k of claves) {
            if (k === 'persona_id') continue;
            await db.query(
              `INSERT INTO historial_equipos (equipo_id, equipo_label, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo, nota, edificio_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
              [eq.id, etiqueta, usuario.id ?? null, usuario.nombre, k, String(eq[k] ?? ''), String(cambios[k] ?? ''), `Carga desde Excel: ${personasReg.codigoAgente(p.id)}`, ed.id]);
          }
          await registrarEvento(db, p.id, { tipo: 'nota', titulo: `Se le asignó el equipo ${etiqueta} (desde Excel)`, nuevo: eq.marca_modelo || '' }, usuario);
          parcial.equipos++;
          parcial.cambios.push('Equipo');
        }
      }
    }
  });

  return r;
};
module.exports.COLUMNAS = COLUMNAS;
module.exports.normCab = normCab;
