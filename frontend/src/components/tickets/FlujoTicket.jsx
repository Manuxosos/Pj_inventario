// Las dos formas de entrar un ticket, como flujo guiado (docs/DISENO_UX.md §6):
//   modo 'registro' → "Registrar lo que ya hice": a quién, qué hiciste, detalle → Resuelto
//   modo 'pedido'   → "Abrir un pedido": a quién, qué se necesita, prioridad y quién lo atiende → Abierto
// Si llega personaId o equipoId (desde una ficha) el ticket ya va enlazado y
// se salta el paso "¿A quién?".
import { useState, useEffect, useMemo } from 'react';
import { User, Laptop, Search, Route, Check } from 'lucide-react';
import { getElegiblesTicket, getOpcionesTicket, getUbicacionAgente, crearTicketCola } from '../../api';
import { FlujoGuiado } from '../ui';
import SelectorAgente from '../SelectorAgente';
import { codigoAgente } from '../../agente';
import { parseProcedimiento, slug } from '../procedimiento';
import { PRIORIDADES, ORDEN_PRIORIDADES, errorDe } from './comun';
import './tickets.css';

const CATEGORIAS = { accesorio: 'Accesorios', instalacion: 'Instalación / alta', reparacion: 'Reparación', soporte: 'Soporte', otro: 'Otro' };
const ACCESORIOS = { cargador: 'Cargador', mouse: 'Mouse', audifonos: 'Audífonos', monitor: 'Monitor', estuche: 'Estuche', adaptador_tplink: 'Adaptador TP-Link' };

function pasosDe(tipo) {
  if (!tipo?.proc_contenido) return [];
  return parseProcedimiento(tipo.proc_contenido).nodos.filter(p => p.tipo !== 'fin').map(p => p.corto || p.titulo);
}
const nombreEquipo = (e) => e?.id_activo || e?.numero_serie || (e ? `Equipo ${e.id}` : '');

export default function FlujoTicket({ modo = 'registro', personaId, equipoId, onCerrar, onHecho, showToast }) {
  const toast = showToast || (() => {});
  const pedido = modo === 'pedido';
  const [enlazado] = useState(() => personaId != null || equipoId != null);
  const [cat, setCat] = useState(null);
  const [opc, setOpc] = useState(null);
  const [persona, setPersona] = useState(null);
  const [equipo, setEquipo] = useState(null);
  const [edificioPersona, setEdificioPersona] = useState(null);
  const [porEquipo, setPorEquipo] = useState(false);
  const [qEquipo, setQEquipo] = useState('');
  const [tipo, setTipo] = useState(null);
  const [hechos, setHechos] = useState(new Set());
  const [nota, setNota] = useState('');
  const [prioridad, setPrioridad] = useState('media');
  const [asignado, setAsignado] = useState('');

  const ubicar = (id) => {
    if (id == null) { setEdificioPersona(null); return; }
    getUbicacionAgente(id).then(u => setEdificioPersona(u.edificio_id ?? null)).catch(() => setEdificioPersona(null));
  };

  useEffect(() => {
    let vivo = true;
    Promise.all([getElegiblesTicket(), getOpcionesTicket()])
      .then(([c, o]) => {
        if (!vivo) return;
        setCat(c); setOpc(o);
        // Enlazado desde una ficha: agente y/o equipo ya elegidos
        const eq = equipoId != null ? (c.equipos.find(e => e.id === Number(equipoId)) || { id: Number(equipoId) }) : null;
        const pid = personaId != null ? Number(personaId) : eq?.persona_id ?? null;
        const p = pid != null ? (c.personas.find(x => x.id === pid) || { id: pid, nombre: codigoAgente(pid) }) : null;
        if (eq) setEquipo(eq);
        if (p) {
          setPersona(p);
          const suyos = c.equipos.filter(e => e.persona_id === p.id);
          if (!eq && suyos.length === 1) setEquipo(suyos[0]);
          getUbicacionAgente(p.id).then(u => vivo && setEdificioPersona(u.edificio_id ?? null)).catch(() => {});
        }
      })
      .catch(() => { toast('No se pudo cargar lo necesario para el ticket', 'error'); onCerrar(); });
    return () => { vivo = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const equiposDe = useMemo(() => (persona && cat ? cat.equipos.filter(e => e.persona_id === persona.id) : []), [persona, cat]);
  const equiposBuscados = useMemo(() => {
    const s = slug(qEquipo.trim());
    if (!cat || s.length < 2) return [];
    return cat.equipos.filter(e => slug(`${e.id_activo} ${e.numero_serie} ${e.marca_modelo} ${e.responsable}`).includes(s)).slice(0, 8);
  }, [qEquipo, cat]);
  const edificioTicket = equipo?.edificio_id ?? edificioPersona;
  const its = (opc?.it || []).filter(u => u.edificio_id == null || edificioTicket == null || u.edificio_id === edificioTicket);
  const pasos = pasosDe(tipo);

  if (!cat || !opc) {
    return (
      <div className="modal-overlay"><div className="modal-box ui-flujo"><div className="modal-body">
        <div className="skeleton-bar" style={{ height: 120, borderRadius: 12 }} />
      </div></div></div>
    );
  }

  const elegirAgente = (a, encontrado) => {
    setPersona(a);
    const suyos = a ? cat.equipos.filter(e => e.persona_id === a.id) : [];
    setEquipo(encontrado || (suyos.length === 1 ? suyos[0] : null));
    ubicar(a?.id ?? null);
  };
  const elegirEquipo = (e) => {
    setEquipo(e); setQEquipo('');
    const p = e?.persona_id ? cat.personas.find(x => x.id === e.persona_id) : null;
    setPersona(p || null);
    ubicar(p?.id ?? null);
  };
  const elegirTipo = (t) => { setTipo(t); setHechos(new Set(pasosDe(t))); };

  const bloqueEquipos = persona && (
    <div className="ct-bloque">
      <span className="ct-etq"><Laptop size={13} /> Equipo del agente {tipo?.pide_equipo && !pedido ? '' : '(opcional)'}</span>
      {equiposDe.length === 0
        ? <p className="ui-ayuda">Este agente no tiene equipos asignados. Se asignan desde su ficha o Inventario.</p>
        : (
          <div className="ct-tiles">
            {equiposDe.map(e => (
              <button key={e.id} type="button" className={`ct-tile ${equipo?.id === e.id ? 'activo' : ''}`} onClick={() => setEquipo(equipo?.id === e.id ? null : e)}>
                <b className="mono">{nombreEquipo(e)}</b><small>{[e.marca_modelo, e.piso].filter(Boolean).join(' · ')}</small>
              </button>
            ))}
          </div>
        )}
    </div>
  );

  // ── Pasos ──
  const pasoQuien = {
    titulo: '¿A quién?',
    valido: !!(persona || equipo),
    render: () => (
      <div className="ct-paso">
        <div className="ct-chips">
          <button type="button" className={!porEquipo ? 'activo' : ''} onClick={() => setPorEquipo(false)}><User size={13} /> Un agente</button>
          <button type="button" className={porEquipo ? 'activo' : ''} onClick={() => setPorEquipo(true)}><Laptop size={13} /> Un equipo (sin agente o en bodega)</button>
        </div>
        {!porEquipo ? (
          <>
            <SelectorAgente agentes={cat.personas} equipos={cat.equipos} agente={persona} autoFocus onElegir={elegirAgente} />
            {bloqueEquipos}
          </>
        ) : equipo ? (
          <div className="ct-elegido">
            <Laptop size={15} /> <b className="mono">{nombreEquipo(equipo)}</b>
            <small>{[equipo.marca_modelo, persona ? `de ${persona.nombre}` : 'sin agente'].filter(Boolean).join(' · ')}</small>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => elegirEquipo(null)}>Cambiar</button>
          </div>
        ) : (
          <>
            <label className="ct-buscar"><Search size={14} />
              <input autoFocus className="form-input" value={qEquipo} onChange={e => setQEquipo(e.target.value)} placeholder="ID de activo, serie o modelo" />
            </label>
            <div className="ui-lista">
              {equiposBuscados.map(e => (
                <button key={e.id} type="button" className="ui-fila" onClick={() => elegirEquipo(e)}>
                  <span className="ui-fila-icono"><Laptop size={15} /></span>
                  <span className="ui-fila-txt"><b>{nombreEquipo(e)}</b><small>{[e.marca_modelo, e.estado, e.persona_id ? 'con agente' : 'sin agente'].filter(Boolean).join(' · ')}</small></span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    ),
  };

  const activos = opc.tipos;
  const pasoQue = {
    titulo: pedido ? '¿Qué se necesita?' : '¿Qué hiciste?',
    valido: !!tipo,
    render: () => (
      <div className="ct-paso">
        {Object.entries(CATEGORIAS).map(([k, label]) => {
          const lista = activos.filter(t => t.categoria === k);
          if (!lista.length) return null;
          return (
            <div key={k} className="ct-bloque">
              <span className="ct-etq">{label}</span>
              <div className="ct-tiles">
                {lista.map(t => (
                  <button key={t.id} type="button" className={`ct-tile ${tipo?.id === t.id ? 'activo' : ''}`} onClick={() => elegirTipo(t)}>
                    <b>{t.nombre}</b>{t.proc_titulo && !pedido && <small><Route size={11} /> con proceso</small>}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    ),
  };

  const faltaEquipo = !pedido && tipo?.pide_equipo && !equipo;
  const faltaNota = !pedido && tipo?.pide_nota && !nota.trim();
  const pasoDetalle = {
    titulo: 'Qué se hizo',
    valido: !faltaEquipo && !faltaNota,
    render: () => (
      <div className="ct-paso">
        {enlazado && bloqueEquipos}
        {faltaEquipo && !persona && <p className="form-error">Esta acción necesita un equipo.</p>}
        {pasos.length > 0 && (
          <div className="ct-bloque">
            <span className="ct-etq"><Route size={13} /> Pasos que seguiste · {tipo.proc_codigo || String(tipo.proc_titulo || '').replace(/^Procedimiento:\s*/i, '')}</span>
            <div className="ct-checks">
              {pasos.map((p, i) => (
                <label key={p} className={hechos.has(p) ? 'on' : ''}>
                  <input type="checkbox" checked={hechos.has(p)} onChange={() => {
                    const n = new Set(hechos); if (n.has(p)) n.delete(p); else n.add(p); setHechos(n);
                  }} />
                  <span className="ct-n">{i + 1}</span> {p}
                </label>
              ))}
            </div>
          </div>
        )}
        <label className="ct-bloque">
          <span className="ct-etq">Nota {tipo?.pide_nota ? '(obligatoria para esta acción)' : '(opcional)'}</span>
          <input className="form-input" maxLength={500} value={nota} onChange={e => setNota(e.target.value)} placeholder="Detalle corto" />
        </label>
        {tipo?.accesorio && tipo.accion === 'entrega' && equipo && (
          <p className="ui-ayuda">Al registrarlo, <b>{ACCESORIOS[tipo.accesorio]}</b> queda marcado en el equipo {nombreEquipo(equipo)} (con historial).</p>
        )}
      </div>
    ),
  };

  const pasoPrioridad = {
    titulo: 'Prioridad y quién lo atiende',
    valido: true,
    render: () => (
      <div className="ct-paso">
        {enlazado && bloqueEquipos}
        <div className="ct-bloque">
          <span className="ct-etq">Prioridad</span>
          <div className="ct-chips">
            {ORDEN_PRIORIDADES.map(k => (
              <button key={k} type="button" className={`${prioridad === k ? 'activo' : ''} ui-tono-${PRIORIDADES[k].tono}`} onClick={() => setPrioridad(k)}>{PRIORIDADES[k].label}</button>
            ))}
          </div>
        </div>
        <label className="ct-bloque">
          <span className="ct-etq">Quién lo atiende</span>
          <select className="form-input" value={asignado} onChange={e => setAsignado(e.target.value)}>
            <option value="">Sin asignar (queda en la cola)</option>
            {its.map(u => <option key={u.id} value={u.id}>{u.nombre}{u.edificio ? ` · ${u.edificio}` : u.rol === 'admin' ? ' · admin' : ''}</option>)}
          </select>
        </label>
        <label className="ct-bloque">
          <span className="ct-etq">Nota (opcional)</span>
          <input className="form-input" maxLength={500} value={nota} onChange={e => setNota(e.target.value)} placeholder="Qué pasa, desde cuándo…" />
        </label>
      </div>
    ),
  };

  const pasosFlujo = [...(enlazado ? [] : [pasoQuien]), pasoQue, pedido ? pasoPrioridad : pasoDetalle];
  const asignadoNombre = its.find(u => String(u.id) === String(asignado))?.nombre;
  const resumen = () => (
    <dl className="ct-resumen">
      <dt>Agente</dt><dd>{persona ? `${codigoAgente(persona.id)} ${persona.nombre}` : 'Sin agente'}</dd>
      <dt>Equipo</dt><dd>{equipo ? nombreEquipo(equipo) : '—'}</dd>
      <dt>{pedido ? 'Se necesita' : 'Qué se hizo'}</dt><dd>{tipo?.nombre}</dd>
      {!pedido && pasos.length > 0 && <><dt>Pasos</dt><dd>{[...hechos].length} de {pasos.length} <Check size={12} /></dd></>}
      {pedido && <><dt>Prioridad</dt><dd>{PRIORIDADES[prioridad].label}</dd><dt>Lo atiende</dt><dd>{asignadoNombre || 'Sin asignar'}</dd></>}
      {nota.trim() && <><dt>Nota</dt><dd>{nota.trim()}</dd></>}
      <dt>Queda</dt><dd>{pedido ? 'Abierto, en la cola' : 'Resuelto'}</dd>
    </dl>
  );

  const finalizar = async () => {
    try {
      const t = await crearTicketCola({
        modo, tipo_id: tipo.id, persona_id: persona?.id ?? null, equipo_id: equipo?.id ?? null, nota,
        pasos: pasos.filter(p => hechos.has(p)), prioridad, asignado_id: asignado || null,
      });
      toast(t.equipo_actualizado
        ? `Ticket #${t.id} registrado. ${ACCESORIOS[t.equipo_actualizado]} quedó marcado en el equipo.`
        : pedido ? `Pedido #${t.id} abierto` : `Ticket #${t.id} registrado`);
      onHecho?.(t);
    } catch (e) {
      toast(errorDe(e, 'No se pudo guardar el ticket'), 'error');
    }
  };

  return (
    <FlujoGuiado titulo={pedido ? 'Abrir un pedido' : 'Registrar lo que ya hice'} pasos={pasosFlujo} resumen={resumen}
      onCerrar={onCerrar} onFinalizar={finalizar} textoFinal={pedido ? 'Abrir pedido' : 'Registrar'} />
  );
}
