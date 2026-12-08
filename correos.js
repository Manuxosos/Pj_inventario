// ── Correos corporativos ──────────────────────────────────────────────────────
// Personas (área, equipo/mesa, jerarquía) con una o más cuentas de correo,
// cada una de un servicio (dominio) y una oficina. Claves cifradas que solo
// un admin puede ver, historial de cada cambio, vínculo con los agentes del
// inventario e importación desde Excel/CSV (propio o exportación de Zoho
// Mail) con vista previa antes de aplicar.
const express = require('express');
const crypto  = require('crypto');
const ExcelJS = require('exceljs');

const JERARQUIAS = ['Head', 'Responsable de área', 'Team Leader', 'Agente'];
const PROVEEDORES = ['Google Workspace', 'Zoho', 'Otro'];
const ESTADOS    = ['Pendiente', 'Solicitado', 'Creado', 'Activo', 'Suspendido', 'Dado de baja'];
// Estructura de cuentas admin: una por proyecto, una para los dominios
// generales y una por cada dominio real legal. Los dominios usan las mismas
// clases ('' = sin clasificar).
const TIPOS_ADMIN = ['proyecto', 'general', 'legal'];

// ── Cifrado de claves (AES-256-GCM) ──────────────────────────────────────────
// La llave sale de CORREOS_CLAVE_KEY en el .env. Si no está, se deriva de
// JWT_SECRET (sirve, pero conviene una llave propia: cambiar JWT_SECRET
// dejaría las claves guardadas ilegibles).
function llaveClaves() {
  const base = process.env.CORREOS_CLAVE_KEY;
  if (base) return crypto.createHash('sha256').update(base).digest();
  return Buffer.from(crypto.hkdfSync('sha256', process.env.JWT_SECRET, 'officetech', 'correos-claves', 32));
}
if (!process.env.CORREOS_CLAVE_KEY) {
  console.warn('[correos] CORREOS_CLAVE_KEY no está en el .env: las claves se cifran con una llave derivada de JWT_SECRET.');
}
function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', llaveClaves(), iv);
  const datos = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), datos.toString('base64')].join(':');
}
function descifrar(guardado) {
  const [v, iv, tag, datos] = String(guardado).split(':');
  if (v !== 'v1') throw new Error('formato de clave desconocido');
  const d = crypto.createDecipheriv('aes-256-gcm', llaveClaves(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(datos, 'base64')), d.final()]).toString('utf8');
}

// Generador de claves (del Gestor de Correos): sin caracteres ambiguos
// (0/O, 1/l/I) y con al menos uno de cada grupo.
const GRUPOS = { min: 'abcdefghijkmnpqrstuvwxyz', may: 'ABCDEFGHJKLMNPQRSTUVWXYZ', num: '23456789', sim: '!@#$%&*?-_+=' };
function generarClave(largo = 14, { simbolos = true } = {}) {
  largo = Math.min(64, Math.max(8, Number(largo) || 14));
  const grupos = [GRUPOS.min, GRUPOS.may, GRUPOS.num, ...(simbolos ? [GRUPOS.sim] : [])];
  const todos = grupos.join('');
  const out = grupos.map(g => g[crypto.randomInt(g.length)]);
  while (out.length < largo) out.push(todos[crypto.randomInt(todos.length)]);
  for (let i = out.length - 1; i > 0; i--) { const k = crypto.randomInt(i + 1); [out[i], out[k]] = [out[k], out[i]]; }
  return out.join('');
}

const zoho = require('./zohoMail')(descifrar);
const personasReg = require('./personas');
const { emitir } = require('./eventos');
const seguimiento = require('./seguimiento');
const catalogos = require('./catalogos');

// ── Utilidades ───────────────────────────────────────────────────────────────
// Clave de comparación de nombres: sin tildes, mayúsculas, espacios simples.
const normNombre = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
// En el inventario el responsable a veces trae su rol pegado ("Sol Vega /
// Agente", "Paula Vega TL", "Maverick Torres / TL 7"): se quita para cruzar.
const normCorreo = (s) => String(s || '').trim().toLowerCase();
const tituloNombre = (s) => String(s || '').toLowerCase().replace(/(^|[\s'.-])\p{L}/gu, m => m.toUpperCase()).trim();
const dominioDe = (correo) => (normCorreo(correo).split('@')[1] || '');

function parseCsv(texto) {
  const filas = [];
  let fila = [], campo = '', comillas = false;
  texto = texto.replace(/^﻿/, '');
  const sep = (texto.split('\n')[0].match(/;/g) || []).length > (texto.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comillas) {
      if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') comillas = false;
      else campo += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some(c => c.trim() !== '')) filas.push(fila);
      fila = [];
    } else campo += ch;
  }
  fila.push(campo);
  if (fila.some(c => c.trim() !== '')) filas.push(fila);
  return filas;
}

async function leerArchivo(nombre, base64) {
  const buf = Buffer.from(base64, 'base64');
  if (/\.xlsx$/i.test(nombre)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets[0];
    const filas = [];
    ws.eachRow({ includeEmpty: false }, row => {
      const vals = [];
      for (let c = 1; c <= ws.columnCount; c++) {
        const v = row.getCell(c).value;
        vals.push(v == null ? '' : typeof v === 'object' ? (v.text ?? v.result ?? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v))) : String(v));
      }
      filas.push(vals);
    });
    return filas;
  }
  return parseCsv(buf.toString('utf8'));
}

// Convierte las filas del archivo a registros comunes. Reconoce la exportación
// de usuarios de Zoho Mail (Usuarios → Exportar) y el Excel propio del módulo.
function interpretar(filas) {
  if (filas.length < 2) throw Object.assign(new Error('vacío'), { status: 400, msg: 'El archivo no tiene filas de datos.' });
  const cab = filas[0].map(h => normNombre(h));
  const idx = (...nombres) => cab.findIndex(h => nombres.includes(h));
  const val = (f, i) => (i >= 0 ? String(f[i] ?? '').trim() : '');

  const iFirst = idx('FIRST NAME'), iEmail = idx('EMAIL ADDRESS');
  if (iFirst >= 0 && iEmail >= 0) {
    const iLast = idx('LAST NAME'), iRole = idx('ROLE'), iLogin = idx('LAST LOGIN TIME');
    return {
      formato: 'Zoho Mail (exportación de usuarios)',
      registros: filas.slice(1).map(f => ({
        nombre: tituloNombre(`${val(f, iFirst)} ${val(f, iLast)}`),
        direccion: normCorreo(val(f, iEmail)),
        rol_servicio: val(f, iRole),
        ultimo_acceso: val(f, iLogin),
        // "New user" = nunca inició sesión → Creado; con fecha → Activo
        estado: /new user/i.test(val(f, iLogin)) ? 'Creado' : val(f, iLogin) ? 'Activo' : '',
        estadoSugerido: true,
        proveedor: 'Zoho',
      })).filter(r => r.direccion),
    };
  }

  const iNombre = idx('NOMBRE');
  if (iNombre < 0) throw Object.assign(new Error('formato'), { status: 400, msg: 'No se reconoce el archivo: necesita una columna "Nombre" (Excel de Correos) o "First Name" y "Email address" (exportación de usuarios de Zoho Mail).' });
  const c = {
    area: idx('AREA'), equipo: idx('EQUIPO', 'EQUIPO / MESA', 'MESA'), jerarquia: idx('JERARQUIA'),
    nota: idx('NOTA'), correo: idx('CORREO', 'EMAIL', 'DIRECCION'), dominio: idx('DOMINIO'),
    servicio: idx('SERVICIO'), oficina: idx('OFICINA'), estado: idx('ESTADO'),
    proveedor: idx('PROVEEDOR'), pais: idx('PAIS'), paisOficina: idx('PAIS OFICINA'), piso: idx('PISO'),
    // Ñ se normaliza a N: CONTRASEÑA llega como CONTRASENA
    clave: idx('CONTRASENA', 'CLAVE', 'PASSWORD'),
  };
  return {
    formato: 'Excel de Correos',
    registros: filas.slice(1).map(f => {
      const jer = JERARQUIAS.find(j => normNombre(j) === normNombre(val(f, c.jerarquia)));
      const est = ESTADOS.find(e => normNombre(e) === normNombre(val(f, c.estado)));
      return {
        nombre: val(f, iNombre), area: val(f, c.area), equipo: val(f, c.equipo) === '—' ? '' : val(f, c.equipo),
        jerarquia: jer || '', nota: val(f, c.nota), direccion: normCorreo(val(f, c.correo)),
        dominio: val(f, c.dominio).replace(/^@/, '').toLowerCase(), servicio: val(f, c.servicio),
        oficina: val(f, c.oficina), estado: est || '',
        proveedor: PROVEEDORES.find(p => normNombre(p) === normNombre(val(f, c.proveedor))) || '',
        pais: val(f, c.pais), paisOficina: val(f, c.paisOficina), piso: val(f, c.piso).toUpperCase(),
        clave: val(f, c.clave), // tal cual (respeta mayúsculas); nunca vuelve en la respuesta
      };
    }).filter(r => r.nombre),
  };
}

module.exports = function correosRouter({ pool, error500, usuarioActual, nivelCorreos }) {
  const r = express.Router();
  // Acceso (se lee de la BD en cada petición, no del token; ver auth.js):
  //  · gerente: permiso "Gerente de correos" (rol admin) o super admin del
  //    .env (CORREOS_SUPER_ADMINS, respaldo). Todo Correos.
  //  · gestor: permiso "Gestor de correos". Todos los edificios, pero solo
  //    las rutas de RUTAS_GESTOR: personas, pedidos y cuentas, claves,
  //    enlaces con el inventario, reparto por grupo, historial y exportar.
  //    Dominios/catálogos, cuentas admin de Zoho, reglas, importar, unir y
  //    borrar quedan para el gerente.
  //  · it: IT con edificio fijo, modo limitado a SU edificio y a RUTAS_IT.
  const RUTAS_IT = [
    /^GET \/$/, /^GET \/historial$/,
    /^POST \/personas$/, /^PUT \/personas\/\d+$/,
    /^POST \/enlaces(\/nueva|\/ignorar)?$/, /^DELETE \/enlaces$/,
    /^POST \/cuentas$/, /^PUT \/cuentas\/\d+$/,
    /^PUT \/cuentas\/\d+\/clave$/, /^POST \/cuentas\/\d+\/clave\/(generar|ver)$/,
  ];
  const RUTAS_GESTOR = [
    ...RUTAS_IT,
    /^POST \/personas\/ubicar-lote$/, /^GET \/exportar$/,
    // Crear y suspender/reactivar el buzón en Zoho (usa la cuenta admin del
    // dominio, pero no ve ni cambia sus credenciales)
    /^POST \/cuentas\/\d+\/zoho\/(crear|estado)$/,
  ];
  const permitida = (lista, req) => lista.some(rx => rx.test(`${req.method} ${req.path}`));
  // Un correo que queda Creado/Activo libera el ticket de credenciales que lo
  // esperaba, y uno suspendido puede cerrar una baja (ver seguimiento.js)
  r.use((req, res, next) => {
    if (req.method !== 'GET' && /^\/(cuentas|sincronizar|zoho)/.test(req.path)) {
      res.on('finish', () => { if (res.statusCode < 300) seguimiento.revisarLuego(pool); });
    }
    next();
  });
  r.use(async (req, res, next) => {
    try {
      const u = await usuarioActual(req.user?.id);
      const nivel = nivelCorreos(u);
      req.nivelCorreos = nivel;
      if (nivel === 'gerente') { req.alcance = null; return next(); }
      if (nivel === 'observador') {
        // Solo lectura: el GET principal, el historial y exportar. Si tiene
        // edificio fijo, ve solo ese (igual que el IT).
        if (req.method !== 'GET') return res.status(403).json({ error: 'Tu rol es de solo lectura.' });
        if (u.edificio_id == null) { req.alcance = null; return next(); }
        await asegurarEdificios(pool);
        const { rows } = await pool.query('SELECT id FROM correo_oficinas WHERE edificio_id = $1', [u.edificio_id]);
        req.alcance = { edificioId: u.edificio_id, oficinaIds: rows.map(o => o.id) };
        return next();
      }
      if (nivel === 'gestor') {
        if (!permitida(RUTAS_GESTOR, req)) return res.status(403).json({ error: 'Esto lo hace el gerente de correos' });
        req.alcance = null;
        return next();
      }
      if (nivel !== 'it') {
        return res.status(403).json({ error: 'Correos es para el gerente y los gestores de correos, y para el IT de cada edificio' });
      }
      if (!permitida(RUTAS_IT, req)) {
        return res.status(403).json({ error: 'Esto lo hace el gerente o un gestor de correos' });
      }
      await asegurarEdificios(pool);
      const { rows } = await pool.query('SELECT id FROM correo_oficinas WHERE edificio_id = $1', [u.edificio_id]);
      req.alcance = { edificioId: u.edificio_id, oficinaIds: rows.map(o => o.id) };
      const fuera = await fueraDeAlcance(req);
      if (fuera) return res.status(403).json({ error: fuera });
      next();
    } catch (err) { error500(res, err); }
  });

  // ¿La persona está en el edificio del IT?
  async function personaEnAlcance(req, id) {
    if (id == null || id === '') return false;
    const { rows: [p] } = await pool.query('SELECT oficina_id FROM correo_personas WHERE id = $1', [parseInt(id)]);
    return !!p && req.alcance.oficinaIds.includes(p.oficina_id);
  }
  // ¿Ese responsable del inventario tiene equipos en el edificio del IT?
  async function responsableEnAlcance(req, texto) {
    const clave = personasReg.claveResponsable(texto);
    if (!clave) return true; // la ruta responde el 400
    const { rows } = await pool.query(
      `SELECT responsable FROM equipos WHERE eliminado_en IS NULL AND edificio_id = $1 AND TRIM(COALESCE(responsable,'')) <> ''`, [req.alcance.edificioId]);
    return rows.some(e => personasReg.claveResponsable(e.responsable) === clave);
  }
  // Revisa que todo lo que toca la petición sea del edificio del IT.
  // Devuelve el motivo si no lo es.
  async function fueraDeAlcance(req) {
    const b = req.body || {};
    const otro = 'Esa persona no es de tu edificio';
    const [, recurso, id] = req.path.split('/');
    if (recurso === 'personas') {
      if (id && !(await personaEnAlcance(req, id))) return otro;
      if (req.method === 'POST' && !req.alcance.oficinaIds.includes(parseInt(b.oficina_id))) return 'Elige tu edificio';
      if (b.oficina_id !== undefined && !req.alcance.oficinaIds.includes(parseInt(b.oficina_id))) return 'Solo puedes ubicar personas en tu edificio';
    }
    if (recurso === 'cuentas') {
      if (id) {
        const { rows: [c] } = await pool.query('SELECT persona_id FROM correo_cuentas WHERE id = $1', [parseInt(id)]);
        if (c && !(await personaEnAlcance(req, c.persona_id))) return 'Ese correo no es de tu edificio';
      }
      if ((req.method === 'POST' && !id) || b.persona_id !== undefined) {
        if (!(await personaEnAlcance(req, b.persona_id))) return otro;
      }
    }
    if (recurso === 'enlaces') {
      if (!(await responsableEnAlcance(req, b.responsable || req.query.responsable))) return 'Ese responsable no tiene equipos en tu edificio';
      const pid = b.persona_id ?? req.query.persona_id;
      if (!id && !(await personaEnAlcance(req, pid))) return otro; // POST /enlaces y DELETE /enlaces
    }
    return null;
  }
  const quien = (req) => req.user.nombre || req.user.usuario;

  async function registrar(db, req, { persona_id, cuenta_id = null, persona_nombre, campo, ant = '', nuevo = '' }) {
    await db.query(
      `INSERT INTO correo_historial (persona_id, cuenta_id, persona_nombre, usuario_id, usuario_nombre, campo, valor_ant, valor_nuevo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [persona_id, cuenta_id, persona_nombre, req.user.id, quien(req), campo, String(ant ?? ''), String(nuevo ?? '')]
    );
  }

  // Nombres legibles para el historial de los campos que guardan un id
  async function etiqueta(db, campo, valor) {
    if (valor == null || valor === '') return '';
    if (campo === 'servicio_id') return (await db.query('SELECT dominio FROM correo_servicios WHERE id = $1', [valor])).rows[0]?.dominio || String(valor);
    if (campo === 'oficina_id')  return (await db.query('SELECT nombre FROM correo_oficinas WHERE id = $1', [valor])).rows[0]?.nombre || String(valor);
    return String(valor);
  }

  // ── Enlace con Inventario / Agentes ──────────────────────────────────────
  // Cada equipo está enlazado a su persona (equipos.persona_id, ver personas.js).
  // De los equipos de cada persona salen su edificio y su piso (el más
  // frecuente, sin BODEGA). Los responsables que todavía no se enlazaron a
  // nadie quedan agrupados por su nombre interno para enlazarlos a mano.
  async function cruceInventario(db) {
    const { rows } = await db.query(
      `SELECT q.id, q.persona_id, q.responsable, q.piso, q.edificio_id, e.nombre AS edificio,
              q.id_activo, q.marca_modelo, q.numero_serie, q.estado
         FROM equipos q LEFT JOIN edificios e ON e.id = q.edificio_id
        WHERE q.eliminado_en IS NULL AND (q.persona_id IS NOT NULL OR TRIM(COALESCE(q.responsable,'')) <> '')`);
    const { rows: ign } = await db.query('SELECT clave FROM responsables_ignorados');
    const ignorados = new Set(ign.map(x => x.clave));
    const masFrecuente = (m) => [...m].sort((x, y) => y[1] - x[1])[0]?.[0];
    const sumar = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    const porPersona = new Map();
    const sueltos = new Map();
    for (const e of rows) {
      const fuera = !e.piso || e.piso === 'BODEGA';
      if (e.persona_id != null) {
        if (!porPersona.has(e.persona_id)) porPersona.set(e.persona_id, { equipos: [], eds: new Map(), pisos: new Map(), internos: new Set() });
        const x = porPersona.get(e.persona_id);
        x.equipos.push({ id: e.id, id_activo: e.id_activo, marca_modelo: e.marca_modelo, numero_serie: e.numero_serie, estado: e.estado, piso: e.piso, edificio: e.edificio, responsable: e.responsable });
        if (e.responsable) x.internos.add(String(e.responsable).trim());
        if (!fuera) { sumar(x.eds, `${e.edificio_id}|${e.edificio}`); sumar(x.pisos, `${e.edificio_id}|${e.piso}`); }
        continue;
      }
      const k = personasReg.claveResponsable(e.responsable);
      if (!k || ignorados.has(k)) continue;
      if (!sueltos.has(k)) sueltos.set(k, { clave: k, textos: new Map(), eds: new Map(), pisos: new Map(), equipos: 0 });
      const x = sueltos.get(k);
      x.equipos++;
      sumar(x.textos, String(e.responsable).trim());
      if (!fuera) { sumar(x.eds, `${e.edificio_id}|${e.edificio}`); sumar(x.pisos, e.piso); }
    }
    const conUbicacion = (x) => {
      const ed = masFrecuente(x.eds);
      const [edificio_id, edificio] = ed ? ed.split('|') : [null, ''];
      return { edificio_id: edificio_id ? Number(edificio_id) : null, edificio };
    };
    for (const x of porPersona.values()) {
      Object.assign(x, conUbicacion(x));
      x.piso = masFrecuente(new Map([...x.pisos].filter(([k]) => k.startsWith(`${x.edificio_id}|`)).map(([k, n]) => [k.split('|')[1], n]))) || '';
    }
    const pendientes = [...sueltos.values()].map(x => ({
      clave: x.clave, texto: masFrecuente(x.textos), equipos: x.equipos, ...conUbicacion(x), piso: masFrecuente(x.pisos) || '',
    })).sort((a, b) => (a.edificio || '').localeCompare(b.edificio || '', 'es') || (a.piso || '').localeCompare(b.piso || '', 'es', { numeric: true }) || a.texto.localeCompare(b.texto, 'es'));
    return { porPersona, pendientes };
  }

  // Cada edificio del sistema existe también en Correos (vinculado). Si había
  // una oficina con el mismo nombre sin vincular, se vincula esa.
  async function asegurarEdificios(db) {
    const { rows: eds } = await db.query(
      'SELECT e.id, e.nombre FROM edificios e WHERE NOT EXISTS (SELECT 1 FROM correo_oficinas o WHERE o.edificio_id = e.id)');
    for (const e of eds) {
      const { rowCount } = await db.query('UPDATE correo_oficinas SET edificio_id = $1 WHERE nombre = $2 AND edificio_id IS NULL', [e.id, e.nombre]);
      if (!rowCount) await db.query('INSERT INTO correo_oficinas (nombre, edificio_id) VALUES ($1,$2) ON CONFLICT (nombre) DO NOTHING', [e.nombre, e.id]);
    }
  }

  // El edificio y el piso de cada persona salen de sus equipos enlazados
  // (así quien está en uno de los dos edificios de PY queda en el correcto).
  // Solo escribe cuando algo cambió, y lo deja en el historial. Devuelve lo
  // que corrigió en esta pasada, para avisarlo en la vista.
  async function alinearConAgentes(db, porPersona) {
    const { rows: ofs } = await db.query('SELECT id, nombre, edificio_id FROM correo_oficinas WHERE edificio_id IS NOT NULL');
    const oficinaDeEdificio = new Map(ofs.map(o => [o.edificio_id, o]));
    const { rows: personas } = await db.query('SELECT id, nombre, oficina_id, piso FROM correo_personas');
    const realineados = [];
    for (const p of personas) {
      const a = porPersona.get(p.id);
      const of = a && oficinaDeEdificio.get(a.edificio_id);
      if (!of) continue;
      const piso = a.piso || p.piso;
      if (of.id === p.oficina_id && piso === p.piso) continue;
      const anterior = p.oficina_id ? `${(await etiqueta(db, 'oficina_id', p.oficina_id))}${p.piso ? ` · ${p.piso}` : ''}` : 'Sin edificio';
      const nuevo = `${of.nombre}${piso ? ` · ${piso}` : ''}`;
      await db.query('UPDATE correo_personas SET oficina_id = $1, piso = $2, updated_at = NOW() WHERE id = $3', [of.id, piso, p.id]);
      await db.query(
        `INSERT INTO correo_historial (persona_id, persona_nombre, usuario_nombre, campo, valor_ant, valor_nuevo)
         VALUES ($1,$2,'Sincronización con Inventario','agente',$3,$4)`,
        [p.id, p.nombre, anterior, `${nuevo} (según sus equipos)`]);
      realineados.push({ nombre: p.nombre, anterior, nuevo });
    }
    return realineados;
  }

  // GET /api/correos — todo lo que necesita la vista en una llamada
  r.get('/', async (req, res) => {
    try {
      await asegurarEdificios(pool);
      await personasReg.enlazarPendientes(pool);
      const { porPersona, pendientes } = await cruceInventario(pool);
      const realineados = await alinearConAgentes(pool, porPersona);
      // Compatibilidad con la vista: "agentes sin correo" = nombres internos
      // del inventario que todavía no están enlazados a ninguna persona
      const sinCorreo = pendientes.filter(x => x.piso).map(x => ({ nombre: x.texto, edificio: x.edificio, piso: x.piso, equipos: x.equipos }));
      const [{ rows: personas }, { rows: cuentas }, { rows: oficinas }, { rows: servicios }, { rows: reglasRows },
             { rows: equiposOf }, { rows: servEq }, { rows: zohoRows }] = await Promise.all([
        // Candidatos y no tomados no tienen correo: se gestionan en su ficha
        pool.query(`SELECT * FROM correo_personas WHERE estado NOT IN ('candidato', 'no_tomado') ORDER BY orden, id`),
        pool.query(`SELECT id, persona_id, servicio_id, direccion, estado, rol_servicio, ultimo_acceso, notas,
                           zuid IS NOT NULL AS en_zoho, (clave_cifrada IS NOT NULL) AS tiene_clave, clave_actualizada, updated_at
                    FROM correo_cuentas ORDER BY direccion NULLS LAST, id`),
        pool.query(`SELECT o.id, o.nombre, o.pais, o.ubicacion, o.edificio_id, e.nombre AS edificio_nombre,
                           (SELECT COUNT(*)::int FROM correo_personas p WHERE p.oficina_id = o.id) AS uso
                    FROM correo_oficinas o LEFT JOIN edificios e ON e.id = o.edificio_id ORDER BY o.pais, o.nombre`),
        pool.query(`SELECT s.id, s.nombre, s.dominio, s.proveedor, s.pais, s.zoho_cuenta_id, s.verificado, s.notas, s.tipo,
                           (SELECT COUNT(*)::int FROM correo_cuentas c WHERE c.servicio_id = s.id) AS uso
                    FROM correo_servicios s ORDER BY s.pais, s.proveedor, s.dominio`),
        pool.query('SELECT jerarquia, proveedores FROM correo_reglas'),
        pool.query('SELECT * FROM correo_equipos ORDER BY piso, area'),
        pool.query('SELECT servicio_id, equipo_id FROM correo_servicio_equipos'),
        pool.query('SELECT * FROM correo_zoho_cuentas ORDER BY nombre'),
      ]);
      // Reglas: proveedores permitidos por jerarquía (vacío = cualquiera)
      const reglas = Object.fromEntries(JERARQUIAS.map(j => [j, reglasRows.find(x => x.jerarquia === j)?.proveedores || []]));
      // Pisos del inventario por edificio (para ofrecerlos en los edificios vinculados)
      const { rows: pisosInv } = await pool.query(
        `SELECT DISTINCT edificio_id, piso FROM equipos WHERE eliminado_en IS NULL AND piso IS NOT NULL AND piso NOT IN ('', 'BODEGA')`);
      const ordenPiso = (a, b) => a.localeCompare(b, 'es', { numeric: true });
      const enlaces = porPersona;
      const cuentasDe = new Map();
      for (const c of cuentas) {
        if (c.persona_id == null) continue;
        if (!cuentasDe.has(c.persona_id)) cuentasDe.set(c.persona_id, []);
        cuentasDe.get(c.persona_id).push(c);
      }
      // IT de un edificio: solo lo suyo
      const al = req.alcance;
      if (al) {
        const { rows: [ed] } = await pool.query('SELECT nombre FROM edificios WHERE id = $1', [al.edificioId]);
        const pendMios = pendientes.filter(x => x.edificio_id === al.edificioId);
        return res.json({
          modo: req.nivelCorreos === 'observador' ? 'observador' : 'it',
          limitado: { edificio_id: al.edificioId, edificio: ed?.nombre || '' },
          personas: personas.filter(p => al.oficinaIds.includes(p.oficina_id)).map(p => {
            const a = enlaces.get(p.id);
            return { ...p, cuentas: cuentasDe.get(p.id) || [],
              agente: a ? { edificio: a.edificio, piso: a.piso, equipos: a.equipos.length, lista: a.equipos, internos: [...a.internos] } : null };
          }),
          libres: [],
          oficinas: oficinas.filter(o => al.oficinaIds.includes(o.id)).map(o => ({
            ...o,
            equipos: equiposOf.filter(e => e.oficina_id === o.id),
            pisos: [...new Set([
              ...pisosInv.filter(x => x.edificio_id === o.edificio_id).map(x => x.piso),
              ...personas.filter(p => p.oficina_id === o.id && p.piso).map(p => p.piso),
              ...equiposOf.filter(e => e.oficina_id === o.id && e.piso).map(e => e.piso),
            ])].sort(ordenPiso),
          })),
          servicios: servicios.map(sv => ({ ...sv, equipo_ids: servEq.filter(x => x.servicio_id === sv.id).map(x => x.equipo_id) })),
          zoho: { cuentas: [], dcs: {}, scopes: [] },
          reglas, jerarquias: JERARQUIAS, estados: ESTADOS, proveedores: PROVEEDORES,
          alertasAgentes: { sinCorreo: pendMios.filter(x => x.piso).map(x => ({ nombre: x.texto, edificio: x.edificio, piso: x.piso, equipos: x.equipos })), realineados: [] },
          sinEnlazar: pendMios,
        });
      }
      // Gestor: todos los edificios, pero de las cuentas admin solo el nombre
      // y la clasificación (sin correo admin, ZOID ni Client ID)
      // El observador ve lo mismo que un gestor (sin datos de las cuentas admin)
      const gestor = req.nivelCorreos === 'gestor' || req.nivelCorreos === 'observador';
      res.json({
        modo: req.nivelCorreos === 'observador' ? 'observador' : gestor ? 'gestor' : 'gerente',
        personas: personas.map(p => {
          const a = enlaces.get(p.id);
          return {
            ...p,
            cuentas: cuentasDe.get(p.id) || [],
            agente: a ? { edificio: a.edificio, piso: a.piso, equipos: a.equipos.length, lista: a.equipos, internos: [...a.internos] } : null,
          };
        }),
        libres: cuentas.filter(c => c.persona_id == null),
        oficinas: oficinas.map(o => ({
          ...o,
          equipos: equiposOf.filter(e => e.oficina_id === o.id),
          // Pisos: los del inventario (si está vinculado) + los usados en Correos
          pisos: [...new Set([
            ...pisosInv.filter(x => o.edificio_id && x.edificio_id === o.edificio_id).map(x => x.piso),
            ...personas.filter(p => p.oficina_id === o.id && p.piso).map(p => p.piso),
            ...equiposOf.filter(e => e.oficina_id === o.id && e.piso).map(e => e.piso),
          ])].sort(ordenPiso),
        })),
        servicios: servicios.map(sv => ({ ...sv, equipo_ids: servEq.filter(x => x.servicio_id === sv.id).map(x => x.equipo_id) })),
        zoho: gestor
          ? { cuentas: zohoRows.map(z => { const c = zohoPublica(z); return { id: c.id, nombre: c.nombre, proveedor: c.proveedor, tipo: c.tipo, proyecto: c.proyecto, dominio_id: c.dominio_id, conectada: c.conectada }; }), dcs: {}, scopes: [] }
          : { cuentas: zohoRows.map(zohoPublica), dcs: Object.fromEntries(Object.entries(zoho.DCS).map(([k, v]) => [k, v.nombre])), scopes: zoho.SCOPES },
        tiposAdmin: TIPOS_ADMIN,
        reglas, jerarquias: JERARQUIAS, estados: ESTADOS, proveedores: PROVEEDORES,
        // Incongruencias entre Agentes (Inventario) y Correos: agentes reales
        // sin cuenta de correo, y lo que se acaba de realinear en esta pasada
        // (edificio/piso que no coincidían). Lo que ya coincide no aparece acá;
        // "sin equipo en Inventario" se deduce en el frontend de personas[].agente.
        alertasAgentes: { sinCorreo, realineados },
        // Nombres internos del inventario sin persona enlazada (para el Revisor)
        sinEnlazar: pendientes,
      });
    } catch (err) { error500(res, err); }
  });

  // ── Enlaces inventario ↔ persona ─────────────────────────────────────────
  // POST /enlaces { responsable, persona_id } — el nombre interno queda
  // guardado en la persona y todos los equipos con ese responsable se enlazan.
  r.post('/enlaces', async (req, res) => {
    const texto = String(req.body.responsable || '').trim();
    const clave = personasReg.claveResponsable(texto);
    const pid = Number(req.body.persona_id);
    if (!clave || !Number.isInteger(pid)) return res.status(400).json({ error: 'Falta el responsable o la persona' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [p] } = await client.query('SELECT id, nombre, nombre_interno FROM correo_personas WHERE id = $1 FOR UPDATE', [pid]);
      if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'La persona no existe' }); }
      const yaEs = personasReg.clavesPersona(p).includes(clave);
      if (!yaEs) {
        const nuevo = [...personasReg.internos(p.nombre_interno), texto].join(', ');
        await client.query('UPDATE correo_personas SET nombre_interno = $1, updated_at = NOW() WHERE id = $2', [nuevo, pid]);
        await registrar(client, req, { persona_id: pid, persona_nombre: p.nombre, campo: 'nombre_interno', ant: p.nombre_interno, nuevo });
      }
      const { rows: eqs } = await client.query(
        `SELECT id, responsable FROM equipos WHERE eliminado_en IS NULL AND TRIM(COALESCE(responsable,'')) <> ''`);
      const ids = eqs.filter(e => personasReg.claveResponsable(e.responsable) === clave).map(e => e.id);
      if (ids.length) await client.query('UPDATE equipos SET persona_id = $1 WHERE id = ANY($2::int[])', [pid, ids]);
      await client.query('DELETE FROM responsables_ignorados WHERE clave = $1', [clave]);
      await registrar(client, req, { persona_id: pid, persona_nombre: p.nombre, campo: 'enlace', ant: '', nuevo: `${texto} (${ids.length} equipos del inventario)` });
      await client.query('COMMIT');
      res.json({ ok: true, equipos: ids.length });
    } catch (err) { await client.query('ROLLBACK'); error500(res, err); }
    finally { client.release(); }
  });

  // POST /enlaces/nueva { responsable, nombre, jerarquia } — crea la persona
  // (con su nombre real si se conoce) y le enlaza los equipos.
  r.post('/enlaces/nueva', async (req, res) => {
    const texto = String(req.body.responsable || '').trim();
    const clave = personasReg.claveResponsable(texto);
    const nombre = tituloNombre(String(req.body.nombre || texto).trim());
    const jerarquia = JERARQUIAS.includes(req.body.jerarquia) ? req.body.jerarquia : 'Agente';
    if (!clave || !nombre) return res.status(400).json({ error: 'Falta el nombre' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const interno = personasReg.claveResponsable(nombre) === clave ? '' : texto;
      const { rows: [p] } = await client.query(
        `INSERT INTO correo_personas (nombre, jerarquia, nombre_interno, orden)
         VALUES ($1,$2,$3,(SELECT COALESCE(MAX(orden),0)+1 FROM correo_personas)) RETURNING id, nombre`, [nombre, jerarquia, interno]);
      const { rows: eqs } = await client.query(
        `SELECT id, responsable FROM equipos WHERE eliminado_en IS NULL AND TRIM(COALESCE(responsable,'')) <> ''`);
      const ids = eqs.filter(e => personasReg.claveResponsable(e.responsable) === clave).map(e => e.id);
      if (ids.length) await client.query('UPDATE equipos SET persona_id = $1 WHERE id = ANY($2::int[])', [p.id, ids]);
      await registrar(client, req, { persona_id: p.id, persona_nombre: p.nombre, campo: 'creacion', nuevo: `Creada desde el inventario (${texto}, ${ids.length} equipos)` });
      await client.query('COMMIT');
      res.status(201).json({ id: p.id, equipos: ids.length });
    } catch (err) { await client.query('ROLLBACK'); error500(res, err); }
    finally { client.release(); }
  });

  // POST /enlaces/ignorar { responsable, motivo } — no es una persona
  // (SERVER, SEGURIDAD, un área…): deja de aparecer como pendiente.
  r.post('/enlaces/ignorar', async (req, res) => {
    const texto = String(req.body.responsable || '').trim();
    const clave = personasReg.claveResponsable(texto);
    if (!clave) return res.status(400).json({ error: 'Falta el responsable' });
    try {
      await pool.query(
        `INSERT INTO responsables_ignorados (clave, texto, motivo) VALUES ($1,$2,$3)
         ON CONFLICT (clave) DO UPDATE SET motivo = EXCLUDED.motivo`, [clave, texto, String(req.body.motivo || '').trim()]);
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // DELETE /enlaces { persona_id, responsable } — deshace un enlace
  r.delete('/enlaces', async (req, res) => {
    const texto = String(req.body?.responsable || req.query.responsable || '').trim();
    const clave = personasReg.claveResponsable(texto);
    const pid = Number(req.body?.persona_id || req.query.persona_id);
    if (!clave || !Number.isInteger(pid)) return res.status(400).json({ error: 'Falta el responsable o la persona' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [p] } = await client.query('SELECT id, nombre, nombre_interno FROM correo_personas WHERE id = $1 FOR UPDATE', [pid]);
      if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'La persona no existe' }); }
      const nuevo = personasReg.internos(p.nombre_interno).filter(x => personasReg.claveResponsable(x) !== clave).join(', ');
      if (nuevo !== p.nombre_interno) await client.query('UPDATE correo_personas SET nombre_interno = $1, updated_at = NOW() WHERE id = $2', [nuevo, pid]);
      const { rows: eqs } = await client.query('SELECT id, responsable FROM equipos WHERE persona_id = $1', [pid]);
      const ids = eqs.filter(e => personasReg.claveResponsable(e.responsable) === clave).map(e => e.id);
      if (ids.length) await client.query('UPDATE equipos SET persona_id = NULL WHERE id = ANY($1::int[])', [ids]);
      await registrar(client, req, { persona_id: pid, persona_nombre: p.nombre, campo: 'enlace', ant: texto, nuevo: 'Enlace quitado' });
      await client.query('COMMIT');
      res.json({ ok: true });
    } catch (err) { await client.query('ROLLBACK'); error500(res, err); }
    finally { client.release(); }
  });

  // ── Personas ─────────────────────────────────────────────────────────────
  function validarPersona(b, parcial) {
    if (!parcial || b.nombre !== undefined) { if (!String(b.nombre || '').trim()) return 'El nombre es obligatorio'; }
    if (b.jerarquia !== undefined && !JERARQUIAS.includes(b.jerarquia)) return 'Jerarquía inválida';
    return null;
  }
  // Edificio del sistema al que pertenece una oficina de Correos ('' si no tiene)
  async function edificioDeOficina(db, oficinaId) {
    if (oficinaId == null || oficinaId === '') return '';
    const { rows: [o] } = await db.query('SELECT edificio_id FROM correo_oficinas WHERE id = $1', [parseInt(oficinaId)]);
    return o?.edificio_id != null ? String(o.edificio_id) : '';
  }
  // Área, equipo/mesa y piso salen de sus catálogos (el piso, del edificio).
  // Lanza { status: 400, msg } si algún valor no está en la lista.
  async function validarCatalogosPersona(b, old, oficinaId) {
    const padrePiso = await edificioDeOficina(pool, oficinaId);
    await catalogos.validarCampos(pool, b, [['area', 'area'], ['equipo', 'mesa'], ['piso', 'piso', padrePiso]], old);
  }

  r.post('/personas', async (req, res) => {
    try {
      const err = validarPersona(req.body, false);
      if (err) return res.status(400).json({ error: err });
      if (req.body.oficina_id && !(await pool.query('SELECT 1 FROM correo_oficinas WHERE id = $1 AND edificio_id IS NOT NULL', [parseInt(req.body.oficina_id)])).rowCount) {
        return res.status(400).json({ error: 'Elige un edificio del sistema.' });
      }
      await validarCatalogosPersona(req.body, null, req.body.oficina_id);
      const { rows: [{ max }] } = await pool.query('SELECT COALESCE(MAX(orden), 0) AS max FROM correo_personas');
      const { rows: [p] } = await pool.query(
        `INSERT INTO correo_personas (orden, nombre, area, equipo, jerarquia, nota, oficina_id, piso) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [max + 1, req.body.nombre.trim(), (req.body.area || '').trim(), (req.body.equipo || '').trim(), req.body.jerarquia || 'Agente', (req.body.nota || '').trim(),
         req.body.oficina_id ? parseInt(req.body.oficina_id) : null, String(req.body.piso || '').trim()]
      );
      await registrar(pool, req, { persona_id: p.id, persona_nombre: p.nombre, campo: 'creacion', nuevo: 'Persona agregada' });
      res.status(201).json(p);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.msg });
      error500(res, err);
    }
  });

  r.put('/personas/:id', async (req, res) => {
    try {
      const err = validarPersona(req.body, true);
      if (err) return res.status(400).json({ error: err });
      const { rows: [old] } = await pool.query('SELECT * FROM correo_personas WHERE id = $1', [req.params.id]);
      if (!old) return res.status(404).json({ error: 'No encontrado' });
      // Edificio y piso de un agente del inventario se cambian en Agentes, no aquí
      if ((req.body.oficina_id !== undefined || req.body.piso !== undefined) && (await pool.query("SELECT 1 FROM equipos WHERE persona_id = $1 AND eliminado_en IS NULL AND piso IS NOT NULL AND piso <> 'BODEGA' LIMIT 1", [old.id])).rowCount) {
        return res.status(400).json({ error: `${old.nombre} tiene equipos en el inventario: su edificio y piso salen de ahí (se cambian en Agentes / Inventario).` });
      }
      if (req.body.piso !== undefined) req.body.piso = String(req.body.piso || '').trim();
      await validarCatalogosPersona(req.body, old, req.body.oficina_id !== undefined ? req.body.oficina_id : old.oficina_id);
      const campos = ['nombre', 'area', 'equipo', 'jerarquia', 'nota', 'piso', 'nombre_interno'].filter(c => req.body[c] !== undefined && String(req.body[c]).trim() !== String(old[c]));
      for (const c of campos) {
        const nuevo = String(req.body[c]).trim();
        await pool.query(`UPDATE correo_personas SET ${c} = $1, updated_at = NOW() WHERE id = $2`, [nuevo, old.id]);
        await registrar(pool, req, { persona_id: old.id, persona_nombre: old.nombre, campo: c, ant: old[c], nuevo });
      }
      let n = campos.length;
      if (req.body.oficina_id !== undefined) {
        const of = req.body.oficina_id === '' || req.body.oficina_id == null ? null : parseInt(req.body.oficina_id);
        // Solo edificios del sistema: los edificios son el nivel macro de todo
        if (of != null && !(await pool.query('SELECT 1 FROM correo_oficinas WHERE id = $1 AND edificio_id IS NOT NULL', [of])).rowCount) {
          return res.status(400).json({ error: 'Elige un edificio del sistema (las oficinas sueltas ya no se usan).' });
        }
        if (of !== old.oficina_id) {
          await pool.query('UPDATE correo_personas SET oficina_id = $1, updated_at = NOW() WHERE id = $2', [of, old.id]);
          await registrar(pool, req, { persona_id: old.id, persona_nombre: old.nombre, campo: 'oficina_id',
            ant: await etiqueta(pool, 'oficina_id', old.oficina_id), nuevo: await etiqueta(pool, 'oficina_id', of) });
          n++;
        }
      }
      res.json({ ok: true, cambios: n });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.msg });
      error500(res, err);
    }
  });

  // POST /personas/ubicar-lote { ids, oficina_id, piso } — reparte de una vez
  // a varias personas en un edificio del sistema (ej. la gente de la oficina
  // suelta "PY" a Recoleta o Fotriem). Las que tienen equipos no se tocan:
  // su ubicación sale de sus equipos.
  r.post('/personas/ubicar-lote', async (req, res) => {
    const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
    const of = parseInt(req.body.oficina_id);
    let piso = String(req.body.piso || '').trim();
    if (!ids.length) return res.status(400).json({ error: 'No hay personas para mover' });
    const client = await pool.connect();
    try {
      const { rows: [oficina] } = await client.query('SELECT id, nombre, edificio_id FROM correo_oficinas WHERE id = $1 AND edificio_id IS NOT NULL', [of]);
      if (!oficina) return res.status(400).json({ error: 'Elige un edificio del sistema' });
      piso = await catalogos.validarValor(client, 'piso', piso, { padre: String(oficina.edificio_id) });
      await client.query('BEGIN');
      const { rows: personas } = await client.query(
        `SELECT p.* FROM correo_personas p WHERE p.id = ANY($1::int[])
           AND NOT EXISTS (SELECT 1 FROM equipos q WHERE q.persona_id = p.id AND q.eliminado_en IS NULL)`, [ids]);
      for (const p of personas) {
        const ant = `${await etiqueta(client, 'oficina_id', p.oficina_id)}${p.piso ? ` · ${p.piso}` : ''}`;
        await client.query('UPDATE correo_personas SET oficina_id = $1, piso = $2, updated_at = NOW() WHERE id = $3', [oficina.id, piso || p.piso, p.id]);
        await registrar(client, req, { persona_id: p.id, persona_nombre: p.nombre, campo: 'oficina_id', ant, nuevo: `${oficina.nombre}${(piso || p.piso) ? ` · ${piso || p.piso}` : ''}` });
      }
      await client.query('COMMIT');
      res.json({ ok: true, movidas: personas.length });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err.status) return res.status(err.status).json({ error: err.msg });
      error500(res, err);
    }
    finally { client.release(); }
  });

  r.delete('/personas/:id', async (req, res) => {
    try {
      const { rows: [p] } = await pool.query('DELETE FROM correo_personas WHERE id = $1 RETURNING *', [req.params.id]);
      if (!p) return res.status(404).json({ error: 'No encontrado' });
      await registrar(pool, req, { persona_id: null, persona_nombre: p.nombre, campo: 'eliminacion', ant: `${p.area} · ${p.equipo}`, nuevo: 'Persona eliminada; sus buzones quedaron libres' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // Unir duplicados: la persona :id se queda; `otra_id` le pasa sus correos y
  // su historial, completa los datos que :id no tenga y después se elimina.
  r.post('/personas/:id/unir', async (req, res) => {
    const client = await pool.connect();
    try {
      const id = parseInt(req.params.id), otra = parseInt(req.body.otra_id);
      if (!Number.isInteger(otra) || otra === id) return res.status(400).json({ error: 'Elige otra persona para unir' });
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM correo_personas WHERE id = ANY($1) FOR UPDATE', [[id, otra]]);
      const queda = rows.find(x => x.id === id), sale = rows.find(x => x.id === otra);
      if (!queda || !sale) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'No encontrado' }); }
      const { rowCount: correos } = await client.query('UPDATE correo_cuentas SET persona_id = $1, updated_at = NOW() WHERE persona_id = $2', [id, otra]);
      await client.query('UPDATE correo_historial SET persona_id = $1 WHERE persona_id = $2', [id, otra]);
      // Sus equipos del inventario y sus nombres internos también pasan
      await client.query('UPDATE equipos SET persona_id = $1 WHERE persona_id = $2', [id, otra]);
      const completar = {};
      const internos = [...new Set([...personasReg.internos(queda.nombre_interno), ...personasReg.internos(sale.nombre_interno),
        ...(personasReg.claveResponsable(sale.nombre) !== personasReg.claveResponsable(queda.nombre) ? [sale.nombre] : [])])].join(', ');
      if (internos !== queda.nombre_interno) completar.nombre_interno = internos;
      for (const campo of ['area', 'equipo', 'piso']) if (!queda[campo] && sale[campo]) completar[campo] = sale[campo];
      if (queda.oficina_id == null && sale.oficina_id != null) completar.oficina_id = sale.oficina_id;
      if (sale.nota && !queda.nota.includes(sale.nota)) completar.nota = [queda.nota, sale.nota].filter(Boolean).join(' · ');
      const campos = Object.keys(completar);
      if (campos.length) await client.query(
        `UPDATE correo_personas SET ${campos.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${campos.length + 1}`,
        [...campos.map(c => completar[c]), id]);
      await require('./fichaAgente').unirFichas(client, id, otra); // ficha del agente (RRHH, perfiles, documentos)
      await client.query('DELETE FROM correo_personas WHERE id = $1', [otra]);
      await registrar(client, req, { persona_id: id, persona_nombre: queda.nombre, campo: 'union',
        ant: `${sale.nombre} (id ${sale.id})`, nuevo: `Unida: ${correos} ${correos === 1 ? 'correo pasó' : 'correos pasaron'} a esta persona` });
      await client.query('COMMIT');
      res.json({ ok: true, correos });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  // ── Cuentas de correo (buzones) ──────────────────────────────────────────
  // Un buzón puede estar libre (sin persona): en el historial se identifica
  // por su dirección.
  async function cuentaCon(db, id) {
    const { rows: [c] } = await db.query(
      `SELECT c.*, COALESCE(p.nombre, c.direccion, 'Buzón libre') AS persona_nombre,
              s.dominio, s.zoho_cuenta_id
       FROM correo_cuentas c
       LEFT JOIN correo_personas p ON p.id = c.persona_id
       LEFT JOIN correo_servicios s ON s.id = c.servicio_id
       WHERE c.id = $1`, [id]);
    return c;
  }
  const CAMPOS_CUENTA = ['servicio_id', 'direccion', 'estado', 'notas'];
  function limpiarCuenta(b) {
    const out = {};
    if (b.servicio_id !== undefined) out.servicio_id = b.servicio_id === '' || b.servicio_id == null ? null : parseInt(b.servicio_id);
    if (b.direccion !== undefined)   out.direccion   = normCorreo(b.direccion) || null;
    if (b.estado !== undefined)      out.estado      = b.estado;
    if (b.notas !== undefined)       out.notas       = String(b.notas || '').trim();
    return out;
  }
  function validarCuenta(c) {
    if (c.estado !== undefined && !ESTADOS.includes(c.estado)) return 'Estado inválido';
    if (c.direccion && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.direccion)) return 'El correo no tiene un formato válido';
    return null;
  }
  const errorDuplicado = (res) => res.status(400).json({ error: 'Ese correo ya existe en la lista' });

  // POST /cuentas — con persona_id, un pedido para esa persona; sin él, un
  // buzón libre.
  r.post('/cuentas', async (req, res) => {
    try {
      const c = limpiarCuenta(req.body);
      const err = validarCuenta(c);
      if (err) return res.status(400).json({ error: err });
      let p = null;
      if (req.body.persona_id) {
        p = (await pool.query(
          `SELECT p.id, p.nombre, p.estado, o.edificio_id FROM correo_personas p LEFT JOIN correo_oficinas o ON o.id = p.oficina_id
            WHERE p.id = $1`, [req.body.persona_id])).rows[0];
        if (!p) return res.status(404).json({ error: 'Persona no encontrada' });
        if (p.estado === 'candidato' || p.estado === 'no_tomado') return res.status(400).json({ error: `${p.nombre} todavía no fue tomado: no se le pide correo` });
      } else if (!c.direccion) {
        return res.status(400).json({ error: 'Un buzón libre necesita su dirección' });
      }
      if (c.direccion && c.servicio_id == null) {
        c.servicio_id = (await pool.query('SELECT id FROM correo_servicios WHERE dominio = $1', [dominioDe(c.direccion)])).rows[0]?.id ?? null;
      }
      const { rows: [cta] } = await pool.query(
        `INSERT INTO correo_cuentas (persona_id, servicio_id, direccion, estado, notas) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [p?.id ?? null, c.servicio_id ?? null, c.direccion ?? null, c.estado || (p ? 'Pendiente' : 'Activo'), c.notas || '']
      );
      await registrar(pool, req, { persona_id: p?.id ?? null, cuenta_id: cta.id, persona_nombre: p?.nombre || c.direccion,
        campo: 'cuenta_creada', nuevo: c.direccion || 'Correo sin dirección' });
      res.status(201).json(cta);
      if (p) emitir('correo_pedido', { cuenta_id: cta.id, persona_id: p.id, nombre: p.nombre, direccion: c.direccion || null, edificio_id: p.edificio_id ?? null, usuario: quien(req) });
    } catch (err) {
      if (err.code === '23505') return errorDuplicado(res);
      error500(res, err);
    }
  });

  r.put('/cuentas/:id', async (req, res) => {
    try {
      const c = limpiarCuenta(req.body);
      const err = validarCuenta(c);
      if (err) return res.status(400).json({ error: err });
      const old = await cuentaCon(pool, req.params.id);
      if (!old) return res.status(404).json({ error: 'No encontrado' });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        let n = 0;
        for (const campo of CAMPOS_CUENTA) {
          if (c[campo] === undefined || String(c[campo] ?? '') === String(old[campo] ?? '')) continue;
          await client.query(`UPDATE correo_cuentas SET ${campo} = $1, updated_at = NOW() WHERE id = $2`, [c[campo], old.id]);
          await registrar(client, req, {
            persona_id: old.persona_id, cuenta_id: old.id, persona_nombre: old.persona_nombre, campo,
            ant: await etiqueta(client, campo, old[campo]), nuevo: await etiqueta(client, campo, c[campo]),
          });
          n++;
        }
        // Asignar el buzón a otra persona, o dejarlo libre (persona_id: null)
        if (req.body.persona_id !== undefined) {
          const nueva = req.body.persona_id === '' || req.body.persona_id == null ? null : parseInt(req.body.persona_id);
          if (nueva !== old.persona_id) {
            const nombreNueva = nueva ? (await client.query('SELECT nombre FROM correo_personas WHERE id = $1', [nueva])).rows[0]?.nombre : null;
            if (nueva && !nombreNueva) throw Object.assign(new Error('persona'), { status: 404, msg: 'Persona no encontrada' });
            await client.query('UPDATE correo_cuentas SET persona_id = $1, updated_at = NOW() WHERE id = $2', [nueva, old.id]);
            // Un solo registro, en el historial de quien recibe el buzón (o de
            // quien lo deja, si queda libre).
            await registrar(client, req, {
              persona_id: nueva ?? old.persona_id, cuenta_id: old.id, persona_nombre: nombreNueva || old.persona_nombre,
              campo: nueva ? 'asignacion' : 'liberado',
              ant: old.persona_id ? old.persona_nombre : 'Libre', nuevo: nombreNueva ? `${old.direccion} → ${nombreNueva}` : `${old.direccion} quedó libre`,
            });
            n++;
          }
        }
        await client.query('COMMIT');
        res.json({ ok: true, cambios: n });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally { client.release(); }
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.msg });
      if (err.code === '23505') return errorDuplicado(res);
      error500(res, err);
    }
  });

  r.delete('/cuentas/:id', async (req, res) => {
    try {
      const c = await cuentaCon(pool, req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      await pool.query('DELETE FROM correo_cuentas WHERE id = $1', [c.id]);
      await registrar(pool, req, { persona_id: c.persona_id, cuenta_id: c.id, persona_nombre: c.persona_nombre, campo: 'cuenta_eliminada',
        ant: c.direccion || '', nuevo: c.zuid ? 'Quitado de OfficeTech (sigue existiendo en Zoho)' : '' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Claves (solo super admin, como todo el módulo) ───────────────────────
  async function guardarClave(db, req, c, clave, detalle) {
    await db.query('UPDATE correo_cuentas SET clave_cifrada = $1, clave_actualizada = NOW() WHERE id = $2', [clave ? cifrar(clave) : null, c.id]);
    // El historial nunca guarda la clave, solo que cambió
    await registrar(db, req, { persona_id: c.persona_id, cuenta_id: c.id, persona_nombre: c.persona_nombre, campo: 'clave', nuevo: detalle });
  }

  r.put('/cuentas/:id/clave', async (req, res) => {
    try {
      const clave = String(req.body.clave ?? '');
      if (clave.length > 200) return res.status(400).json({ error: 'La clave es demasiado larga' });
      const c = await cuentaCon(pool, req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      await guardarClave(pool, req, c, clave, clave ? 'Clave actualizada (solo en OfficeTech)' : 'Clave borrada');
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // Genera una clave nueva. Con aplicarEnZoho la cambia también en Zoho
  // (necesita el buzón vinculado: sincronizado o creado desde aquí). Devuelve
  // la clave una sola vez para poder copiarla.
  r.post('/cuentas/:id/clave/generar', async (req, res) => {
    try {
      const c = await cuentaCon(pool, req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      const clave = generarClave(req.body.longitud, { simbolos: req.body.simbolos !== false });
      let enZoho = false;
      if (req.body.aplicarEnZoho) {
        const z = await zohoDe(c);
        if (!z || !c.zuid) return res.status(400).json({ error: 'Este buzón no está vinculado a Zoho. Sincroniza su cuenta Zoho primero.' });
        await zoho.resetPassword(z, c.zuid, clave);
        enZoho = true;
      }
      await guardarClave(pool, req, c, clave, enZoho ? 'Clave nueva aplicada en Zoho' : 'Clave nueva generada (solo en OfficeTech)');
      res.json({ clave, enZoho });
    } catch (err) {
      if (err.message?.startsWith('Zoho')) return res.status(502).json({ error: err.message });
      error500(res, err);
    }
  });

  r.post('/cuentas/:id/clave/ver', async (req, res) => {
    try {
      const c = await cuentaCon(pool, req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      if (!c.clave_cifrada) return res.status(404).json({ error: 'Este correo no tiene clave guardada' });
      let clave;
      try { clave = descifrar(c.clave_cifrada); }
      catch { return res.status(500).json({ error: 'No se pudo descifrar la clave. ¿Cambió la llave del servidor?' }); }
      await registrar(pool, req, { persona_id: c.persona_id, cuenta_id: c.id, persona_nombre: c.persona_nombre, campo: 'clave_vista', nuevo: c.direccion || '' });
      res.json({ clave });
    } catch (err) { error500(res, err); }
  });

  // ── Acciones en Zoho sobre un buzón ──────────────────────────────────────
  async function zohoDe(c) {
    if (!c.zoho_cuenta_id) return null;
    return (await pool.query('SELECT * FROM correo_zoho_cuentas WHERE id = $1', [c.zoho_cuenta_id])).rows[0] || null;
  }

  // Crea el buzón en Zoho con una clave nueva (o la indicada) y lo deja "Creado".
  r.post('/cuentas/:id/zoho/crear', async (req, res) => {
    try {
      const c = await cuentaCon(pool, req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      if (!c.direccion) return res.status(400).json({ error: 'Escribe primero la dirección del correo' });
      if (c.zuid) return res.status(400).json({ error: 'Este buzón ya existe en Zoho' });
      const z = await zohoDe(c);
      if (!z) return res.status(400).json({ error: `El dominio ${c.dominio || dominioDe(c.direccion)} no está vinculado a una cuenta Zoho. Vincúlalo en "Zoho" o sincroniza la cuenta.` });
      if (!z.zoid) return res.status(400).json({ error: 'La cuenta Zoho no tiene su organización (ZOID). Usa "Probar conexión" primero.' });
      const clave = String(req.body.clave || '').trim() || generarClave(14);
      const nombre = c.persona_id ? c.persona_nombre : '';
      const [firstName, ...resto] = nombre.split(/\s+/).filter(Boolean);
      const u = await zoho.crearUsuario(z, { email: c.direccion, password: clave, firstName, lastName: resto.join(' ') || undefined, displayName: nombre || undefined });
      await pool.query(`UPDATE correo_cuentas SET zuid = $1, account_id = $2, estado = 'Creado', updated_at = NOW() WHERE id = $3`,
        [u?.zuid != null ? String(u.zuid) : null, u?.accountId ?? null, c.id]);
      await registrar(pool, req, { persona_id: c.persona_id, cuenta_id: c.id, persona_nombre: c.persona_nombre, campo: 'zoho', ant: c.estado, nuevo: 'Buzón creado en Zoho' });
      await guardarClave(pool, req, c, clave, 'Clave inicial del buzón en Zoho');
      res.json({ ok: true, clave });
    } catch (err) {
      if (err.message?.startsWith('Zoho')) return res.status(502).json({ error: err.message });
      error500(res, err);
    }
  });

  // Suspende o reactiva el buzón en Zoho.
  r.post('/cuentas/:id/zoho/estado', async (req, res) => {
    try {
      const c = await cuentaCon(pool, req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      const z = await zohoDe(c);
      if (!z || !c.zuid || !c.account_id) return res.status(400).json({ error: 'Este buzón no está vinculado a Zoho. Sincroniza su cuenta Zoho primero.' });
      let estado;
      if (req.body.accion === 'activar') { await zoho.habilitar(z, c.account_id, c.zuid); estado = 'Activo'; }
      else if (req.body.accion === 'desactivar') { await zoho.deshabilitar(z, c.account_id, c.zuid); estado = 'Suspendido'; }
      else return res.status(400).json({ error: 'Acción inválida' });
      await pool.query('UPDATE correo_cuentas SET estado = $1, updated_at = NOW() WHERE id = $2', [estado, c.id]);
      await registrar(pool, req, { persona_id: c.persona_id, cuenta_id: c.id, persona_nombre: c.persona_nombre, campo: 'zoho', ant: c.estado,
        nuevo: estado === 'Activo' ? 'Reactivado en Zoho' : 'Suspendido en Zoho' });
      res.json({ ok: true, estado });
    } catch (err) {
      if (err.message?.startsWith('Zoho')) return res.status(502).json({ error: err.message });
      error500(res, err);
    }
  });

  // ── Catálogos ────────────────────────────────────────────────────────────
  const catalogo = (tabla, validar, columnas) => {
    r.post(`/${tabla}`, async (req, res) => {
      try {
        const v = await validar(req.body, null);
        if (typeof v === 'string') return res.status(400).json({ error: v });
        const { rows: [fila] } = await pool.query(
          `INSERT INTO correo_${tabla} (${columnas.join(',')}) VALUES (${columnas.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
          columnas.map(c => v[c]));
        res.status(201).json(fila);
      } catch (err) {
        if (err.status) return res.status(err.status).json({ error: err.msg });
        if (err.code === '23505') return res.status(400).json({ error: 'Ya existe en la lista' });
        if (err.code === '23503') return res.status(400).json({ error: 'El elemento relacionado (oficina, edificio o cuenta Zoho) ya no existe. Recarga la página.' });
        error500(res, err);
      }
    });
    r.put(`/${tabla}/:id`, async (req, res) => {
      try {
        const { rows: [old] } = await pool.query(`SELECT * FROM correo_${tabla} WHERE id = $1`, [req.params.id]);
        if (!old) return res.status(404).json({ error: 'No encontrado' });
        const v = await validar(req.body, old);
        if (typeof v === 'string') return res.status(400).json({ error: v });
        const { rowCount } = await pool.query(
          `UPDATE correo_${tabla} SET ${columnas.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${columnas.length + 1}`,
          [...columnas.map(c => v[c]), req.params.id]);
        if (!rowCount) return res.status(404).json({ error: 'No encontrado' });
        res.json({ ok: true });
      } catch (err) {
        if (err.status) return res.status(err.status).json({ error: err.msg });
        if (err.code === '23505') return res.status(400).json({ error: 'Ya existe en la lista' });
        if (err.code === '23503') return res.status(400).json({ error: 'El elemento relacionado (oficina, edificio o cuenta Zoho) ya no existe. Recarga la página.' });
        error500(res, err);
      }
    });
    r.delete(`/${tabla}/:id`, async (req, res) => {
      try {
        const { rowCount } = await pool.query(`DELETE FROM correo_${tabla} WHERE id = $1`, [req.params.id]);
        if (!rowCount) return res.status(404).json({ error: 'No encontrado' });
        res.json({ ok: true });
      } catch (err) { error500(res, err); }
    });
  };
  catalogo('oficinas', async (b, old) => {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) return 'El nombre de la oficina es obligatorio';
    const edificio_id = b.edificio_id === '' || b.edificio_id == null ? null : parseInt(b.edificio_id);
    const pais = await catalogos.validarValor(pool, 'pais', String(b.pais || '').trim(), { anterior: old?.pais });
    return { nombre, pais, ubicacion: String(b.ubicacion || '').trim(), edificio_id };
  }, ['nombre', 'pais', 'ubicacion', 'edificio_id']);
  catalogo('servicios', async (b, old) => {
    const dominio = String(b.dominio || '').trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(dominio)) return 'El dominio no es válido (ejemplo: empresa.com)';
    const proveedor = PROVEEDORES.includes(b.proveedor) ? b.proveedor : 'Otro';
    const zoho_cuenta_id = b.zoho_cuenta_id === '' || b.zoho_cuenta_id == null ? null : parseInt(b.zoho_cuenta_id);
    const pais = await catalogos.validarValor(pool, 'pais', String(b.pais || '').trim(), { anterior: old?.pais });
    return { nombre: String(b.nombre || '').trim() || proveedor, dominio, proveedor, pais,
             zoho_cuenta_id, notas: String(b.notas || '').trim(), tipo: TIPOS_ADMIN.includes(b.tipo) ? b.tipo : '' };
  }, ['nombre', 'dominio', 'proveedor', 'pais', 'zoho_cuenta_id', 'notas', 'tipo']);

  // Qué equipos (oficina + área) usan un dominio
  r.put('/servicios/:id/equipos', async (req, res) => {
    const client = await pool.connect();
    try {
      const ids = (Array.isArray(req.body.equipo_ids) ? req.body.equipo_ids : []).map(Number).filter(Number.isInteger);
      await client.query('BEGIN');
      await client.query('DELETE FROM correo_servicio_equipos WHERE servicio_id = $1', [req.params.id]);
      for (const e of ids) await client.query('INSERT INTO correo_servicio_equipos (servicio_id, equipo_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.params.id, e]);
      await client.query('COMMIT');
      res.json({ ok: true });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      error500(res, err);
    } finally { client.release(); }
  });

  // ── Equipos: oficina + área, con su Slack y Telegram ─────────────────────
  catalogo('equipos', async (b, old) => {
    const oficina_id = parseInt(b.oficina_id);
    if (!Number.isInteger(oficina_id) || !String(b.area || '').trim()) return 'Oficina y área son obligatorias';
    // Área, proyecto y piso salen de sus catálogos (el piso, del edificio)
    const c = { area: String(b.area || '').trim(), proyecto: String(b.proyecto || '').trim(), piso: String(b.piso || '').trim() };
    await catalogos.validarCampos(pool, c, [['area', 'area'], ['proyecto', 'proyecto'], ['piso', 'piso', await edificioDeOficina(pool, oficina_id)]], old);
    const { area, proyecto, piso } = c;
    return { oficina_id, piso, area, proyecto,
             slack: String(b.slack || '').trim(), telegram: String(b.telegram || '').trim(), notas: String(b.notas || '').trim() };
  }, ['oficina_id', 'piso', 'area', 'proyecto', 'slack', 'telegram', 'notas']);

  // ── Cuentas Zoho (organizaciones conectadas por API) ─────────────────────
  // Los secretos se guardan cifrados y nunca se devuelven.
  function zohoPublica(c) {
    return {
      id: c.id, nombre: c.nombre, proveedor: c.proveedor, admin_email: c.admin_email,
      tipo: c.tipo || '', proyecto: c.proyecto || '', dominio_id: c.dominio_id ?? null,
      dc: c.dc, zoid: c.zoid, client_id: c.client_id, notas: c.notas, ultimo_sync: c.ultimo_sync,
      tiene_secret: !!c.client_secret_enc, conectada: c.proveedor === 'Zoho' && zoho.configurada(c),
    };
  }
  async function guardarZoho(b, id) {
    const c = { nombre: String(b.nombre || '').trim(), dc: zoho.DCS[b.dc] ? b.dc : 'com', zoid: String(b.zoid || '').trim() || null,
                client_id: String(b.client_id || '').trim() || null, notas: String(b.notas || '').trim(),
                proveedor: b.proveedor === 'Google Workspace' ? 'Google Workspace' : 'Zoho',
                admin_email: String(b.admin_email || '').trim().toLowerCase(),
                tipo: TIPOS_ADMIN.includes(b.tipo) ? b.tipo : '', proyecto: '', dominio_id: null };
    if (!c.nombre) throw Object.assign(new Error('nombre'), { status: 400, msg: 'El nombre es obligatorio' });
    // Una cuenta de proyecto dice de qué proyecto es; una legal, de qué dominio
    if (c.tipo === 'proyecto') {
      c.proyecto = String(b.proyecto || '').trim();
      if (!c.proyecto) throw Object.assign(new Error('proyecto'), { status: 400, msg: 'Elige el proyecto de esta cuenta admin' });
    }
    if (c.tipo === 'legal') {
      c.dominio_id = parseInt(b.dominio_id);
      if (!Number.isInteger(c.dominio_id) || !(await pool.query('SELECT 1 FROM correo_servicios WHERE id = $1', [c.dominio_id])).rowCount) {
        throw Object.assign(new Error('dominio'), { status: 400, msg: 'Elige el dominio legal de esta cuenta admin' });
      }
    }
    if (c.admin_email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(c.admin_email)) throw Object.assign(new Error('email'), { status: 400, msg: 'El correo admin no es válido' });
    if (id) await pool.query('UPDATE correo_zoho_cuentas SET nombre=$1, dc=$2, zoid=$3, client_id=$4, notas=$5, proveedor=$6, admin_email=$7, tipo=$8, proyecto=$9, dominio_id=$10 WHERE id=$11',
      [c.nombre, c.dc, c.zoid, c.client_id, c.notas, c.proveedor, c.admin_email, c.tipo, c.proyecto, c.dominio_id, id]);
    else id = (await pool.query('INSERT INTO correo_zoho_cuentas (nombre, dc, zoid, client_id, notas, proveedor, admin_email, tipo, proyecto, dominio_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [c.nombre, c.dc, c.zoid, c.client_id, c.notas, c.proveedor, c.admin_email, c.tipo, c.proyecto, c.dominio_id])).rows[0].id;
    if (String(b.client_secret || '').trim()) await pool.query('UPDATE correo_zoho_cuentas SET client_secret_enc=$1 WHERE id=$2', [cifrar(String(b.client_secret).trim()), id]);
    zoho.olvidarToken(id);
    return id;
  }
  const zohoPorId = async (id) => (await pool.query('SELECT * FROM correo_zoho_cuentas WHERE id = $1', [id])).rows[0];
  const errorZoho = (res, err) => {
    if (err.status) return res.status(err.status).json({ error: err.msg });
    if (err.code === '23505') return res.status(400).json({ error: 'Ya existe una cuenta Zoho con ese nombre' });
    if (/^Zoho/.test(err.message || '')) return res.status(502).json({ error: err.message });
    if (err.cause || err.name === 'TypeError') return res.status(502).json({ error: 'No se pudo conectar con Zoho. Revisa la conexión a internet del servidor.' });
    return error500(res, err);
  };
  const registrarZoho = (req, nombre, accion, detalle = '') =>
    registrar(pool, req, { persona_id: null, persona_nombre: `Zoho · ${nombre}`, campo: 'zoho', ant: accion, nuevo: detalle });

  r.post('/zoho', async (req, res) => {
    try { const id = await guardarZoho(req.body); await registrarZoho(req, req.body.nombre, 'Cuenta agregada'); res.status(201).json({ id }); }
    catch (err) { errorZoho(res, err); }
  });
  r.put('/zoho/:id', async (req, res) => {
    try { await guardarZoho(req.body, parseInt(req.params.id)); await registrarZoho(req, req.body.nombre, 'Cuenta editada', req.body.client_secret ? 'Client Secret actualizado' : ''); res.json({ ok: true }); }
    catch (err) { errorZoho(res, err); }
  });
  r.delete('/zoho/:id', async (req, res) => {
    try {
      const c = await zohoPorId(req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      await pool.query('DELETE FROM correo_zoho_cuentas WHERE id = $1', [c.id]);
      zoho.olvidarToken(c.id);
      await registrarZoho(req, c.nombre, 'Cuenta quitada', 'Los buzones siguen en OfficeTech y en Zoho');
      res.json({ ok: true });
    } catch (err) { errorZoho(res, err); }
  });
  // Agrupar dominios bajo una cuenta admin. Solo mueve dominios del mismo
  // proveedor; los que se quitan de la lista no se tocan (se quitan uno a uno).
  r.put('/zoho/:id/dominios', async (req, res) => {
    try {
      const c = await zohoPorId(req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      const agregar = (Array.isArray(req.body.agregar) ? req.body.agregar : []).map(Number).filter(Number.isInteger);
      const quitar = (Array.isArray(req.body.quitar) ? req.body.quitar : []).map(Number).filter(Number.isInteger);
      const { rows: movidos } = agregar.length ? await pool.query(
        'UPDATE correo_servicios SET zoho_cuenta_id = $1 WHERE id = ANY($2) AND proveedor = $3 RETURNING dominio', [c.id, agregar, c.proveedor]) : { rows: [] };
      const { rows: quitados } = quitar.length ? await pool.query(
        'UPDATE correo_servicios SET zoho_cuenta_id = NULL WHERE id = ANY($1) AND zoho_cuenta_id = $2 RETURNING dominio', [quitar, c.id]) : { rows: [] };
      if (movidos.length) await registrarZoho(req, c.nombre, 'Dominios agregados', movidos.map(x => x.dominio).join(', '));
      if (quitados.length) await registrarZoho(req, c.nombre, 'Dominios quitados', quitados.map(x => x.dominio).join(', '));
      res.json({ ok: true, agregados: movidos.length, quitados: quitados.length });
    } catch (err) { errorZoho(res, err); }
  });

  // Crea (o reusa) una cuenta admin temporal y le asigna todos los dominios
  // de ese proveedor que todavía no tienen cuenta admin. Las claves de la API
  // se agregan después, desde la misma cuenta.
  r.post('/zoho/agrupar-sueltos', async (req, res) => {
    const proveedor = req.body.proveedor === 'Google Workspace' ? 'Google Workspace' : 'Zoho';
    const nombre = proveedor === 'Zoho' ? 'Admin Zoho temporal' : 'Admin Google temporal';
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: sueltos } = await client.query(
        'SELECT id, dominio FROM correo_servicios WHERE proveedor = $1 AND zoho_cuenta_id IS NULL ORDER BY dominio', [proveedor]);
      if (!sueltos.length) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'No hay dominios sin cuenta admin para agrupar' }); }
      let id = (await client.query('SELECT id FROM correo_zoho_cuentas WHERE nombre = $1', [nombre])).rows[0]?.id;
      if (!id) id = (await client.query(
        `INSERT INTO correo_zoho_cuentas (nombre, proveedor, notas) VALUES ($1, $2, 'Creada para agrupar los dominios existentes. Falta el correo admin y conectar la API.') RETURNING id`,
        [nombre, proveedor])).rows[0].id;
      await client.query('UPDATE correo_servicios SET zoho_cuenta_id = $1 WHERE id = ANY($2)', [id, sueltos.map(x => x.id)]);
      await client.query('COMMIT');
      await registrarZoho(req, nombre, 'Dominios agrupados', sueltos.map(x => x.dominio).join(', '));
      res.json({ ok: true, id, nombre, dominios: sueltos.length });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      errorZoho(res, err);
    } finally { client.release(); }
  });

  // Canjea el código del Self Client por el refresh token (se guarda cifrado)
  r.post('/zoho/:id/conectar', async (req, res) => {
    try {
      const c = await zohoPorId(req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      if (c.proveedor !== 'Zoho') return res.status(400).json({ error: 'La conexión por API es solo para cuentas Zoho' });
      const rt = await zoho.canjearCodigo(c, String(req.body.codigo || '').trim());
      await pool.query('UPDATE correo_zoho_cuentas SET refresh_token_enc = $1 WHERE id = $2', [cifrar(rt), c.id]);
      await registrarZoho(req, c.nombre, 'Conectada a Zoho');
      res.json({ ok: true });
    } catch (err) { errorZoho(res, err); }
  });
  r.post('/zoho/:id/probar', async (req, res) => {
    try {
      const c = await zohoPorId(req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      if (c.proveedor !== 'Zoho') return res.status(400).json({ error: 'La conexión por API es solo para cuentas Zoho' });
      const org = await zoho.organizacion(c);
      if (!c.zoid && org?.zoid) await pool.query('UPDATE correo_zoho_cuentas SET zoid = $1 WHERE id = $2', [String(org.zoid), c.id]);
      res.json({ ok: true, org: { zoid: org?.zoid, nombre: org?.orgName, usuarios: org?.usersCount } });
    } catch (err) { errorZoho(res, err); }
  });

  // Sincroniza dominios y buzones desde Zoho. Con aplicar=false solo muestra
  // qué cambiaría. Nunca borra: un buzón que ya no está en Zoho no se toca.
  r.post('/zoho/:id/sincronizar', async (req, res) => {
    const aplicar = !!req.body.aplicar;
    let client;
    try {
      let c = await zohoPorId(req.params.id);
      if (!c) return res.status(404).json({ error: 'No encontrado' });
      if (c.proveedor !== 'Zoho') return res.status(400).json({ error: 'La conexión por API es solo para cuentas Zoho' });
      if (!c.zoid) {
        const org = await zoho.organizacion(c);
        if (!org?.zoid) return res.status(400).json({ error: 'No se pudo obtener la organización (ZOID). Cárgala a mano.' });
        await pool.query('UPDATE correo_zoho_cuentas SET zoid = $1 WHERE id = $2', [String(org.zoid), c.id]);
        c = { ...c, zoid: String(org.zoid) };
      }
      const [doms, users] = await Promise.all([zoho.dominios(c), zoho.usuarios(c)]);
      client = await pool.connect();
      await client.query('BEGIN');
      const r2 = { cuenta: c.nombre, enZoho: users.length, dominiosNuevos: [], dominiosVinculados: [], buzonesNuevos: [], buzonesActualizados: [], sinCambios: 0, aplicado: aplicar };
      const servicios = new Map((await client.query('SELECT * FROM correo_servicios')).rows.map(sv => [sv.dominio, sv]));
      for (const d of doms) {
        const dominio = String(d.domainName || '').toLowerCase();
        if (!dominio) continue;
        const ex = servicios.get(dominio);
        if (!ex) {
          r2.dominiosNuevos.push(dominio);
          if (aplicar) servicios.set(dominio, (await client.query(
            `INSERT INTO correo_servicios (nombre, dominio, proveedor, zoho_cuenta_id, verificado) VALUES ('Zoho',$1,'Zoho',$2,$3) RETURNING *`,
            [dominio, c.id, !!d.verificationStatus])).rows[0]);
        } else if (ex.zoho_cuenta_id !== c.id || ex.proveedor !== 'Zoho') {
          r2.dominiosVinculados.push(dominio);
          if (aplicar) await client.query(`UPDATE correo_servicios SET zoho_cuenta_id = $1, proveedor = 'Zoho', verificado = $2 WHERE id = $3`, [c.id, !!d.verificationStatus, ex.id]);
        }
      }
      for (const u of users) {
        const email = normCorreo(u.primaryEmailAddress || u.mailboxAddress);
        if (!email) continue;
        const habilitado = u.enabled !== false && u.status !== false && u.mailboxStatus !== 'disabled';
        const { rows: [ex] } = await client.query('SELECT * FROM correo_cuentas WHERE LOWER(direccion) = $1', [email]);
        if (ex) {
          let estado = ex.estado;
          if (!habilitado && estado !== 'Dado de baja') estado = 'Suspendido';
          if (habilitado && ['Suspendido', 'Pendiente', 'Solicitado'].includes(estado)) estado = 'Activo';
          const cambios = [];
          if (estado !== ex.estado) cambios.push(`Estado: ${ex.estado} → ${estado}`);
          if (String(u.zuid) !== String(ex.zuid ?? '')) cambios.push('Vinculado a Zoho');
          if (cambios.length) {
            r2.buzonesActualizados.push({ correo: email, cambios });
            if (aplicar) {
              await client.query('UPDATE correo_cuentas SET zuid = $1, account_id = $2, estado = $3, updated_at = NOW() WHERE id = $4', [String(u.zuid), u.accountId ?? null, estado, ex.id]);
              if (estado !== ex.estado) {
                const pn = ex.persona_id ? (await client.query('SELECT nombre FROM correo_personas WHERE id = $1', [ex.persona_id])).rows[0]?.nombre : email;
                await registrar(client, req, { persona_id: ex.persona_id, cuenta_id: ex.id, persona_nombre: pn, campo: 'estado', ant: ex.estado, nuevo: `${estado} (según Zoho)` });
              }
            }
          } else r2.sinCambios++;
        } else {
          const nombre = String(u.displayName || [u.firstName, u.lastName].filter(Boolean).join(' ') || '').trim();
          r2.buzonesNuevos.push(nombre ? `${email} (${nombre})` : email);
          if (aplicar) {
            const servicio_id = servicios.get(dominioDe(email))?.id ?? null;
            // Entra como buzón libre: asignarlo a una persona es una decisión aparte.
            const { rows: [nueva] } = await client.query(
              `INSERT INTO correo_cuentas (persona_id, servicio_id, direccion, estado, zuid, account_id, notas) VALUES (NULL,$1,$2,$3,$4,$5,$6) RETURNING id`,
              [servicio_id, email, habilitado ? 'Activo' : 'Suspendido', String(u.zuid), u.accountId ?? null, nombre ? `En Zoho figura como: ${nombre}` : 'Importado desde Zoho']);
            await registrar(client, req, { persona_id: null, cuenta_id: nueva.id, persona_nombre: email, campo: 'zoho', nuevo: 'Buzón traído desde Zoho' });
          }
        }
      }
      if (aplicar) {
        await client.query('UPDATE correo_zoho_cuentas SET ultimo_sync = NOW() WHERE id = $1', [c.id]);
        await client.query('COMMIT');
        await registrarZoho(req, c.nombre, 'Sincronizada', `${r2.buzonesNuevos.length} buzones nuevos, ${r2.buzonesActualizados.length} actualizados`);
      } else await client.query('ROLLBACK');
      res.json(r2);
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      errorZoho(res, err);
    } finally { client?.release(); }
  });

  // ── Reglas: qué proveedor corresponde a cada jerarquía ───────────────────
  r.put('/reglas', async (req, res) => {
    try {
      const { jerarquia } = req.body;
      if (!JERARQUIAS.includes(jerarquia)) return res.status(400).json({ error: 'Jerarquía inválida' });
      const proveedores = (Array.isArray(req.body.proveedores) ? req.body.proveedores : []).filter(p => PROVEEDORES.includes(p));
      const { rows: [ant] } = await pool.query('SELECT proveedores FROM correo_reglas WHERE jerarquia = $1', [jerarquia]);
      await pool.query(
        `INSERT INTO correo_reglas (jerarquia, proveedores) VALUES ($1,$2)
         ON CONFLICT (jerarquia) DO UPDATE SET proveedores = $2`, [jerarquia, proveedores]);
      await registrar(pool, req, { persona_id: null, persona_nombre: `Regla · ${jerarquia}`, campo: 'regla',
        ant: (ant?.proveedores || []).join(', ') || 'Cualquiera', nuevo: proveedores.join(', ') || 'Cualquiera' });
      res.json({ ok: true });
    } catch (err) { error500(res, err); }
  });

  // ── Historial ────────────────────────────────────────────────────────────
  r.get('/historial', async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit) || 100, 300);
      const params = [];
      let q = 'SELECT * FROM correo_historial';
      if (req.query.persona_id) { params.push(req.query.persona_id); q += ` WHERE persona_id = $1`; }
      // IT de un edificio: solo el historial de su gente
      if (req.alcance) {
        params.push(req.alcance.oficinaIds);
        q += `${params.length > 1 ? ' AND' : ' WHERE'} persona_id IN (SELECT id FROM correo_personas WHERE oficina_id = ANY($${params.length}::int[]))`;
      }
      params.push(limit);
      q += ` ORDER BY created_at DESC, id DESC LIMIT $${params.length}`;
      res.json((await pool.query(q, params)).rows);
    } catch (err) { error500(res, err); }
  });

  // ── Exportar a Excel ─────────────────────────────────────────────────────
  r.get('/exportar', async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT o.pais AS pais_oficina, o.nombre AS oficina, p.piso, p.area, p.equipo, p.jerarquia, p.nombre, p.nota,
               c.direccion, s.proveedor, s.dominio, s.pais, c.estado, c.rol_servicio, c.ultimo_acceso
        FROM correo_personas p
        LEFT JOIN correo_oficinas o ON o.id = p.oficina_id
        LEFT JOIN correo_cuentas c ON c.persona_id = p.id
        LEFT JOIN correo_servicios s ON s.id = c.servicio_id
        UNION ALL
        SELECT '' AS pais_oficina, 'Buzones libres' AS oficina, '' AS piso, '' AS area, '' AS equipo, '' AS jerarquia, '' AS nombre, c.notas AS nota,
               c.direccion, s.proveedor, s.dominio, s.pais, c.estado, c.rol_servicio, c.ultimo_acceso
        FROM correo_cuentas c LEFT JOIN correo_servicios s ON s.id = c.servicio_id
        WHERE c.persona_id IS NULL
        ORDER BY 1, 2, 3, 7, 9`);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Correos');
      ws.columns = [
        { header: 'País oficina', key: 'pais_oficina', width: 14 }, { header: 'Oficina', key: 'oficina', width: 16 }, { header: 'Piso', key: 'piso', width: 10 },
        { header: 'Área', key: 'area', width: 16 }, { header: 'Equipo', key: 'equipo', width: 16 },
        { header: 'Jerarquía', key: 'jerarquia', width: 20 }, { header: 'Nombre', key: 'nombre', width: 26 },
        { header: 'Nota', key: 'nota', width: 24 }, { header: 'Correo', key: 'direccion', width: 34 },
        { header: 'Proveedor', key: 'proveedor', width: 18 }, { header: 'Dominio', key: 'dominio', width: 20 },
        { header: 'País', key: 'pais', width: 12 }, { header: 'Estado', key: 'estado', width: 14 },
        { header: 'Rol en el servicio', key: 'rol_servicio', width: 18 }, { header: 'Último acceso', key: 'ultimo_acceso', width: 16 },
      ];
      ws.getRow(1).eachCell(cell => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
      });
      rows.forEach(r2 => ws.addRow(r2));
      ws.autoFilter = { from: 'A1', to: 'O1' };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="correos_${new Date().toISOString().slice(0, 10)}.xlsx"`);
      await wb.xlsx.write(res);
      res.end();
    } catch (err) { error500(res, err); }
  });

  // ── Importar (vista previa y aplicar) ────────────────────────────────────
  // Body: { nombre: "archivo.csv|xlsx", archivo: <base64>, aplicar: bool }.
  // Cruza por correo; si el correo no existe, por nombre de persona; si
  // tampoco, crea la persona. Solo completa o cambia lo que el archivo trae:
  // nunca borra datos. Un estado manual (Suspendido, Dado de baja) no lo pisa
  // el estado sugerido por la exportación de Zoho.
  r.post('/importar', async (req, res) => {
    const { nombre, archivo, aplicar } = req.body;
    if (!nombre || !archivo) return res.status(400).json({ error: 'Falta el archivo' });
    if (!/\.(csv|xlsx)$/i.test(nombre)) return res.status(400).json({ error: 'El archivo debe ser .csv o .xlsx' });
    const client = await pool.connect();
    try {
      const { formato, registros } = interpretar(await leerArchivo(nombre, archivo));
      await client.query('BEGIN');
      const { rows: personas } = await client.query('SELECT * FROM correo_personas');
      const { rows: cuentas }  = await client.query('SELECT * FROM correo_cuentas');
      const { rows: servicios } = await client.query('SELECT * FROM correo_servicios');
      const { rows: oficinas }  = await client.query('SELECT * FROM correo_oficinas');
      const personaPorNombre = new Map(personas.map(p => [normNombre(p.nombre), p]));
      const personaPorId = new Map(personas.map(p => [p.id, p]));
      const cuentaPorCorreo = new Map(cuentas.filter(c => c.direccion).map(c => [normCorreo(c.direccion), c]));
      const servicioPorDominio = new Map(servicios.map(s => [s.dominio, s]));
      const oficinaPorNombre = new Map(oficinas.map(o => [normNombre(o.nombre), o]));
      let orden = Math.max(0, ...personas.map(p => p.orden));

      const resumen = { formato, filas: registros.length, personasNuevas: [], correosNuevos: [], actualizados: [], sinCambios: 0, errores: [], serviciosNuevos: [], oficinasNuevas: [], fueraDeCatalogo: [],
        // Correos a los que se les guardará contraseña (nunca el texto de la clave)
        clavesNuevas: [] };
      const vistos = new Set();
      // Valores de área, mesa y piso que no están en los catálogos: no frenan
      // la importación, se informan en la vista previa para que el admin los
      // agregue a la lista (o corrija el archivo).
      const aRevisar = [];
      const edificioOficina = new Map(oficinas.map(o => [o.id, o.edificio_id != null ? String(o.edificio_id) : '']));

      async function servicioPara(dominio, reg) {
        if (!dominio) return null;
        let s = servicioPorDominio.get(dominio);
        if (!s) {
          const proveedor = reg.proveedor || 'Otro';
          s = { id: null, dominio, nombre: reg.servicio || proveedor, proveedor, pais: reg.pais || '' };
          if (aplicar) s = (await client.query('INSERT INTO correo_servicios (nombre, dominio, proveedor, pais) VALUES ($1,$2,$3,$4) RETURNING *', [s.nombre, dominio, proveedor, s.pais])).rows[0];
          servicioPorDominio.set(dominio, s);
          resumen.serviciosNuevos.push(dominio);
        }
        return s;
      }
      async function oficinaPara(nombreOf, pais) {
        if (!nombreOf) return null;
        let o = oficinaPorNombre.get(normNombre(nombreOf));
        if (!o) {
          o = { id: null, nombre: nombreOf, pais: pais || '' };
          if (aplicar) o = (await client.query('INSERT INTO correo_oficinas (nombre, pais) VALUES ($1,$2) RETURNING *', [nombreOf, o.pais])).rows[0];
          oficinaPorNombre.set(normNombre(nombreOf), o);
          resumen.oficinasNuevas.push(nombreOf);
        }
        return o;
      }

      for (const [i, reg] of registros.entries()) {
        const fila = i + 2;
        if (reg.direccion && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reg.direccion)) { resumen.errores.push(`Fila ${fila}: el correo "${reg.direccion}" no es válido`); continue; }
        if (reg.direccion && vistos.has(reg.direccion)) { resumen.errores.push(`Fila ${fila}: el correo ${reg.direccion} está repetido en el archivo`); continue; }
        if (reg.clave && !reg.direccion) { resumen.errores.push(`Fila ${fila}: la contraseña necesita un correo`); continue; }
        if (reg.clave && reg.clave.length > 200) { resumen.errores.push(`Fila ${fila}: la contraseña es demasiado larga`); continue; }
        if (reg.direccion) vistos.add(reg.direccion);

        const servicio = await servicioPara(reg.dominio || dominioDe(reg.direccion), reg);
        const oficina = await oficinaPara(reg.oficina, reg.paisOficina);
        let cuenta = reg.direccion ? cuentaPorCorreo.get(reg.direccion) : null;
        let persona = cuenta ? personaPorId.get(cuenta.persona_id) : personaPorNombre.get(normNombre(reg.nombre));
        const cambios = [];

        if (!persona) {
          orden++;
          persona = { id: null, nombre: reg.nombre, area: reg.area || '', equipo: reg.equipo || '', jerarquia: reg.jerarquia || 'Agente', nota: reg.nota || '', oficina_id: oficina?.id ?? null, piso: reg.piso || '' };
          if (aplicar) {
            persona = (await client.query(
              'INSERT INTO correo_personas (orden, nombre, area, equipo, jerarquia, nota, oficina_id, piso) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
              [orden, persona.nombre, persona.area, persona.equipo, persona.jerarquia, persona.nota, oficina?.id ?? null, reg.piso || ''])).rows[0];
            await registrar(client, req, { persona_id: persona.id, persona_nombre: persona.nombre, campo: 'importacion', nuevo: `Persona creada desde ${formato}` });
          }
          personaPorNombre.set(normNombre(reg.nombre), persona);
          resumen.personasNuevas.push(reg.nombre);
        } else {
          for (const campo of ['area', 'equipo', 'jerarquia', 'nota', 'piso']) {
            if (reg[campo] && reg[campo] !== persona[campo]) {
              cambios.push({ campo, ant: persona[campo], nuevo: reg[campo] });
              if (aplicar && persona.id) {
                await client.query(`UPDATE correo_personas SET ${campo} = $1, updated_at = NOW() WHERE id = $2`, [reg[campo], persona.id]);
                await registrar(client, req, { persona_id: persona.id, persona_nombre: persona.nombre, campo, ant: persona[campo], nuevo: reg[campo] });
              }
              persona[campo] = reg[campo];
            }
          }
          if (oficina && String(oficina.id ?? `nueva:${oficina.nombre}`) !== String(persona.oficina_id ?? '')) {
            cambios.push({ campo: 'oficina_id', ant: await etiqueta(client, 'oficina_id', persona.oficina_id), nuevo: oficina.nombre });
            if (aplicar && persona.id) {
              await client.query('UPDATE correo_personas SET oficina_id = $1, updated_at = NOW() WHERE id = $2', [oficina.id, persona.id]);
              await registrar(client, req, { persona_id: persona.id, persona_nombre: persona.nombre, campo: 'oficina_id',
                ant: await etiqueta(client, 'oficina_id', persona.oficina_id), nuevo: oficina.nombre });
            }
            persona.oficina_id = oficina.id;
          }
        }

        if (reg.direccion) {
          const deseado = { servicio_id: servicio?.id ?? null, estado: reg.estado || '', rol_servicio: reg.rol_servicio || '', ultimo_acceso: reg.ultimo_acceso || '' };
          if (!cuenta) {
            if (aplicar && persona.id) {
              cuenta = (await client.query(
                `INSERT INTO correo_cuentas (persona_id, servicio_id, direccion, estado, rol_servicio, ultimo_acceso) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
                [persona.id, deseado.servicio_id, reg.direccion || null, deseado.estado || 'Pendiente', deseado.rol_servicio, deseado.ultimo_acceso])).rows[0];
              await registrar(client, req, { persona_id: persona.id, cuenta_id: cuenta.id, persona_nombre: persona.nombre, campo: 'importacion', nuevo: `Correo ${reg.direccion || '(sin dirección)'} desde ${formato}` });
            }
            if (reg.direccion) cuentaPorCorreo.set(reg.direccion, cuenta || { persona_id: persona.id });
            resumen.correosNuevos.push(`${reg.direccion || '(sin dirección)'} → ${persona.nombre}`);
          } else {
            const protegido = reg.estadoSugerido && ['Suspendido', 'Dado de baja'].includes(cuenta.estado);
            const etiquetas = { servicio_id: servicio?.dominio };
            for (const campo of ['servicio_id', 'estado', 'rol_servicio', 'ultimo_acceso']) {
              const nuevo = deseado[campo];
              if (nuevo == null || nuevo === '' || String(nuevo) === String(cuenta[campo] ?? '')) continue;
              if (campo === 'estado' && protegido) continue;
              if (campo === 'servicio_id' && !aplicar && nuevo === null) continue;
              cambios.push({ campo, ant: campo.endsWith('_id') ? await etiqueta(client, campo, cuenta[campo]) : cuenta[campo], nuevo: etiquetas[campo] ?? nuevo });
              if (aplicar) {
                await client.query(`UPDATE correo_cuentas SET ${campo} = $1, updated_at = NOW() WHERE id = $2`, [nuevo, cuenta.id]);
                if (!['rol_servicio', 'ultimo_acceso'].includes(campo)) {
                  await registrar(client, req, { persona_id: cuenta.persona_id, cuenta_id: cuenta.id, persona_nombre: persona.nombre, campo,
                    ant: await etiqueta(client, campo, cuenta[campo]), nuevo: await etiqueta(client, campo, nuevo) });
                }
              }
            }
          }
        }
        // Contraseña: se guarda cifrada igual que en PUT /cuentas/:id/clave.
        // Vacía = no se toca la actual. El historial nunca guarda la clave.
        if (reg.clave && reg.direccion) {
          if (aplicar && cuenta?.id) {
            await client.query('UPDATE correo_cuentas SET clave_cifrada = $1, clave_actualizada = NOW() WHERE id = $2', [cifrar(reg.clave), cuenta.id]);
            await registrar(client, req, { persona_id: cuenta.persona_id, cuenta_id: cuenta.id, persona_nombre: persona.nombre, campo: 'clave', nuevo: 'Contraseña cargada desde Excel' });
          }
          resumen.clavesNuevas.push(reg.direccion);
        }
        const padrePiso = edificioOficina.get(oficina?.id ?? persona.oficina_id) ?? '';
        aRevisar.push({ campo: 'area', tipo: 'area', valor: reg.area, fila },
                      { campo: 'equipo', tipo: 'mesa', valor: reg.equipo, fila },
                      { campo: 'piso', tipo: 'piso', valor: reg.piso, padre: padrePiso, fila });
        if (cambios.length) resumen.actualizados.push({ nombre: persona.nombre, correo: reg.direccion, cambios });
        else if (persona.id && cuenta?.id && !reg.clave) resumen.sinCambios++;
      }

      resumen.fueraDeCatalogo = await catalogos.desconocidos(client, aRevisar);
      if (aplicar) await client.query('COMMIT'); else await client.query('ROLLBACK');
      res.json({ ...resumen, aplicado: !!aplicar });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err.status) return res.status(err.status).json({ error: err.msg });
      if (err.code === '23505') return res.status(400).json({ error: 'El archivo trae un correo que ya está asignado a otra persona' });
      error500(res, err);
    } finally { client.release(); }
  });

  return r;
};
// Para la carga de agentes desde Excel (importarAgentes.js): mismo cifrado
// de claves de correo y mismo lector de CSV.
module.exports.cifrar = cifrar;
module.exports.descifrar = descifrar;
module.exports.parseCsv = parseCsv;
