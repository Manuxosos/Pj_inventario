// Datos compartidos del inventario por ciclo de vida (ver docs/DISENO_UX.md §3 y §5)
import { Laptop, Monitor, Server, Tablet, Cpu } from 'lucide-react';

// Mismo catálogo que activos.js en el servidor
export const TIPOS_EQUIPO = { LAP: 'Laptop', PC: 'PC de escritorio', AIO: 'Todo en uno', MIN: 'Mini PC', SRV: 'Servidor', TAB: 'Tablet', OTR: 'Otro' };

// Ícono (componente de lucide) por tipo de dispositivo
const ICONO_TIPO = { LAP: Laptop, PC: Monitor, AIO: Monitor, MIN: Cpu, SRV: Server, TAB: Tablet };
export const iconoTipo = (tipo) => ICONO_TIPO[tipo] || Laptop;

// Selección, no escritura: los motivos salen de estas listas (la nota es libre)
export const MOTIVOS_REPARACION = ['No enciende', 'Pantalla dañada', 'Teclado o touchpad', 'Batería o carga', 'Lento o falla de software', 'Golpe o líquido', 'Red o wifi', 'Otro'];
export const MOTIVOS_DEVOLUCION = ['Cambio de equipo', 'Baja del agente', 'Falla', 'Cambio de puesto', 'Otro'];
export const MOTIVOS_BAJA = ['Dañado sin reparación', 'Robo o pérdida', 'Obsoleto', 'Otro'];

export const CATEGORIA_ACCESORIO = { audifonos: 'Audífonos', monitores: 'Monitor', celulares: 'Celular' };

// Etapas del ciclo de vida, en orden
export const CICLO = [
  { key: 'bodega', label: 'Bodega' },
  { key: 'asignado', label: 'Asignado' },
  { key: 'reparacion', label: 'Reparación' },
  { key: 'baja', label: 'Baja' },
];

// Etapa de un equipo activo de la lista
export function cicloDe(eq) {
  if (eq.ciclo) return eq.ciclo;
  if (eq.estado === 'En revisión') return 'reparacion';
  if (eq.persona_id || eq.estado === 'En uso') return 'asignado';
  return 'bodega';
}

export const tieneResponsable = (eq) => !!(eq.persona_id || String(eq.responsable || '').trim());

export const tituloEquipo = (eq) => eq.marca_modelo || TIPOS_EQUIPO[eq.tipo] || 'Equipo';

export const textoDias = (n) => (n == null ? '' : n === 0 ? 'hoy' : n === 1 ? 'hace 1 día' : `hace ${n} días`);

export const fmtFechaHora = (iso) => new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtFecha = (iso) => new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });

// Tono por días en reparación: una semana es lo normal, dos ya es tarde
export const tonoDias = (n) => (n >= 14 ? 'rojo' : n >= 7 ? 'ambar' : 'neutro');

// Fecha local de hoy (YYYY-MM-DD)
export function hoyLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Mensaje de error de una llamada a la API
export const errorDe = (e, porDefecto = 'No se pudo guardar') => e?.response?.data?.error || porDefecto;
