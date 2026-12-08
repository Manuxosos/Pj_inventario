// Tickets de un agente o de un equipo, para su ficha (docs/DISENO_UX.md §3):
// abiertos primero, cada uno lleva a /tickets/:id, y se registra o se abre
// uno nuevo ya enlazado.
import { useState, useEffect } from 'react';
import { Ticket, ClipboardCheck, PlusCircle } from 'lucide-react';
import { getTicketsDe } from '../../api';
import { Seccion } from '../ui';
import FilaTicket from './FilaTicket';
import FlujoTicket from './FlujoTicket';
import { abierto, ordenarTickets, errorDe } from './comun';
import './tickets.css';

const RESUELTOS_VISIBLES = 5;

export default function TicketsDe({ personaId, equipoId, onCambio, showToast }) {
  const clave = `${personaId ?? ''}|${equipoId ?? ''}`;
  const [carga, setCarga] = useState({ clave: null, datos: null, error: '' });
  const [recarga, setRecarga] = useState(0);
  const [flujo, setFlujo] = useState(null);
  const [verTodos, setVerTodos] = useState(false);

  useEffect(() => {
    if (personaId == null && equipoId == null) return undefined;
    let vivo = true;
    getTicketsDe({ personaId, equipoId })
      .then(d => vivo && setCarga({ clave, datos: d, error: '' }))
      .catch(e => vivo && setCarga({ clave, datos: null, error: errorDe(e, 'No se pudieron cargar los tickets') }));
    return () => { vivo = false; };
  }, [clave, personaId, equipoId, recarga]);

  const datos = carga.clave === clave ? carga.datos : null;
  const lista = datos ? ordenarTickets(datos.tickets) : [];
  const abiertos = lista.filter(abierto);
  const resueltos = lista.filter(t => !abierto(t));
  const ahora = datos ? new Date(datos.ahora) : null;
  const visibles = verTodos ? lista : [...abiertos, ...resueltos.slice(0, RESUELTOS_VISIBLES)];

  return (
    <Seccion id="tickets" icono={Ticket} titulo="Tickets" contador={datos ? (abiertos.length ? `${abiertos.length} abiertos` : lista.length) : null}
      acciones={datos?.puede_editar && (
        <>
          <button className="btn btn-ghost btn-sm" onClick={() => setFlujo('registro')}><ClipboardCheck size={14} /> Registrar lo que ya hice</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setFlujo('pedido')}><PlusCircle size={14} /> Abrir un pedido</button>
        </>
      )}>
      {carga.clave === clave && carga.error ? <p className="ct-vacio">{carga.error}</p>
        : !datos ? <div className="skeleton-bar" style={{ height: 40, borderRadius: 10 }} />
        : lista.length === 0 ? <p className="ct-vacio">Sin tickets.</p>
        : (
          <div className="ui-lista">
            {visibles.map(t => <FilaTicket key={t.id} t={t} ahora={ahora} sinAgente={personaId != null} />)}
            {!verTodos && resueltos.length > RESUELTOS_VISIBLES && (
              <button className="btn btn-ghost btn-sm" onClick={() => setVerTodos(true)}>Ver los {resueltos.length} resueltos</button>
            )}
          </div>
        )}
      {flujo && (
        <FlujoTicket modo={flujo} personaId={personaId} equipoId={equipoId} showToast={showToast} onCerrar={() => setFlujo(null)}
          onHecho={() => { setFlujo(null); setRecarga(n => n + 1); onCambio?.(); }} />
      )}
    </Seccion>
  );
}
