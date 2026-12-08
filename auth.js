const jwt     = require('jsonwebtoken');
const bcrypt  = require('bcryptjs');
const { pool } = require('./database');
require('dotenv').config();

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET no está definido en el .env. Define una clave larga y aleatoria antes de iniciar el servidor.');
}
const JWT_EXPIRES = '8h';
const JWT_ALGORITHM = 'HS256';

// Bloqueo por cuenta: complementa el rate limiting por IP, que no frena un
// ataque distribuido (muchas IPs) contra una sola cuenta.
const LOGIN_MAX_INTENTOS = 5;
const LOGIN_BLOQUEO_MIN = 15;

// Super admins: acceso total a Correos definido en el .env del servidor
// (CORREOS_SUPER_ADMINS=usuario1,usuario2), con rol admin. Queda como
// respaldo: equivale al permiso "Gerente de correos" que se marca en Usuarios.
function esSuperAdmin(usuario, rol) {
  if (rol !== 'admin' || !usuario) return false;
  const lista = (process.env.CORREOS_SUPER_ADMINS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return lista.includes(String(usuario).toLowerCase());
}

// ── Permisos de área ─────────────────────────────────────────────────────
// Se guardan por usuario en usuarios.permisos (TEXT[]) y los asigna un admin
// desde Usuarios. Cada área puede tener un permiso de gerente (dueño del área:
// solo él, o un super admin del .env, asigna los permisos de su área) y otros
// de gestión. Para sumar CRM o telefonía basta con agregar entradas acá.
const PERMISOS_AREA = [
  {
    id: 'gerente_correos', area: 'correos', areaNombre: 'Correos', nombre: 'Gerente de correos', gerente: true, roles: ['admin'],
    descripcion: 'Todo Correos en todos los edificios: dominios, cuentas admin de Zoho/Google, reglas, importar y borrar.',
  },
  {
    id: 'gestor_correos', area: 'correos', areaNombre: 'Correos', nombre: 'Gestor de correos', roles: ['admin', 'it'],
    descripcion: 'Personas, pedidos, claves, enlaces con inventario, reparto, historial y exportar de todos los edificios. Sin dominios, Zoho, reglas, importar ni borrar.',
  },
];
const permisoDef = (id) => PERMISOS_AREA.find(p => p.id === id);
// Solo los permisos conocidos y compatibles con el rol del usuario
const permisosVigentes = (u) => (Array.isArray(u?.permisos) ? u.permisos : [])
  .filter(id => permisoDef(id)?.roles.includes(u.rol));

// Nivel en Correos de un usuario leído de la BD: 'gerente' | 'gestor' | 'it'
// (IT con edificio fijo, limitado a su edificio) | null (sin acceso).
function nivelCorreos(u) {
  if (!u || u.activo === false) return null;
  const permisos = permisosVigentes(u);
  if (esSuperAdmin(u.usuario, u.rol) || permisos.includes('gerente_correos')) return 'gerente';
  if (permisos.includes('gestor_correos')) return 'gestor';
  if (u.rol === 'it' && u.edificio_id != null) return 'it';
  // Observador: mira Correos sin cambiar nada (su edificio, o todos si es global)
  if (u.rol === 'observador') return 'observador';
  return null;
}
// El servidor no confía en el token para esto: lee el usuario en cada petición.
async function usuarioActual(id) {
  if (id == null) return null;
  const { rows: [u] } = await pool.query(
    'SELECT id, usuario, nombre, rol, activo, edificio_id, permisos FROM usuarios WHERE id = $1', [id]);
  return u || null;
}
async function nivelCorreosDe(reqUser) {
  return nivelCorreos(await usuarioActual(reqUser?.id));
}

async function login(usuario, password) {
  const { rows } = await pool.query(
    'SELECT * FROM usuarios WHERE usuario = $1 AND activo = true',
    [usuario]
  );
  const user = rows[0];
  if (!user) return null;

  if (user.bloqueado_hasta && new Date(user.bloqueado_hasta) > new Date()) {
    const err = new Error('Cuenta bloqueada temporalmente por demasiados intentos fallidos. Prueba de nuevo más tarde.');
    err.bloqueado = true;
    throw err;
  }

  if (!bcrypt.compareSync(password, user.password_hash)) {
    const intentos = user.intentos_fallidos + 1;
    if (intentos >= LOGIN_MAX_INTENTOS) {
      await pool.query(
        `UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NOW() + make_interval(mins => $2) WHERE id = $1`,
        [user.id, LOGIN_BLOQUEO_MIN]
      );
    } else {
      await pool.query('UPDATE usuarios SET intentos_fallidos = $2 WHERE id = $1', [user.id, intentos]);
    }
    return null;
  }

  if (user.intentos_fallidos > 0 || user.bloqueado_hasta) {
    await pool.query('UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = $1', [user.id]);
  }

  return jwt.sign(
    // permisos, correos, super_admin y puede_wipe solo sirven para mostrar u
    // ocultar menús; el servidor los vuelve a leer de la BD en cada petición.
    { id: user.id, usuario: user.usuario, rol: user.rol, nombre: user.nombre, edificio_id: user.edificio_id,
      permisos: permisosVigentes(user), correos: nivelCorreos(user), super_admin: nivelCorreos(user) === 'gerente',
      puede_wipe: user.puede_wipe },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES, algorithm: JWT_ALGORITHM }
  );
}

function verificarToken(req, res, next) {
  const auth  = req.headers['authorization'];
  const token = auth && auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'No autorizado' });
  try {
    req.user = jwt.verify(token, JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
    next();
  } catch {
    res.status(401).json({ error: 'Sesión expirada' });
  }
}

module.exports = { login, verificarToken, esSuperAdmin, PERMISOS_AREA, permisoDef, permisosVigentes, nivelCorreos, usuarioActual, nivelCorreosDe };
