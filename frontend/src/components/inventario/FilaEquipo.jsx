// Fila de un equipo que lleva a su ficha (/equipos/:id)
import { createElement } from 'react';
import { FilaFicha, Indicador } from '../ui';
import { rutaEquipo } from '../../recorrido';
import { iconoTipo, cicloDe, tituloEquipo, textoDias, tonoDias, tieneResponsable } from './equipo';

export function IconoEquipo({ tipo, size = 16 }) {
  const props = { size };
  return createElement(iconoTipo(tipo), props);
}

// mostrar: qué contar en el detalle → 'agente' (quién lo tiene), 'ubicacion' (piso) o ambos
export default function FilaEquipo({ eq, mostrarAgente = true, mostrarUbicacion = true, children }) {
  const ciclo = cicloDe(eq);
  const agente = eq.agente || (String(eq.responsable || '').trim() ? `${eq.responsable.trim()} (sin ficha)` : null);
  const detalle = [
    eq.numero_serie ? `S/N ${eq.numero_serie}` : null,
    mostrarAgente && agente ? agente : null,
    mostrarUbicacion ? [eq.edificio, eq.piso].filter(Boolean).join(' › ') : null,
  ].filter(Boolean).join(' · ');
  return (
    <FilaFicha to={rutaEquipo(eq.id)} icono={<IconoEquipo tipo={eq.tipo} />} titulo={tituloEquipo(eq)} codigo={eq.id_activo || 'Sin ID'} detalle={detalle}>
      {children}
      {ciclo === 'reparacion' && <Indicador tono={tonoDias(eq.dias_estado) === 'neutro' ? 'ambar' : tonoDias(eq.dias_estado)}>En reparación {textoDias(eq.dias_estado)}</Indicador>}
      {ciclo === 'bodega' && <Indicador tono="ok">Disponible</Indicador>}
      {ciclo === 'asignado' && !eq.persona_id && <Indicador tono="ambar" title="El agente no tiene ficha en el registro">{tieneResponsable(eq) ? 'Agente sin ficha' : 'En uso sin agente'}</Indicador>}
      {ciclo === 'asignado' && eq.agente_estado === 'baja' && <Indicador tono="rojo">Agente de baja</Indicador>}
    </FilaFicha>
  );
}
