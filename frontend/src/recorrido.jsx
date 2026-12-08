// Rutas y migas del recorrido Edificio › Piso › Mesa › Agente
import { Building2 } from 'lucide-react';

const enc = encodeURIComponent;
export const rutaEdificio = (id) => `/edificios/${id}`;
export const rutaPiso = (id, piso) => `/edificios/${id}/pisos/${enc(piso)}`;
export const rutaMesa = (id, piso, mesa) => `/edificios/${id}/pisos/${enc(piso)}/mesas/${enc(mesa)}`;
export const rutaAgente = (id) => `/agentes/${id}`;
export const rutaEquipo = (id) => `/equipos/${id}`;

// Migas desde una ubicación { edificio_id, edificio, piso, mesa }
export function migasDe(u, ...resto) {
  const l = [{ label: 'Edificios', to: '/edificios', icono: <Building2 size={13} /> }];
  if (u?.edificio_id) {
    l.push({ label: u.edificio, to: rutaEdificio(u.edificio_id) });
    if (u.piso) l.push({ label: u.piso, to: rutaPiso(u.edificio_id, u.piso) });
    if (u.piso && u.mesa) l.push({ label: u.mesa, to: rutaMesa(u.edificio_id, u.piso, u.mesa) });
  } else if (u) {
    l.push({ label: 'Sin edificio' });
  }
  return [...l, ...resto];
}
