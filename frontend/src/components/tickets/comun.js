// Estados, prioridades y tiempos de la cola de tickets (ver tickets.js)
export const ESTADOS = {
  esperando_correo: { label: 'Esperando correo', tono: 'neutro' },
  abierto:   { label: 'Abierto',   tono: 'info' },
  en_curso:  { label: 'En curso',  tono: 'ambar' },
  esperando: { label: 'Esperando', tono: 'neutro' },
  resuelto:  { label: 'Resuelto',  tono: 'ok' },
};
export const ORDEN_ESTADOS = ['esperando_correo', 'abierto', 'en_curso', 'esperando', 'resuelto'];

export const PRIORIDADES = {
  urgente: { label: 'Urgente', tono: 'rojo' },
  alta:    { label: 'Alta',    tono: 'ambar' },
  media:   { label: 'Media',   tono: 'info' },
  baja:    { label: 'Baja',    tono: 'neutro' },
};
export const ORDEN_PRIORIDADES = ['urgente', 'alta', 'media', 'baja'];

// Más de esto esperando se considera "hace mucho"
export const ESPERA_LARGA_MS = 3 * 864e5;

export const abierto = (t) => t.estado !== 'resuelto';

// "15 min", "3 h", "2 d"
export function duracion(ms) {
  const min = Math.max(0, Math.round(ms / 6e4));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

// Tiempo transcurrido de un ticket: abierto hasta ahora, o lo que tardó
export function transcurrido(t, ahora) {
  const fin = t.cerrado_en ? new Date(t.cerrado_en) : ahora;
  return duracion(fin - new Date(t.created_at));
}

export function fmtFechaHora(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const tituloTicket = (t) => t.tipo_nombre || t.descripcion || `Ticket #${t.id}`;
export const equipoTicket = (t) => t.equipo_activo || t.equipo_serie || (t.equipo_id ? `Equipo ${t.equipo_id}` : null);
export const agenteTicket = (t) => (t.persona_id ? `${t.persona_codigo || ''} ${t.persona_nombre || ''}`.trim() : null);

// Abiertos primero (por prioridad y antigüedad), luego resueltos recientes
export function ordenarTickets(lista) {
  return [...lista].sort((a, b) =>
    (a.estado === 'resuelto') - (b.estado === 'resuelto')
    || (a.estado === 'resuelto'
      ? new Date(b.cerrado_en || b.created_at) - new Date(a.cerrado_en || a.created_at)
      : ORDEN_PRIORIDADES.indexOf(a.prioridad) - ORDEN_PRIORIDADES.indexOf(b.prioridad) || new Date(a.created_at) - new Date(b.created_at)));
}

export const errorDe = (e, txt) => e?.response?.data?.error || txt;

// SLA de un ticket de alta o baja ya cerrado: minutos desde que se pudo
// atender (activado_en) hasta que se cerró. 60 min, como el seguimiento del servidor.
const SLA_MIN = 60;
export function slaDe(t) {
  if (t.estado !== 'resuelto' || !t.cerrado_en || !['credenciales', 'revocacion'].includes(t.categoria)) return null;
  const min = Math.round((new Date(t.cerrado_en) - new Date(t.activado_en || t.created_at)) / 60000);
  return { min, ok: min <= SLA_MIN };
}

// Contraseñas de los perfiles en sistemas (CRM, CROCO, VOISO)
export const AVISO_CLAVE = 'La contraseña se guarda cifrada; solo se ve con «Ver» y queda registrado quién la vio.';
// Lo que se manda al servidor: los valores de un perfil sin espacios a los lados
export const limpiarPerfil = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' ? x.trim() : x]));

// Accesorios que un ticket resuelto marca en el equipo (equipo_actualizado:
// lista de columnas; los viejos mandaban una sola)
export const ACCESORIOS = { cargador: 'Cargador', mouse: 'Mouse', audifonos: 'Audífonos', monitor: 'Monitor', estuche: 'Estuche', adaptador_tplink: 'Adaptador TP-Link' };
export function textoAccesorios(lista) {
  const n = [].concat(lista || []).map(a => ACCESORIOS[a] || a);
  if (!n.length) return '';
  return n.length === 1 ? `${n[0]} quedó marcado` : `${n.slice(0, -1).join(', ')} y ${n[n.length - 1]} quedaron marcados`;
}
