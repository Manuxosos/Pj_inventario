import { useState, useEffect, useMemo, createElement } from 'react';
import { createPortal } from 'react-dom';
import {
  getTickets, createTicket, deleteTicket, getCatalogoTickets, crearTipoTicket, editarTipoTicket,
} from '../api';
import {
  PlusCircle, Trash2, Package, Wrench, HelpCircle, MoreHorizontal, Ticket as TicketIcon, Search, X,
  CheckCircle2, ArrowUpRight, Clock, Laptop, User, Route, Settings2, ChevronLeft, Check, Pencil,
} from 'lucide-react';
import { parseProcedimiento, slug } from './procedimiento';
import './Tickets.css';

// Tickets estandarizados: el IT elige qué hizo (catálogo de acciones), a
// quién y en qué equipo, y marca los pasos del procedimiento que siguió.
// La descripción se arma sola en el servidor.
const CATEGORIAS = [
  { value: 'accesorio',   label: 'Accesorios',          Icon: Package },
  { value: 'instalacion', label: 'Instalación / alta',  Icon: PlusCircle },
  { value: 'reparacion',  label: 'Reparación',          Icon: Wrench },
  { value: 'soporte',     label: 'Soporte',             Icon: HelpCircle },
  { value: 'otro',        label: 'Otro',                Icon: MoreHorizontal },
];
const CATEGORIA_META = Object.fromEntries(CATEGORIAS.map(c => [c.value, c]));
const RESULTADO_ICON = { resuelto: CheckCircle2, escalado: ArrowUpRight, seguimiento: Clock };
const ACCESORIOS = { cargador: 'Cargador', mouse: 'Mouse', audifonos: 'Audífonos', monitor: 'Monitor', estuche: 'Estuche', adaptador_tplink: 'Adaptador TP-Link' };

function fmtFechaHora(iso) {
  return new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Pasos marcables de un procedimiento (sin el nodo de fin)
function pasosDe(tipo) {
  if (!tipo?.proc_contenido) return [];
  return parseProcedimiento(tipo.proc_contenido).nodos.filter(p => p.tipo !== 'fin').map(p => p.corto || p.titulo);
}

export default function Tickets({ rol, refresh, showToast }) {
  const [tickets, setTickets] = useState([]);
  const [cat, setCat] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filtro, setFiltro] = useState('');
  const [fCat, setFCat] = useState('');
  const [fRes, setFRes] = useState('');
  const [registrando, setRegistrando] = useState(false);
  const [catalogoAbierto, setCatalogoAbierto] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [ahora] = useState(() => Date.now());

  const puedeRegistrar = rol === 'admin' || rol === 'it';
  const esAdmin = rol === 'admin';
  const toast = showToast || (() => {});

  const cargar = () => Promise.all([getTickets(), getCatalogoTickets()])
    .then(([t, c]) => { setTickets(t); setCat(c); })
    .catch(() => toast('No se pudieron cargar los tickets', 'error'))
    .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(); }, [refresh]);

  const handleDelete = async (t) => {
    if (!confirm('¿Eliminar este registro de la bitácora?')) return;
    setDeleting(t.id);
    try { await deleteTicket(t.id); setTickets(prev => prev.filter(x => x.id !== t.id)); }
    catch { toast('No se pudo eliminar', 'error'); }
    setDeleting(null);
  };

  const abierto = (t) => t.resultado && t.resultado !== 'resuelto';
  const filtrados = tickets.filter(t =>
    (!fCat || t.categoria === fCat) &&
    (!fRes || (fRes === 'abiertos' ? abierto(t) : t.resultado === fRes)) &&
    (!filtro || slug(`${t.descripcion} ${t.usuario_nombre} ${t.persona_nombre || ''} ${t.equipo_activo || ''}`).includes(slug(filtro))));

  const hoy = new Date().toDateString();
  const resumen = {
    hoy: tickets.filter(t => new Date(t.created_at).toDateString() === hoy).length,
    semana: tickets.filter(t => ahora - new Date(t.created_at) < 7 * 864e5).length,
    abiertos: tickets.filter(abierto).length,
  };

  return (
    <div className="tickets-page">
      <div className="tickets-header">
        <div>
          <h2 className="tickets-title">Tickets</h2>
          <p className="tickets-sub">Lo que IT ya hizo: se elige la acción, a quién y los pasos del proceso. Sin escribir.</p>
        </div>
        <div className="tickets-acciones">
          {esAdmin && cat && (
            <button className="btn btn-ghost btn-sm" onClick={() => setCatalogoAbierto(true)}><Settings2 size={14} /> Catálogo de acciones</button>
          )}
          {puedeRegistrar && cat && (
            <button className="btn btn-primary" onClick={() => setRegistrando(true)}><PlusCircle size={15} /> Registrar ticket</button>
          )}
        </div>
      </div>

      <div className="tk-resumen">
        <div className="card tk-stat"><b>{resumen.hoy}</b><span>Hoy</span></div>
        <div className="card tk-stat"><b>{resumen.semana}</b><span>Últimos 7 días</span></div>
        <button className={`card tk-stat ${resumen.abiertos ? 'alerta' : ''} ${fRes === 'abiertos' ? 'activo' : ''}`}
          onClick={() => setFRes(fRes === 'abiertos' ? '' : 'abiertos')}>
          <b>{resumen.abiertos}</b><span>Escalados o en seguimiento</span>
        </button>
      </div>

      <div className="tk-filtros">
        <label className="tk-buscar"><Search size={14} />
          <input className="form-input" placeholder="Buscar persona, equipo, acción…" value={filtro} onChange={e => setFiltro(e.target.value)} />
        </label>
        <div className="tk-chips">
          <button className={!fCat ? 'activo' : ''} onClick={() => setFCat('')}>Todas</button>
          {CATEGORIAS.map(c => (
            <button key={c.value} className={fCat === c.value ? 'activo' : ''} onClick={() => setFCat(fCat === c.value ? '' : c.value)}>
              <c.Icon size={13} /> {c.label}
            </button>
          ))}
        </div>
        {cat && (
          <select className="form-input tk-res-sel" value={fRes} onChange={e => setFRes(e.target.value)} aria-label="Resultado">
            <option value="">Cualquier resultado</option>
            <option value="abiertos">Escalados o en seguimiento</option>
            {Object.entries(cat.resultados).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        )}
      </div>

      {loading ? (
        <div className="tickets-lista">
          {[1, 2, 3].map(i => (
            <div key={i} className="ticket-card card">
              <div className="skeleton-bar" style={{ width: '60%' }} />
              <div className="skeleton-bar" style={{ width: '30%', height: 10 }} />
            </div>
          ))}
        </div>
      ) : filtrados.length === 0 ? (
        <div className="table-empty">
          <TicketIcon size={28} />
          <p>{tickets.length === 0 ? 'Todavía no hay nada registrado en la bitácora.' : 'Nada coincide con la búsqueda.'}</p>
        </div>
      ) : (
        <div className="tickets-lista">
          {filtrados.map(t => (
            <TicketCard key={t.id} t={t} cat={cat} esAdmin={esAdmin} borrando={deleting === t.id} onDelete={() => handleDelete(t)} />
          ))}
        </div>
      )}

      {registrando && cat && (
        <Registro cat={cat} onClose={() => setRegistrando(false)}
          onHecho={(t) => {
            setRegistrando(false);
            toast(t.equipo_actualizado ? `Ticket registrado. ${ACCESORIOS[t.equipo_actualizado]} quedó marcado en el equipo.` : 'Ticket registrado');
            cargar();
          }} />
      )}
      {catalogoAbierto && cat && (
        <Catalogo cat={cat} onClose={() => setCatalogoAbierto(false)} onCambio={cargar} toast={toast} />
      )}
    </div>
  );
}

function TicketCard({ t, cat, esAdmin, borrando, onDelete }) {
  const { label, Icon } = CATEGORIA_META[t.categoria] || CATEGORIAS.at(-1);
  const pasos = Array.isArray(t.pasos) ? t.pasos : [];
  const RIcon = RESULTADO_ICON[t.resultado] || CheckCircle2;
  return (
    <div className={`ticket-card card tk-res-${t.resultado || 'resuelto'}`}>
      <div className="ticket-card-icon"><Icon size={16} /></div>
      <div className="ticket-card-cuerpo">
        <div className="ticket-card-top">
          <span className="ticket-categoria">{t.tipo_nombre || label}</span>
          <span className="tk-card-der">
            {t.tipo_id && <span className="tk-res"><RIcon size={12} /> {cat?.resultados[t.resultado] || t.resultado}</span>}
            {esAdmin && (
              <button className="btn btn-ghost btn-sm danger-btn" title="Eliminar" disabled={borrando} onClick={onDelete}><Trash2 size={13} /></button>
            )}
          </span>
        </div>
        {t.tipo_id ? (
          <p className="tk-quien">
            {(t.persona_nombre || t.equipo_responsable) && <span><User size={12} /> {t.persona_nombre || t.equipo_responsable}{t.persona_area && <small> · {t.persona_area}</small>}</span>}
            {t.equipo_activo && <span><Laptop size={12} /> <span className="mono">{t.equipo_activo}</span>{t.equipo_piso && <small> · {t.equipo_piso}</small>}</span>}
            {t.edificio_nombre && <small>{t.edificio_nombre}</small>}
          </p>
        ) : <p className="ticket-desc">{t.descripcion}</p>}
        {t.nota && <p className="tk-nota">{t.nota}</p>}
        {pasos.length > 0 && (
          <details className="tk-pasos-vistos">
            <summary><Route size={12} /> {pasos.length} {pasos.length === 1 ? 'paso del proceso' : 'pasos del proceso'}</summary>
            <ul>{pasos.map(p => <li key={p}><Check size={11} /> {p}</li>)}</ul>
          </details>
        )}
        <p className="ticket-meta">{t.usuario_nombre} · {fmtFechaHora(t.created_at)}</p>
      </div>
    </div>
  );
}

function Modal({ titulo, onClose, children, pie, ancho = 760 }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return createPortal(
    <div className="modal-overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth: ancho }} role="dialog" aria-label={titulo}>
        <div className="modal-header"><h2>{titulo}</h2><button className="modal-close" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
        <div className="modal-body tk-modal-body">{children}</div>
        {pie && <div className="modal-footer tk-pie">{pie}</div>}
      </div>
    </div>, document.body);
}

// ── Registrar: qué → a quién → pasos → resultado ─────────────────────────
function Registro({ cat, onClose, onHecho }) {
  const [tipo, setTipo] = useState(null);
  const [q, setQ] = useState('');
  const [persona, setPersona] = useState(null);
  const [equipo, setEquipo] = useState(null);
  const [pasos, setPasos] = useState([]);
  const [hechos, setHechos] = useState(new Set());
  const [resultado, setResultado] = useState('resuelto');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const activos = cat.tipos.filter(t => t.activo);
  const personaPorId = useMemo(() => new Map(cat.personas.map(p => [p.id, p])), [cat]);

  const elegirTipo = (t) => {
    const ps = pasosDe(t);
    setTipo(t); setPasos(ps); setHechos(new Set(ps)); setError('');
  };

  // Buscador único: personas (nombre real o interno) y equipos (activo, serie, responsable)
  const resultados = useMemo(() => {
    const s = slug(q.trim());
    if (s.length < 2) return [];
    const ps = cat.personas.filter(p => slug(`${p.nombre} ${p.nombre_interno}`).includes(s)).slice(0, 6)
      .map(p => ({ k: `p${p.id}`, persona: p }));
    const es = cat.equipos.filter(e => slug(`${e.id_activo} ${e.numero_serie} ${e.responsable}`).includes(s)).slice(0, 6)
      .map(e => ({ k: `e${e.id}`, equipo: e }));
    return [...ps, ...es];
  }, [q, cat]);

  const equiposDePersona = persona ? cat.equipos.filter(e => e.persona_id === persona.id) : [];

  const elegir = (r) => {
    if (r.persona) {
      setPersona(r.persona);
      const suyos = cat.equipos.filter(e => e.persona_id === r.persona.id);
      setEquipo(suyos.length === 1 ? suyos[0] : null);
    } else {
      setEquipo(r.equipo);
      setPersona(r.equipo.persona_id ? personaPorId.get(r.equipo.persona_id) || null : null);
    }
    setQ('');
  };

  const falta = !tipo ? 'Elige qué hiciste'
    : tipo.pide_equipo && !equipo ? 'Elige el equipo'
    : !tipo.pide_equipo && !persona && !equipo ? 'Elige a quién atendiste'
    : tipo.pide_nota && !nota.trim() ? 'Agrega un detalle corto'
    : '';

  const registrar = async () => {
    if (falta) { setError(falta); return; }
    setGuardando(true); setError('');
    try {
      const t = await createTicket({
        tipo_id: tipo.id, persona_id: persona?.id ?? null, equipo_id: equipo?.id ?? null,
        resultado, nota, pasos: pasos.filter(p => hechos.has(p)),
        edificio_id: equipo?.edificio_id ?? undefined,
      });
      onHecho(t);
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo registrar');
      setGuardando(false);
    }
  };

  const quien = persona?.nombre || equipo?.responsable;
  const resumen = tipo && [tipo.nombre, quien, equipo?.id_activo, equipo?.piso].filter(Boolean).join(' · ');
  const persEquipo = persona || equipo;

  return (
    <Modal titulo="Registrar ticket" onClose={onClose}
      pie={<>
        <span className="tk-resumen-txt">{resumen || 'Elige qué hiciste'}</span>
        {error && <span className="form-error tk-error">{error}</span>}
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={guardando || !!falta} title={falta} onClick={registrar}>
          <CheckCircle2 size={15} /> {guardando ? 'Registrando…' : 'Registrar'}
        </button>
      </>}>

      <section className="tk-paso">
        <h3><span>1</span> ¿Qué hiciste?</h3>
        {tipo ? (
          <div className="tk-elegido">
            {createElement(CATEGORIA_META[tipo.categoria]?.Icon || MoreHorizontal, { size: 16 })}
            <b>{tipo.nombre}</b>
            {tipo.proc_titulo && <small><Route size={12} /> {tipo.proc_codigo || tipo.proc_titulo.replace(/^Procedimiento:\s*/i, '')}</small>}
            <button className="btn btn-ghost btn-sm" onClick={() => { setTipo(null); setPasos([]); }}><ChevronLeft size={13} /> Cambiar</button>
          </div>
        ) : CATEGORIAS.map(c => {
          const lista = activos.filter(t => t.categoria === c.value);
          if (!lista.length) return null;
          return (
            <div key={c.value} className="tk-grupo">
              <span className="tk-grupo-tit"><c.Icon size={13} /> {c.label}</span>
              <div className="tk-tiles">
                {lista.map(t => (
                  <button key={t.id} className="tk-tile" onClick={() => elegirTipo(t)}>
                    <b>{t.nombre}</b>
                    {t.proc_titulo && <small><Route size={11} /> con proceso</small>}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </section>

      {tipo && (
        <>
          <section className="tk-paso">
            <h3><span>2</span> ¿A quién? {!tipo.pide_equipo && <small>(persona o equipo)</small>}</h3>
            {persEquipo && (
              <div className="tk-elegido">
                <User size={15} />
                {persona ? <><b>{persona.nombre}</b>{persona.area && <small>{persona.area}</small>}</>
                  : <><b>{equipo.responsable || 'Sin responsable'}</b><small>sin persona enlazada</small></>}
                <button className="btn btn-ghost btn-sm" onClick={() => { setPersona(null); setEquipo(null); }}><X size={13} /> Quitar</button>
              </div>
            )}
            {!persEquipo && (
              <div className="tk-buscador">
                <label className="tk-buscar"><Search size={14} />
                  <input autoFocus className="form-input" placeholder="Nombre, nombre interno, ID de activo o serie…" value={q} onChange={e => setQ(e.target.value)} />
                </label>
                {resultados.length > 0 && (
                  <ul className="tk-sug">
                    {resultados.map(r => (
                      <li key={r.k}><button onClick={() => elegir(r)}>
                        {r.persona ? <><User size={13} /> <b>{r.persona.nombre}</b><small>{r.persona.area}{r.persona.nombre_interno && ` · ${r.persona.nombre_interno}`}</small></>
                          : <><Laptop size={13} /> <b className="mono">{r.equipo.id_activo || r.equipo.numero_serie}</b><small>{r.equipo.responsable} · {r.equipo.piso}</small></>}
                      </button></li>
                    ))}
                  </ul>
                )}
                {q.trim().length >= 2 && resultados.length === 0 && <p className="tk-vacio">Nadie coincide en este edificio.</p>}
              </div>
            )}
            {persona && (equiposDePersona.length > 0 || tipo.pide_equipo) && (
              <div className="tk-equipos">
                <span className="tk-grupo-tit"><Laptop size={13} /> Equipo {tipo.pide_equipo ? '' : '(opcional)'}</span>
                {equiposDePersona.length === 0 && <p className="tk-vacio">Esta persona no tiene equipos enlazados en este edificio.</p>}
                <div className="tk-tiles">
                  {equiposDePersona.map(e => (
                    <button key={e.id} className={`tk-tile ${equipo?.id === e.id ? 'activo' : ''}`} onClick={() => setEquipo(equipo?.id === e.id ? null : e)}>
                      <b className="mono">{e.id_activo || e.numero_serie}</b><small>{e.marca_modelo} · {e.piso}</small>
                    </button>
                  ))}
                </div>
                {equiposDePersona.length === 0 && (
                  <button className="btn btn-ghost btn-sm" onClick={() => setPersona(null)}>Buscar por equipo</button>
                )}
              </div>
            )}
            {tipo.accesorio && tipo.accion === 'entrega' && equipo && (
              <p className="tk-aviso">Al registrarlo como resuelto, <b>{ACCESORIOS[tipo.accesorio]}</b> queda marcado en el equipo {equipo.id_activo} (con historial).</p>
            )}
          </section>

          {pasos.length > 0 && (
            <section className="tk-paso">
              <h3><span>3</span> Pasos que seguiste <small>{tipo.proc_titulo?.replace(/^Procedimiento:\s*/i, '')}</small></h3>
              <div className="tk-checks">
                {pasos.map((p, i) => (
                  <label key={p} className={hechos.has(p) ? 'on' : ''}>
                    <input type="checkbox" checked={hechos.has(p)} onChange={() => {
                      const n = new Set(hechos); if (n.has(p)) n.delete(p); else n.add(p); setHechos(n);
                    }} />
                    <span className="tk-check-n">{i + 1}</span> {p}
                  </label>
                ))}
              </div>
            </section>
          )}

          <section className="tk-paso">
            <h3><span>{pasos.length ? 4 : 3}</span> ¿Cómo quedó?</h3>
            <div className="tk-chips tk-chips-res">
              {Object.entries(cat.resultados).map(([k, v]) => (
                <button key={k} className={resultado === k ? `activo tk-r-${k}` : ''} onClick={() => setResultado(k)}>
                  {createElement(RESULTADO_ICON[k] || CheckCircle2, { size: 13 })} {v}
                </button>
              ))}
            </div>
            {(tipo.pide_nota || resultado !== 'resuelto') && (
              <input className="form-input" maxLength={500} value={nota} onChange={e => setNota(e.target.value)}
                placeholder={tipo.pide_nota ? 'Detalle corto (obligatorio para esta acción)' : '¿A quién se escaló o qué falta? (opcional)'} />
            )}
          </section>
        </>
      )}
    </Modal>
  );
}

// ── Catálogo de acciones (solo admin) ────────────────────────────────────
function Catalogo({ cat, onClose, onCambio, toast }) {
  const [editando, setEditando] = useState(null);
  const vacio = { categoria: 'soporte', nombre: '', procedimiento_id: '', accesorio: '', accion: '', pide_equipo: false, pide_nota: false, activo: true };
  const guardar = async (f) => {
    try {
      if (f.id) await editarTipoTicket(f.id, f); else await crearTipoTicket(f);
      toast('Catálogo actualizado'); setEditando(null); onCambio();
    } catch (e) { toast(e.response?.data?.error || 'No se pudo guardar', 'error'); }
  };
  return (
    <Modal titulo="Catálogo de acciones" onClose={onClose} ancho={820}>
      <p className="tk-ayuda">Lo que el IT puede elegir al registrar un ticket. Enlaza cada acción con su procedimiento para que sus pasos aparezcan como checklist.</p>
      <button className="btn btn-secondary btn-sm tk-nueva" onClick={() => setEditando(vacio)}><PlusCircle size={14} /> Nueva acción</button>
      {editando && !editando.id && <FormTipo f={editando} cat={cat} onCancel={() => setEditando(null)} onSave={guardar} />}
      {CATEGORIAS.map(c => {
        const lista = cat.tipos.filter(t => t.categoria === c.value);
        if (!lista.length) return null;
        return (
          <div key={c.value} className="tk-grupo">
            <span className="tk-grupo-tit"><c.Icon size={13} /> {c.label}</span>
            {lista.map(t => editando?.id === t.id
              ? <FormTipo key={t.id} f={editando} cat={cat} onCancel={() => setEditando(null)} onSave={guardar} />
              : (
                <div key={t.id} className={`tk-cat-fila ${t.activo ? '' : 'inactivo'}`}>
                  <b>{t.nombre}</b>
                  <small>{t.proc_titulo ? <><Route size={11} /> {t.proc_codigo || t.proc_titulo.replace(/^Procedimiento:\s*/i, '')}</> : 'Sin proceso'}</small>
                  <small>{[t.accesorio && `${t.accion === 'entrega' ? 'Marca' : 'Cambia'} ${ACCESORIOS[t.accesorio]}`, t.pide_equipo && 'Pide equipo', t.pide_nota && 'Pide detalle', !t.activo && 'Desactivada'].filter(Boolean).join(' · ')}</small>
                  <button className="btn btn-ghost btn-sm" aria-label={`Editar ${t.nombre}`} onClick={() => setEditando({ ...t, procedimiento_id: t.procedimiento_id ?? '', accesorio: t.accesorio ?? '' })}><Pencil size={13} /></button>
                </div>
              ))}
          </div>
        );
      })}
    </Modal>
  );
}

function FormTipo({ f: inicial, cat, onCancel, onSave }) {
  const [f, setF] = useState(inicial);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <div className="tk-form card">
      <input className="form-input" placeholder="Nombre de la acción (ej: Cambio de audífonos)" value={f.nombre} onChange={set('nombre')} autoFocus />
      <select className="form-input" value={f.categoria} onChange={set('categoria')}>
        {CATEGORIAS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
      <select className="form-input" value={f.procedimiento_id} onChange={set('procedimiento_id')}>
        <option value="">Sin proceso</option>
        {cat.procedimientos.map(p => <option key={p.id} value={p.id}>{p.codigo ? `${p.codigo} · ` : ''}{p.titulo.replace(/^Procedimiento:\s*/i, '')}</option>)}
      </select>
      <select className="form-input" value={f.accesorio} onChange={set('accesorio')}>
        <option value="">No es de un accesorio</option>
        {Object.entries(ACCESORIOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {f.accesorio && (
        <select className="form-input" value={f.accion || 'entrega'} onChange={set('accion')}>
          <option value="entrega">Entrega (lo marca en el equipo)</option>
          <option value="cambio">Cambio (no toca el equipo)</option>
        </select>
      )}
      <label className="tk-flag"><input type="checkbox" checked={f.pide_equipo} onChange={set('pide_equipo')} /> Pide equipo</label>
      <label className="tk-flag"><input type="checkbox" checked={f.pide_nota} onChange={set('pide_nota')} /> Pide detalle corto</label>
      <label className="tk-flag"><input type="checkbox" checked={f.activo} onChange={set('activo')} /> Activa</label>
      <span className="tk-form-acc">
        <button className="btn btn-ghost btn-sm" onClick={onCancel}>Cancelar</button>
        <button className="btn btn-primary btn-sm" disabled={!f.nombre.trim()} onClick={() => onSave({ ...f, accion: f.accesorio ? (f.accion || 'entrega') : '' })}><Check size={13} /> Guardar</button>
      </span>
    </div>
  );
}
