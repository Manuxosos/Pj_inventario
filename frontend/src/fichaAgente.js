// Utilidades compartidas de la ficha del agente
export const ESTADO_CLASE = {
  candidato: 'fa-est-candidato', tomado: 'fa-est-tomado', activo: 'fa-est-activo', no_tomado: 'fa-est-no_tomado', baja: 'fa-est-baja',
};
export const nombreDe = (lista, id) => (lista || []).find(x => x.id === id)?.nombre || id || '';
export const fmtFecha = (d) => (d ? new Date(d).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const fmtFechaHora = (d) => (d ? new Date(d).toLocaleString('es', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
// Fecha local en formato de <input type="date">
export const aFechaInput = (d) => {
  if (!d) return '';
  const f = new Date(d);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
};
export const hoyInput = () => aFechaInput(new Date());
export const rutaFicha = (id) => `/agentes/${id}`;
export const errorDe = (e, txt = 'No se pudo guardar') => e?.response?.data?.error || txt;
