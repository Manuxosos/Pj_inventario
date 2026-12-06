// Catálogos de opciones: caché compartida en el navegador + hooks.
// Se piden una sola vez (GET /api/catalogos) y todos los formularios leen de
// la misma copia; al agregar o cambiar un valor se invalida y se recarga.
import { useEffect, useMemo, useState } from 'react';
import { getCatalogos, getEdificioActivo } from './api';

let cache = null;
let promesa = null;
const oyentes = new Set();

function cargar(forzar = false) {
  if (!forzar && cache) return Promise.resolve(cache);
  if (!forzar && promesa) return promesa;
  promesa = getCatalogos()
    .then(d => { cache = d; oyentes.forEach(fn => fn(d)); return d; })
    .catch(err => { promesa = null; throw err; });
  return promesa;
}

// Recarga la caché (después de crear, renombrar o desactivar un valor)
export function recargarCatalogos() { return cargar(true); }

export function useCatalogos() {
  const [datos, setDatos] = useState(cache);
  useEffect(() => {
    oyentes.add(setDatos);
    if (!cache) cargar().catch(() => {});
    return () => { oyentes.delete(setDatos); };
  }, []);
  return datos;
}

// Valores activos de un tipo (y de un padre, si el tipo depende de otro:
// piso → id del edificio, modelo de accesorio → categoría), en su orden.
export function useCatalogo(tipo, padre) {
  const datos = useCatalogos();
  return useMemo(() => (datos?.valores?.[tipo] || [])
    .filter(v => v.activo && (padre == null || v.padre === String(padre)))
    .map(v => v.valor), [datos, tipo, padre]);
}

// Misma clave de comparación que el servidor (sin mayúsculas ni espacios de más)
export const claveCatalogo = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

// Rol y edificio del usuario (del JWT; el servidor los vuelve a comprobar)
export function usuarioActual() {
  try { return JSON.parse(atob(localStorage.getItem('token').split('.')[1])) || {}; } catch { return {}; }
}

// Edificio al que pertenece lo que se está cargando: el del registro, el
// elegido en el selector (admin) o el fijo del usuario (IT)
export function edificioEnFoco(delRegistro) {
  return delRegistro ?? getEdificioActivo() ?? usuarioActual().edificio_id ?? null;
}
