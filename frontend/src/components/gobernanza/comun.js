// Piezas compartidas por las pantallas de Gobernanza y Sistema (ver
// docs/DISENO_UX.md §7 y §8): rutas, estados con su tono del kit común y
// utilidades de fecha. Los textos son los mismos que usan SGSI y Seguridad.
import { useSearchParams } from 'react-router-dom';
import { Landmark, Workflow, ListChecks } from 'lucide-react';

export const RUTAS_GOB = {
  inicio: '/gobernanza',
  organizacion: '/gobernanza/organizacion',
  politicas: '/gobernanza/politicas',
  procesos: '/gobernanza/procesos',
  riesgos: '/gobernanza/riesgos',
  plan: '/gobernanza/plan',
  accesos: '/usuarios',
  gastos: '/gastos',
};

export const RUTAS_SIS = {
  inicio: '/sistema',
  integraciones: '/integraciones',
  catalogos: '/catalogos',
  estandarizacion: '/sistema/estandarizacion',
  registro: '/sistema/registro',
};

export const TIPOS_DOC = {
  politica: { label: 'Política', Icono: Landmark },
  proceso: { label: 'Proceso', Icono: Workflow },
  procedimiento: { label: 'Procedimiento', Icono: ListChecks },
};
// Dónde se abre cada documento: las políticas en Políticas, el resto en Procesos
export const rutaDoc = (d) => `${d.tipo === 'politica' ? RUTAS_GOB.politicas : RUTAS_GOB.procesos}?doc=${d.id}`;
// El servidor pide el documento completo al guardar: mismo documento, otro estado
export const conEstado = (doc, estado) => ({
  tipo: doc.tipo, titulo: doc.titulo, codigo: doc.codigo, estado, version: doc.version, objetivo: doc.objetivo,
  responsable_rol_id: doc.responsable_rol_id, padre_id: doc.padre_id, contenido: doc.contenido,
});

// Estado de aprobación de un documento (política, proceso, procedimiento)
export const ESTADOS_DOC = {
  borrador: { label: 'Borrador', tono: 'neutro' },
  revision: { label: 'En revisión', tono: 'ambar' },
  aprobado: { label: 'Aprobado', tono: 'ok' },
};

export const SENSIBILIDAD = {
  critica: { label: 'Crítica', tono: 'rojo' },
  alta: { label: 'Alta', tono: 'ambar' },
  media: { label: 'Media', tono: 'info' },
  baja: { label: 'Baja', tono: 'ok' },
  '': { label: 'Sin definir', tono: 'neutro' },
};

export const NIVEL_RIESGO = {
  alto: { label: 'Alto', tono: 'rojo' },
  medio: { label: 'Medio', tono: 'ambar' },
  bajo: { label: 'Bajo', tono: 'ok' },
};

export const FASES = {
  ahora: 'Ahora',
  '30_60': '30–60 días',
  '60_90': '60–90 días',
};

// Datos que hacen "completo" a un rol (los mismos que mide SGSI)
const CAMPOS_ROL = ['mision', 'funciones', 'informacion', 'accesos', 'sensibilidad'];
export const TOTAL_CAMPOS_ROL = CAMPOS_ROL.length + 1;
export const completitudRol = (r) => CAMPOS_ROL.filter(k => String(r[k] || '').trim()).length + (r.reporta_a?.length ? 1 : 0);
export const listaComas = (txt) => String(txt || '').split(/\s*,\s*/).map(x => x.trim()).filter(Boolean);

export const iniciales = (txt) => String(txt || '?').split(/\s+/).filter(w => /^[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
export const errorDe = (e, porDefecto) => e?.response?.data?.error || porDefecto;

// Fechas: siempre 'AAAA-MM-DD' en hora local (sin corrimientos de zona)
export const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const sumarDias = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  const f = new Date(a, m - 1, d + n);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
};
export const diasHasta = (iso) => {
  if (!iso) return null;
  const [a, m, d] = iso.split('-').map(Number);
  const [ha, hm, hd] = hoyISO().split('-').map(Number);
  return Math.round((new Date(a, m - 1, d) - new Date(ha, hm - 1, hd)) / 86400000);
};
export const fmtFecha = (iso) => {
  if (!iso) return '—';
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(a, m - 1, d).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const fmtFechaHora = (ts) => (ts ? new Date(ts).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const haceCuanto = (ts) => {
  if (!ts) return 'nunca';
  const min = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} ${d === 1 ? 'día' : 'días'}`;
};

// Filtros de la pantalla guardados en la URL (?clave=valor), para que todo
// número de una portada pueda llevar a la lista ya filtrada.
// const [f, poner] = useFiltros(); f.estado; poner({ estado: 'revision', doc: null })
export function useFiltros() {
  const [params, setParams] = useSearchParams();
  const f = Object.fromEntries(params.entries());
  const poner = (cambios) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(cambios)) {
      if (v == null || v === '') p.delete(k); else p.set(k, String(v));
    }
    setParams(p, { replace: true });
  };
  return [f, poner];
}
