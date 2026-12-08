// Fila de un ticket que lleva a su ficha (/tickets/:id)
import { KeyRound, UserMinus } from 'lucide-react';
import { FilaFicha, Indicador } from '../ui';
import { ESTADOS, PRIORIDADES, transcurrido, tituloTicket, equipoTicket, agenteTicket, slaDe } from './comun';

export default function FilaTicket({ t, ahora, sinAgente, sinEstado }) {
  const sla = slaDe(t);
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
      {/* ALTA / BAJA: el encargado de credenciales distingue de un vistazo qué dar y qué quitar */}
      {t.categoria === 'credenciales' && <Indicador tono={cerrado ? 'ok' : t.estado === 'esperando_correo' ? 'neutro' : 'ambar'}><KeyRound size={12} /> ALTA</Indicador>}
      {t.categoria === 'revocacion' && <Indicador tono={cerrado ? 'ok' : 'rojo'}><UserMinus size={12} /> BAJA</Indicador>}
      {!cerrado && (t.prioridad === 'urgente' || t.prioridad === 'alta') && <Indicador tono={pri.tono}>{pri.label}</Indicador>}
      {!cerrado && <Indicador tono={t.asignado_id ? 'neutro' : 'rojo'}>{t.asignado_nombre || 'Sin asignar'}</Indicador>}
      {sla && <Indicador tono={sla.ok ? 'ok' : 'rojo'}>{sla.ok ? 'SLA OK' : 'SLA excedido'} · {sla.min} min</Indicador>}
      {!sinEstado && <Indicador tono={est.tono}>{est.label}</Indicador>}
    </FilaFicha>
  );
}
