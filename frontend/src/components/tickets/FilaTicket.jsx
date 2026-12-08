// Fila de un ticket que lleva a su ficha (/tickets/:id)
import { KeyRound } from 'lucide-react';
import { FilaFicha, Indicador } from '../ui';
import { ESTADOS, PRIORIDADES, transcurrido, tituloTicket, equipoTicket, agenteTicket } from './comun';

export default function FilaTicket({ t, ahora, sinAgente, sinEstado }) {
  const est = ESTADOS[t.estado] || ESTADOS.abierto;
  const pri = PRIORIDADES[t.prioridad] || PRIORIDADES.media;
  const cerrado = t.estado === 'resuelto';
  const detalle = [
    sinAgente ? null : agenteTicket(t),
    equipoTicket(t),
    t.edificio_nombre,
    cerrado ? `Resuelto en ${transcurrido(t, ahora)}` : `Abierto hace ${transcurrido(t, ahora)}`,
  ].filter(Boolean).join(' · ');
  return (
    <FilaFicha to={`/tickets/${t.id}`} icono={`#${t.id}`} titulo={tituloTicket(t)} detalle={detalle}>
      {t.categoria === 'credenciales' && <Indicador tono={cerrado ? 'ok' : 'ambar'}><KeyRound size={12} /> Credenciales</Indicador>}
      {!cerrado && (t.prioridad === 'urgente' || t.prioridad === 'alta') && <Indicador tono={pri.tono}>{pri.label}</Indicador>}
      {!cerrado && <Indicador tono={t.asignado_id ? 'neutro' : 'rojo'}>{t.asignado_nombre || 'Sin asignar'}</Indicador>}
      {!sinEstado && <Indicador tono={est.tono}>{est.label}</Indicador>}
    </FilaFicha>
  );
}
