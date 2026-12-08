// Ficha de un ticket (/tickets/:id): dentro del recorrido de su agente o
// equipo (migas), con el siguiente paso de la cola resuelto ahí mismo,
// el agente y el equipo enlazados, la gestión (estado, IT, prioridad) y el
// historial con comentarios.
import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Ticket, User, Laptop, History, Settings2, Send, CircleDot, Hourglass, PauseCircle, CheckCircle2, RotateCcw, UserCheck } from 'lucide-react';
import { getTicket, getOpcionesTicket, getUbicacionAgente, getUbicacionEquipo, cambiarTicket, comentarTicket } from '../../api';
import { Migas, CabeceraFicha, SiguientePaso, Seccion, FilaFicha, Indicador, Pagina } from '../ui';
import { migasDe, rutaAgente, rutaEquipo } from '../../recorrido';
import { ESTADOS, PRIORIDADES, ORDEN_PRIORIDADES, duracion, transcurrido, fmtFechaHora, tituloTicket, equipoTicket, errorDe, textoAccesorios } from './comun';
import CargarCredenciales from './CargarCredenciales';
import RevocarAccesos from './RevocarAccesos';
import './tickets.css';

// Botones de estado: a qué se puede pasar desde cada estado
const ACCIONES = {
  abierto: [['en_curso', 'Empezar', Hourglass], ['esperando', 'Esperando…', PauseCircle], ['resuelto', 'Resolver', CheckCircle2]],
  en_curso: [['esperando', 'Esperando…', PauseCircle], ['resuelto', 'Resolver', CheckCircle2], ['abierto', 'Devolver a la cola', CircleDot]],
  esperando: [['en_curso', 'Retomar', Hourglass], ['resuelto', 'Resolver', CheckCircle2]],
  resuelto: [['abierto', 'Reabrir', RotateCcw]],
};
const PIDE_NOTA = { esperando: '¿Qué se está esperando? (repuesto, respuesta del proveedor, que vuelva el agente…)', resuelto: '¿Qué se hizo? (opcional)', abierto: '¿Por qué se reabre o se devuelve? (opcional)' };

function textoEvento(e) {
  const est = (k) => ESTADOS[k]?.label || k;
  switch (e.tipo) {
    case 'creado': return e.valor_nuevo === 'resuelto' ? 'Registró lo que hizo (quedó Resuelto)' : 'Abrió el pedido';
    case 'estado': return `${est(e.valor_ant)} → ${est(e.valor_nuevo)}`;
    case 'asignado': return e.valor_nuevo ? `Lo asignó a ${e.valor_nuevo}` : `Lo dejó sin asignar${e.valor_ant ? ` (era de ${e.valor_ant})` : ''}`;
    case 'prioridad': return `Prioridad ${PRIORIDADES[e.valor_ant]?.label || e.valor_ant} → ${PRIORIDADES[e.valor_nuevo]?.label || e.valor_nuevo}`;
    default: return 'Comentó';
  }
}
const tonoEvento = (e) => (e.tipo === 'estado' || e.tipo === 'creado' ? ESTADOS[e.valor_nuevo]?.tono : e.tipo === 'prioridad' ? PRIORIDADES[e.valor_nuevo]?.tono : 'neutro');

export default function FichaTicket({ rol, miId, showToast }) {
  const toast = showToast || (() => {});
  const { id } = useParams();
  const navigate = useNavigate();
  const [carga, setCarga] = useState({ id: null, t: null, error: '' });
  const [ubic, setUbic] = useState(null);
  const [it, setIt] = useState([]);
  const [recarga, setRecarga] = useState(0);
  const [pidiendo, setPidiendo] = useState(null); // estado que espera nota
  const [nota, setNota] = useState('');
  const [comentario, setComentario] = useState('');
  const [guardando, setGuardando] = useState(false);

  const vigente = carga.id === id;
  const t = vigente ? carga.t : null;
  const error = vigente ? carga.error : '';

  useEffect(() => {
    let vivo = true;
    getTicket(id)
      .then(d => {
        if (!vivo) return;
        setCarga({ id, t: d, error: '' });
        const u = d.persona_id ? getUbicacionAgente(d.persona_id) : d.equipo_id ? getUbicacionEquipo(d.equipo_id) : Promise.resolve(null);
        u.then(x => vivo && setUbic(x)).catch(() => vivo && setUbic(null));
        const deCred = d.categoria === 'credenciales' || d.categoria === 'revocacion';
        getOpcionesTicket(d.edificio_id).then(o => vivo && setIt(deCred ? (o.encargados_credenciales || []) : o.it)).catch(() => {});
      })
      .catch(e => vivo && setCarga({ id, t: null, error: errorDe(e, 'No se pudo cargar el ticket') }));
    return () => { vivo = false; };
  }, [id, recarga]);

  const migasBase = [{ label: 'Tickets', to: '/tickets', icono: <Ticket size={13} /> }];
  if (error) return <Pagina><Migas items={[...migasBase, { label: `Ticket #${id}` }]} /><div className="table-empty card"><p>{error}</p></div></Pagina>;
  if (!t) return <Pagina><div className="skeleton-bar" style={{ height: 140, borderRadius: 14 }} /></Pagina>;

  const deCredenciales = t.categoria === 'credenciales';
  const deRevocacion = t.categoria === 'revocacion';
  const puede = t.puede_editar && (rol === 'admin' || rol === 'it' || (rol === 'credenciales' && (deCredenciales || deRevocacion)));
  // Los de ALTA y BAJA se cierran solos (cargando o revocando), no a mano;
  // el que espera correo no se mueve a mano (lo abre Correos)
  const acciones = (ACCIONES[t.estado] || []).filter(([k]) => !((deCredenciales || deRevocacion) && k === 'resuelto'));
  const irA = (sec) => () => document.getElementById(sec)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const irACredenciales = irA('sec-credenciales');
  const ahora = new Date(t.ahora);
  const est = ESTADOS[t.estado] || ESTADOS.abierto;
  const pri = PRIORIDADES[t.prioridad] || PRIORIDADES.media;
  const equipo = equipoTicket(t);

  // Migas: recorrido del agente (o del equipo) › agente › equipo › ticket
  const migas = ubic
    ? migasDe(ubic,
      t.persona_id ? { label: t.persona_nombre || t.persona_codigo, to: rutaAgente(t.persona_id) } : null,
      !t.persona_id && t.equipo_id ? { label: equipo, to: rutaEquipo(t.equipo_id) } : null,
      { label: `Ticket #${t.id}` })
    : [...migasBase, { label: `Ticket #${t.id}` }];

  const cambiar = async (datos, msg) => {
    setGuardando(true);
    try {
      const r = await cambiarTicket(t.id, datos);
      toast(r.equipo_actualizado ? `${msg}. ${textoAccesorios(r.equipo_actualizado)} en el equipo.` : msg);
      setPidiendo(null); setNota('');
      setRecarga(n => n + 1);
      window.dispatchEvent(new Event('ot:refresh-badges'));
    } catch (e) {
      toast(errorDe(e, 'No se pudo guardar'), 'error');
    } finally { setGuardando(false); }
  };
  const pasarA = (estado) => {
    if (PIDE_NOTA[estado]) { setPidiendo(estado); setNota(''); return; }
    cambiar({ estado }, `Ticket ${ESTADOS[estado].label.toLowerCase()}`);
  };
  const tomar = () => cambiar({ asignado_id: miId, estado: t.estado === 'abierto' || t.estado === 'esperando' ? 'en_curso' : undefined }, 'Lo tomaste');
  const comentar = async () => {
    if (!comentario.trim()) return;
    setGuardando(true);
    try { await comentarTicket(t.id, comentario.trim()); setComentario(''); setRecarga(n => n + 1); }
    catch (e) { toast(errorDe(e, 'No se pudo comentar'), 'error'); }
    finally { setGuardando(false); }
  };

  // Siguiente paso según el estado de la cola
  const desde = duracion(ahora - new Date(t.estado_desde || t.created_at));
  const esMio = t.asignado_id === miId;
  let siguiente;
  if (t.estado === 'esperando_correo') {
    siguiente = <SiguientePaso tono="ambar" texto="Falta el correo del agente"
      detalle={`Agente creado hace ${transcurrido(t, ahora)}. Cuando el IT cargue su correo en Correos, este ticket se abre solo y se avisa al encargado por Telegram.`}
      accion={rol !== 'credenciales' && t.persona_id ? { label: 'Cargar su correo', onClick: () => navigate(`${rutaAgente(t.persona_id)}#sec-correo`) } : null} />;
  } else if (deRevocacion && t.estado !== 'resuelto') {
    siguiente = <SiguientePaso tono="rojo" texto="BAJA: revocar CRM, CROCO y VOISO ya"
      detalle={`Dado de baja hace ${transcurrido(t, ahora)}${t.asignado_nombre ? ` · lo atiende ${t.asignado_nombre}` : ' · sin asignar'}`}
      accion={t.puede_cargar_credenciales ? { label: 'Revocar ahora', onClick: irA('sec-revocar') } : null} />;
  } else if (deCredenciales && t.estado !== 'resuelto') {
    const desdeCorreo = t.activado_en ? duracion(ahora - new Date(t.activado_en)) : transcurrido(t, ahora);
    siguiente = <SiguientePaso tono={t.estado === 'esperando' ? 'ambar' : 'rojo'} texto="Cargar las credenciales de CRM, CROCO y VOISO"
      detalle={`Con correo hace ${desdeCorreo}${t.asignado_nombre ? ` · lo atiende ${t.asignado_nombre}` : ' · sin asignar'}`}
      accion={t.puede_cargar_credenciales ? { label: 'Cargar ahora', onClick: irACredenciales } : null} />;
  } else if (t.estado === 'resuelto') {
    siguiente = <SiguientePaso hecho texto="Resuelto" detalle={`Tardó ${transcurrido(t, ahora)} · cerrado el ${fmtFechaHora(t.cerrado_en || t.created_at)}${t.asignado_nombre ? ` · ${t.asignado_nombre}` : ''}`} />;
  } else if (!t.asignado_id) {
    siguiente = <SiguientePaso tono="rojo" texto="Sin asignar: tomarlo" detalle={`Abierto hace ${transcurrido(t, ahora)}`}
      accion={puede ? { label: 'Tomarlo', onClick: tomar } : null} />;
  } else if (t.estado === 'abierto') {
    siguiente = <SiguientePaso texto={esMio ? 'Es tuyo: empezar' : `Asignado a ${t.asignado_nombre}: empezar`} detalle={`Abierto hace ${transcurrido(t, ahora)}`}
      accion={puede ? { label: 'Empezar', onClick: () => pasarA('en_curso') } : null} />;
  } else if (t.estado === 'en_curso') {
    siguiente = <SiguientePaso tono="info" texto={`${esMio ? 'En curso contigo' : `En curso con ${t.asignado_nombre}`}: resolverlo`} detalle={`Hace ${desde} en curso · abierto hace ${transcurrido(t, ahora)}`}
      accion={puede ? { label: 'Resolver', onClick: () => pasarA('resuelto') } : null} />;
  } else {
    const ultimaEspera = [...t.eventos].reverse().find(e => e.tipo === 'estado' && e.valor_nuevo === 'esperando');
    siguiente = <SiguientePaso tono={ahora - new Date(t.estado_desde) > 3 * 864e5 ? 'rojo' : 'ambar'} texto={`Esperando hace ${desde}: retomar`}
      detalle={ultimaEspera?.texto || null} accion={puede ? { label: 'Retomar', onClick: () => pasarA('en_curso') } : null} />;
  }

  return (
    <Pagina>
      <Migas items={migas} />
      <CabeceraFicha icono={Ticket} tono={est.tono} titulo={tituloTicket(t)} codigo={`#${t.id}`}
        chips={<><Indicador tono={est.tono}>{est.label}</Indicador>{t.estado !== 'resuelto' && <Indicador tono={pri.tono}>Prioridad {pri.label.toLowerCase()}</Indicador>}</>}
        subtitulo={<>
          <span>{t.origen === 'alta' ? 'Abierto al crear el agente' : t.origen === 'baja' ? 'Abierto al dar de baja al agente' : t.origen === 'pedido' ? 'Pedido' : 'Registrado'} por {t.usuario_nombre || '—'} el {fmtFechaHora(t.created_at)}{t.edificio_nombre ? ` · ${t.edificio_nombre}` : ''}</span>
          <span>{t.estado === 'resuelto' ? `Resuelto en ${transcurrido(t, ahora)}` : `Abierto hace ${transcurrido(t, ahora)}`} · {t.asignado_nombre ? `Lo atiende ${t.asignado_nombre}` : 'Sin asignar'}</span>
        </>}
        acciones={puede && (
          <div className="ct-acciones-estado">
            {acciones.map(([k, label, Icono]) => (
              <button key={k} className={`btn btn-sm ${k === 'resuelto' ? 'btn-primary' : 'btn-secondary'}`} disabled={guardando} onClick={() => pasarA(k)}>
                <Icono size={14} /> {label}
              </button>
            ))}
          </div>
        )} />

      {pidiendo && (
        <div className="ct-nota-estado">
          <span className="ct-etq">Pasar a <b>{ESTADOS[pidiendo].label}</b></span>
          <input className="form-input" autoFocus maxLength={1000} value={nota} onChange={e => setNota(e.target.value)} placeholder={PIDE_NOTA[pidiendo]}
            onKeyDown={e => e.key === 'Enter' && !(pidiendo === 'esperando' && !nota.trim()) && cambiar({ estado: pidiendo, nota }, `Ticket ${ESTADOS[pidiendo].label.toLowerCase()}`)} />
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => setPidiendo(null)}>Cancelar</button>
            <button className="btn btn-primary btn-sm" disabled={guardando || (pidiendo === 'esperando' && !nota.trim())}
              onClick={() => cambiar({ estado: pidiendo, nota }, `Ticket ${ESTADOS[pidiendo].label.toLowerCase()}`)}>Confirmar</button>
          </div>
        </div>
      )}

      {siguiente}

      {deCredenciales && t.credenciales && t.estado !== 'esperando_correo' && (
        <CargarCredenciales key={`${t.id}-${t.actualizado_en}`} ticket={t} puedeCargar={t.puede_cargar_credenciales} puedeVer={t.puede_editar} showToast={toast} onHecho={() => { setRecarga(n => n + 1); window.dispatchEvent(new Event('ot:refresh-badges')); }} />
      )}
      {deRevocacion && t.revocacion && (
        <RevocarAccesos key={`${t.id}-${t.actualizado_en}`} ticket={t} puedeRevocar={t.puede_cargar_credenciales} showToast={toast} onHecho={() => { setRecarga(n => n + 1); window.dispatchEvent(new Event('ot:refresh-badges')); }} />
      )}

      {rol !== 'credenciales' && <Seccion icono={User} titulo="Agente y equipo">
        <div className="ui-lista">
          {t.persona_id && (
            <FilaFicha to={rutaAgente(t.persona_id)} icono={<User size={16} />} titulo={t.persona_nombre || t.persona_codigo} codigo={t.persona_codigo}
              detalle={ubic && t.persona_id ? [ubic.edificio, ubic.piso, ubic.mesa].filter(Boolean).join(' › ') : 'Abrir la ficha del agente'} />
          )}
          {t.equipo_id && (
            <FilaFicha to={rutaEquipo(t.equipo_id)} icono={<Laptop size={16} />} titulo={equipo} detalle={[t.equipo_modelo, t.equipo_serie && t.equipo_serie !== equipo ? `Serie ${t.equipo_serie}` : null].filter(Boolean).join(' · ') || 'Abrir la ficha del equipo'} />
          )}
          {!t.persona_id && !t.equipo_id && <p className="ct-vacio">Este ticket viejo no quedó enlazado a un agente ni a un equipo.</p>}
        </div>
        {t.nota && <p className="ui-ayuda">Nota: {t.nota}</p>}
        {Array.isArray(t.pasos) && t.pasos.length > 0 && <p className="ui-ayuda">Pasos seguidos: {t.pasos.join(' · ')}</p>}
      </Seccion>}

      {puede && (
        <Seccion icono={Settings2} titulo="Gestión">
          <div className="ct-gestion">
            <div className="ct-bloque">
              <span className="ct-etq">Quién lo atiende</span>
              <div className="ct-asignar">
                <select className="form-input" aria-label="Quién lo atiende" value={t.asignado_id ?? ''} disabled={guardando}
                  onChange={e => cambiar({ asignado_id: e.target.value || null }, e.target.value ? 'Asignado' : 'Quedó sin asignar')}>
                  <option value="">Sin asignar</option>
                  {t.asignado_id && !it.some(u => u.id === t.asignado_id) && <option value={t.asignado_id}>{t.asignado_nombre}</option>}
                  {it.map(u => <option key={u.id} value={u.id}>{u.nombre}{u.id === miId ? ' (yo)' : ''}</option>)}
                </select>
                {!t.asignado_id && miId != null && it.some(u => u.id === miId) && (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={guardando} onClick={tomar}><UserCheck size={14} /> Tomarlo yo</button>
                )}
              </div>
            </div>
            <div className="ct-bloque">
              <span className="ct-etq">Prioridad</span>
              <div className="ct-chips">
                {ORDEN_PRIORIDADES.map(k => (
                  <button key={k} type="button" disabled={guardando} className={`${t.prioridad === k ? 'activo' : ''} ui-tono-${PRIORIDADES[k].tono}`}
                    onClick={() => t.prioridad !== k && cambiar({ prioridad: k }, `Prioridad ${PRIORIDADES[k].label.toLowerCase()}`)}>{PRIORIDADES[k].label}</button>
                ))}
              </div>
            </div>
          </div>
        </Seccion>
      )}

      <Seccion icono={History} titulo="Historial" contador={t.eventos.length}>
        <ul className="ct-historial">
          {t.eventos.map(e => (
            <li key={`${e.tipo}-${e.id}`} className={`ui-tono-${tonoEvento(e) || 'neutro'}`}>
              <i aria-hidden="true" />
              <div>
                <b>{textoEvento(e)}</b>
                <small>{e.usuario_nombre || '—'} · {fmtFechaHora(e.created_at)}</small>
                {e.texto && <p>{e.texto}</p>}
              </div>
            </li>
          ))}
        </ul>
        {puede && (
          <div className="ct-comentar">
            <input className="form-input" maxLength={1000} value={comentario} onChange={e => setComentario(e.target.value)} placeholder="Agregar un comentario"
              onKeyDown={e => e.key === 'Enter' && comentar()} />
            <button className="btn btn-secondary btn-sm" disabled={guardando || !comentario.trim()} onClick={comentar}><Send size={14} /> Comentar</button>
          </div>
        )}
      </Seccion>
    </Pagina>
  );
}
