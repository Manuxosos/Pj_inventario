// Tickets = cola de trabajo (docs/DISENO_UX.md §6). Grupos por estado
// (Abierto → En curso → Esperando → Resuelto), "qué falta aquí" primero
// (sin asignar, urgentes, esperando hace mucho) y tarjetas que filtran.
// Cada ticket abre su ficha (/tickets/:id).
import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Ticket, PlusCircle, ClipboardCheck, Search, CircleDot, Hourglass, PauseCircle, CheckCircle2, UserCheck, X, MailQuestion } from 'lucide-react';
import { getColaTickets, getOpcionesTicket } from '../../api';
import { Migas, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, Pagina } from '../ui';
import { slug } from '../procedimiento';
import FilaTicket from './FilaTicket';
import FlujoTicket from './FlujoTicket';
import { ESTADOS, ORDEN_ESTADOS, PRIORIDADES, ORDEN_PRIORIDADES, ESPERA_LARGA_MS, abierto, tituloTicket, equipoTicket, agenteTicket, errorDe } from './comun';
import './tickets.css';

const ICONO_ESTADO = { esperando_correo: MailQuestion, abierto: CircleDot, en_curso: Hourglass, esperando: PauseCircle, resuelto: CheckCircle2 };
const RESUELTOS_VISIBLES = 15;

// Filtros rápidos (pendientes y tarjetas): cada uno es un predicado
const FILTROS = {
  bajas: { titulo: 'Bajas: revocar accesos', f: (t) => abierto(t) && t.categoria === 'revocacion' },
  credenciales: { titulo: 'Credenciales por cargar', f: (t) => abierto(t) && t.categoria === 'credenciales' && t.estado !== 'esperando_correo' },
  sin_correo: { titulo: 'Esperan su correo', f: (t) => t.estado === 'esperando_correo' },
  sin_asignar: { titulo: 'Sin asignar', f: (t) => abierto(t) && t.estado !== 'esperando_correo' && !t.asignado_id },
  urgentes: { titulo: 'Urgentes', f: (t) => abierto(t) && t.estado !== 'esperando_correo' && t.prioridad === 'urgente' },
  esperando_largo: { titulo: 'Esperando hace más de 3 días', f: (t, ahora) => t.estado === 'esperando' && ahora - new Date(t.estado_desde || t.created_at) > ESPERA_LARGA_MS },
};

export default function ColaTickets({ rol, miId, refresh, showToast }) {
  const toast = showToast || (() => {});
  const location = useLocation();
  const navigate = useNavigate();
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [it, setIt] = useState([]);
  const [recarga, setRecarga] = useState(0);
  const [rapido, setRapido] = useState(null); // clave de FILTROS
  const [estadoSel, setEstadoSel] = useState(null);
  const [mios, setMios] = useState(false);
  const [prioridad, setPrioridad] = useState('');
  const [asignado, setAsignado] = useState('');
  const [q, setQ] = useState('');
  const [verResueltos, setVerResueltos] = useState(false);
  const [flujo, setFlujo] = useState(() => location.state?.nuevo || null); // 'registro' | 'pedido'

  const puedeEditar = rol === 'admin' || rol === 'it';
  const ticketPedido = location.state?.ticket;

  // Si llega un ticket por estado de navegación, se abre su ficha
  useEffect(() => {
    if (ticketPedido != null) navigate(`/tickets/${ticketPedido}`, { replace: true });
  }, [ticketPedido, navigate]);

  useEffect(() => {
    let vivo = true;
    getColaTickets()
      .then(d => vivo && (setDatos(d), setError('')))
      .catch(e => vivo && setError(errorDe(e, 'No se pudieron cargar los tickets')));
    return () => { vivo = false; };
  }, [refresh, recarga]);
  useEffect(() => {
    getOpcionesTicket().then(o => setIt(rol === 'credenciales' ? (o.encargados_credenciales || []) : o.it)).catch(() => {});
  }, [rol]);

  const cabecera = (
    <>
      <Migas items={[{ label: 'Tickets', icono: <Ticket size={13} /> }]} />
      <CabeceraFicha icono={Ticket} titulo="Tickets" subtitulo={rol === 'credenciales'
        ? 'ALTA: agentes nuevos que esperan sus usuarios de CRM, CROCO y Voiso. BAJA: accesos que hay que revocar ya. Cada ticket se cierra solo al terminar.'
        : 'Cola de trabajo: lo pedido, quién lo atiende y cuánto lleva. Cada ticket es de un agente o de un equipo.'}
        acciones={puedeEditar && (
          <>
            <button className="btn btn-secondary btn-sm" onClick={() => setFlujo('registro')}><ClipboardCheck size={14} /> Registrar lo que ya hice</button>
            <button className="btn btn-primary btn-sm" onClick={() => setFlujo('pedido')}><PlusCircle size={14} /> Abrir un pedido</button>
          </>
        )} />
    </>
  );
  const modal = flujo && (
    <FlujoTicket modo={flujo} showToast={toast} onCerrar={() => setFlujo(null)}
      onHecho={(t) => { setFlujo(null); setRecarga(n => n + 1); if (flujo === 'pedido') navigate(`/tickets/${t.id}`); }} />
  );

  if (error) return <Pagina>{cabecera}<div className="table-empty card"><p>{error}</p></div>{modal}</Pagina>;
  if (!datos) return <Pagina>{cabecera}<div className="skeleton-bar" style={{ height: 140, borderRadius: 14 }} />{modal}</Pagina>;

  const ahora = new Date(datos.ahora);
  const todos = datos.tickets;
  const abiertos = todos.filter(abierto);
  const cuenta = (k) => todos.filter(t => t.estado === k).length;
  const misAbiertos = abiertos.filter(t => t.asignado_id === miId).length;

  const pendientes = [
    ['bajas', 'rojo', (n) => `${n} ${n === 1 ? 'baja' : 'bajas'}: revocar CRM, CROCO y Voiso ya`, 'Ver'],
    ['credenciales', 'ambar', (n) => `${n} ${n === 1 ? 'agente nuevo espera' : 'agentes nuevos esperan'} sus credenciales`, 'Ver'],
    ['sin_correo', 'ambar', (n) => `${n} ${n === 1 ? 'agente espera' : 'agentes esperan'} su correo para pedir credenciales`, 'Ver'],
    ['sin_asignar', 'rojo', (n) => `${n} ${n === 1 ? 'ticket sin asignar' : 'tickets sin asignar'}`, 'Tomar'],
    ['urgentes', 'rojo', (n) => `${n} ${n === 1 ? 'urgente' : 'urgentes'} sin resolver`, 'Ver'],
    ['esperando_largo', 'ambar', (n) => `${n} esperando hace más de 3 días`, 'Revisar'],
  ].map(([key, tono, titulo, accion]) => {
    const n = todos.filter(t => FILTROS[key].f(t, ahora)).length;
    return n ? { key, tono, titulo: titulo(n), accion } : null;
  }).filter(Boolean);

  const alternar = (setter, actual, valor) => setter(actual === valor ? null : valor);
  const tarjetas = [
    ...ORDEN_ESTADOS.filter(k => k !== 'esperando_correo' || cuenta(k)).map(k => ({
      key: k, icono: ICONO_ESTADO[k], etiqueta: k === 'resuelto' ? 'Resueltos (14 días)' : ESTADOS[k].label, valor: cuenta(k),
      tono: k === 'resuelto' ? 'ok' : cuenta(k) ? ESTADOS[k].tono : 'neutro',
      onClick: () => { alternar(setEstadoSel, estadoSel, k); if (k === 'resuelto') setVerResueltos(true); },
    })),
    { key: 'mios', icono: UserCheck, etiqueta: 'Mis tickets abiertos', valor: misAbiertos, tono: misAbiertos ? 'info' : 'neutro', onClick: () => setMios(!mios) },
  ];

  const s = slug(q.trim());
  const visibles = todos.filter(t =>
    (!rapido || FILTROS[rapido].f(t, ahora))
    && (!mios || t.asignado_id === miId)
    && (!prioridad || t.prioridad === prioridad)
    && (!asignado || (asignado === 'ninguno' ? !t.asignado_id : String(t.asignado_id) === asignado))
    && (!s || slug(`#${t.id} ${tituloTicket(t)} ${agenteTicket(t) || ''} ${equipoTicket(t) || ''} ${t.nota || ''} ${t.asignado_nombre || ''}`).includes(s)));
  const hayFiltro = rapido || estadoSel || mios || prioridad || asignado || s;
  const limpiar = () => { setRapido(null); setEstadoSel(null); setMios(false); setPrioridad(''); setAsignado(''); setQ(''); };

  return (
    <Pagina>
      {cabecera}
      <Seccion titulo="Qué falta aquí">
        <ListaPendientes items={pendientes} activo={rapido} vacio="Nada urgente ni sin asignar en la cola."
          onElegir={(p) => alternar(setRapido, rapido, p.key)} />
      </Seccion>
      <TarjetasResumen items={tarjetas} />

      <div className="ct-filtros">
        <label className="ct-buscar"><Search size={14} />
          <input className="form-input" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar #, agente, equipo, tipo…" />
        </label>
        <div className="ct-chips">
          <button type="button" className={mios ? 'activo' : ''} onClick={() => setMios(!mios)}><UserCheck size={13} /> Mis tickets</button>
        </div>
        <select className="form-input" value={prioridad} onChange={e => setPrioridad(e.target.value)} aria-label="Prioridad">
          <option value="">Cualquier prioridad</option>
          {ORDEN_PRIORIDADES.map(k => <option key={k} value={k}>{PRIORIDADES[k].label}</option>)}
        </select>
        <select className="form-input" value={asignado} onChange={e => setAsignado(e.target.value)} aria-label="Asignado">
          <option value="">{rol === 'credenciales' ? 'Cualquiera' : 'Cualquier IT'}</option>
          <option value="ninguno">Sin asignar</option>
          {it.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
        </select>
        {hayFiltro && <button className="btn btn-ghost btn-sm" onClick={limpiar}><X size={13} /> Quitar filtros</button>}
      </div>

      {ORDEN_ESTADOS.filter(k => !estadoSel || estadoSel === k).map(k => {
        const lista = visibles.filter(t => t.estado === k);
        if ((k === 'resuelto' || k === 'esperando_correo') && !lista.length && !estadoSel) return null;
        const Icono = ICONO_ESTADO[k];
        const recortar = k === 'resuelto' && !verResueltos && lista.length > RESUELTOS_VISIBLES;
        return (
          <Seccion key={k} id={`cola-${k}`} icono={Icono} titulo={ESTADOS[k].label} contador={lista.length}
            ayuda={k === 'resuelto' ? 'Lo resuelto en los últimos 14 días, lo último primero.'
              : k === 'esperando_correo' ? 'Credenciales retenidas: se abren solas cuando el IT carga el correo del agente en Correos.' : null}>
            {lista.length === 0
              ? <p className="ct-vacio">{hayFiltro ? 'Nada con estos filtros.' : 'Nada aquí.'}</p>
              : (
                <div className="ui-lista">
                  {(recortar ? lista.slice(0, RESUELTOS_VISIBLES) : lista).map(t => <FilaTicket key={t.id} t={t} ahora={ahora} sinEstado />)}
                  {recortar && <button className="btn btn-ghost btn-sm" onClick={() => setVerResueltos(true)}>Ver los {lista.length} resueltos</button>}
                </div>
              )}
          </Seccion>
        );
      })}
      {modal}
    </Pagina>
  );
}
