import { useState, useEffect, useMemo, useCallback } from 'react';
import { ListChecks, ArrowUp, ArrowDown, Pencil, Check, X, EyeOff, Eye, Trash2, Plus, Merge, Inbox, AlertTriangle } from 'lucide-react';
import {
  crearValorCatalogo, editarValorCatalogo, borrarValorCatalogo, ordenarCatalogo, revisarCatalogo,
  unificarCatalogo, getSolicitudesCatalogo, resolverSolicitudCatalogo,
} from '../api';
import { useCatalogos, recargarCatalogos } from '../catalogos';
import ConfirmModal from './ConfirmModal';
import './Catalogos.css';

// Administración de catálogos (solo admin): las listas de las que se eligen
// las opciones en todos los formularios. Agregar, ordenar, renombrar (con la
// opción de actualizar los registros que usan el valor), desactivar,
// agregar los valores en uso que todavía no están en la lista, unificar
// variantes ("8 GB" / "8GB" / "8") con vista previa, y resolver los pedidos
// de valores nuevos que hacen los IT.
const errorDe = (err, txt) => err?.response?.data?.error || txt;

function Pedidos({ pedidos, datos, onResolver }) {
  const [valores, setValores] = useState({});
  if (!pedidos.length) return null;
  const nombrePadre = (s) => {
    const t = datos?.tipos?.[s.tipo];
    if (!t?.padre || !s.padre) return '';
    return (datos.padres[t.padre] || []).find(p => p.valor === s.padre)?.nombre || s.padre;
  };
  return (
    <section className="card cat-pedidos" aria-label="Pedidos de valores nuevos">
      <h3><Inbox size={15} /> Pedidos de valores nuevos <span className="cat-badge">{pedidos.length}</span></h3>
      <p className="cat-ayuda">Los IT no agregan valores: los piden desde el formulario. Al aprobar, el valor queda en la lista (puedes corregir cómo se escribe antes).</p>
      <ul className="cat-pedidos-lista">
        {pedidos.map(s => (
          <li key={s.id}>
            <div className="cat-pedido-info">
              <span className="cat-chip">{s.tipo_nombre}{nombrePadre(s) && ` · ${nombrePadre(s)}`}</span>
              <input className="form-input" value={valores[s.id] ?? s.valor} onChange={e => setValores(v => ({ ...v, [s.id]: e.target.value }))} aria-label="Valor a agregar" />
              <small>
                {s.usuario_nombre || 'IT'}{s.edificio_nombre && ` (${s.edificio_nombre})`} · {new Date(s.created_at).toLocaleDateString('es-CL')}
                {s.contexto && ` · ${s.contexto}`}
              </small>
              {s.nota && <p className="cat-pedido-nota">“{s.nota}”</p>}
            </div>
            <div className="cat-pedido-acciones">
              <button className="btn btn-primary btn-sm" onClick={() => onResolver(s, 'aprobar', valores[s.id] ?? s.valor)}><Check size={13} /> Aprobar</button>
              <button className="btn btn-ghost btn-sm" onClick={() => onResolver(s, 'rechazar')}><X size={13} /> Rechazar</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Una fila de valor: ordenar, renombrar, activar/desactivar, quitar
function FilaValor({ v, usos, primero, ultimo, onMover, onRenombrar, onActivo, onQuitar }) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(v.valor);
  const guardar = async () => {
    if (texto.trim() && texto.trim() !== v.valor) await onRenombrar(v, texto.trim());
    setEditando(false);
  };
  return (
    <li className={`cat-valor ${v.activo ? '' : 'cat-valor-inactivo'}`}>
      <span className="cat-orden">
        <button className="btn btn-ghost btn-sm" disabled={primero} onClick={() => onMover(v, -1)} aria-label={`Subir ${v.valor}`}><ArrowUp size={13} /></button>
        <button className="btn btn-ghost btn-sm" disabled={ultimo} onClick={() => onMover(v, 1)} aria-label={`Bajar ${v.valor}`}><ArrowDown size={13} /></button>
      </span>
      {editando ? (
        <input className="form-input cat-valor-input" autoFocus value={texto} maxLength={120} onChange={e => setTexto(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') guardar(); if (e.key === 'Escape') { setTexto(v.valor); setEditando(false); } }} aria-label={`Nuevo nombre de ${v.valor}`} />
      ) : (
        <span className="cat-valor-texto">{v.valor}{!v.activo && <small> · desactivado</small>}</span>
      )}
      <span className="cat-usos" title="Registros que usan este valor">{usos ?? '…'} {usos === 1 ? 'uso' : 'usos'}</span>
      <span className="cat-acciones">
        {editando ? (
          <>
            <button className="btn btn-primary btn-sm" onClick={guardar} aria-label="Guardar nombre"><Check size={13} /></button>
            <button className="btn btn-ghost btn-sm" onClick={() => { setTexto(v.valor); setEditando(false); }} aria-label="Cancelar"><X size={13} /></button>
          </>
        ) : (
          <>
            <button className="btn btn-ghost btn-sm" onClick={() => { setTexto(v.valor); setEditando(true); }} title="Renombrar" aria-label={`Renombrar ${v.valor}`}><Pencil size={13} /></button>
            <button className="btn btn-ghost btn-sm" onClick={() => onActivo(v, !v.activo)} title={v.activo ? 'Desactivar (deja de ofrecerse)' : 'Volver a activar'} aria-label={v.activo ? `Desactivar ${v.valor}` : `Activar ${v.valor}`}>
              {v.activo ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
            {!usos && <button className="btn btn-ghost btn-sm danger-btn" onClick={() => onQuitar(v)} title="Quitar (no lo usa ningún registro)" aria-label={`Quitar ${v.valor}`}><Trash2 size={13} /></button>}
          </>
        )}
      </span>
    </li>
  );
}

// Unificar variantes: cada grupo junta escrituras parecidas del mismo valor.
// Nada cambia hasta confirmar; se muestra cuántos registros se actualizan.
function Unificar({ grupos, onAplicar }) {
  const [sel, setSel] = useState({});
  const [destinos, setDestinos] = useState({});
  const [confirmar, setConfirmar] = useState(false);
  const clave = (g) => `${g.padre}|${g.variantes.map(v => v.valor).join('|')}`;
  const elegidos = grupos.filter(g => sel[clave(g)]);
  const registros = elegidos.reduce((s, g) => {
    const d = (destinos[clave(g)] ?? g.destino).trim();
    return s + g.variantes.filter(v => v.valor !== d).reduce((a, v) => a + v.n, 0);
  }, 0);
  if (!grupos.length) return <p className="cat-ayuda">No hay variantes para unificar en esta lista.</p>;
  return (
    <>
      <p className="cat-ayuda">Escrituras distintas de lo mismo. Marca los grupos, revisa cómo quedará escrito y aplica: los registros se actualizan (queda en su historial) y las variantes sin uso salen de la lista.</p>
      <ul className="cat-grupos">
        {grupos.map(g => {
          const k = clave(g);
          const d = destinos[k] ?? g.destino;
          return (
            <li key={k} className={sel[k] ? 'cat-grupo-sel' : ''}>
              <label className="cat-grupo-check">
                <input type="checkbox" checked={!!sel[k]} onChange={e => setSel(s => ({ ...s, [k]: e.target.checked }))} aria-label={`Unificar grupo ${g.destino}`} />
              </label>
              <div className="cat-grupo-variantes">
                {g.variantes.map(v => (
                  <span key={v.valor} className={`cat-variante ${v.valor === d.trim() ? 'cat-variante-destino' : ''}`} title={v.enCatalogo ? 'Está en la lista' : 'Solo en los registros'}>
                    <code>{JSON.stringify(v.valor).slice(1, -1)}</code> <small>{v.n}</small>
                  </span>
                ))}
              </div>
              <div className="cat-grupo-destino">
                <span>→</span>
                <input className="form-input" value={d} list={`dest-${k}`} onChange={e => setDestinos(x => ({ ...x, [k]: e.target.value }))} aria-label="Cómo queda escrito" />
                <datalist id={`dest-${k}`}>{g.variantes.map(v => <option key={v.valor} value={v.valor.trim()} />)}</datalist>
              </div>
            </li>
          );
        })}
      </ul>
      <button className="btn btn-primary btn-sm" disabled={!elegidos.length} onClick={() => setConfirmar(true)}>
        <Merge size={13} /> Unificar {elegidos.length} grupo{elegidos.length === 1 ? '' : 's'} ({registros} registro{registros === 1 ? '' : 's'})
      </button>
      {confirmar && (
        <ConfirmModal title="Unificar variantes" confirmLabel={`Actualizar ${registros} registros`}
          message={`Se van a actualizar ${registros} registro(s) en ${elegidos.length} grupo(s). Cada cambio queda en el historial del registro. ¿Continuar?`}
          onCancel={() => setConfirmar(false)}
          onConfirm={async () => {
            setConfirmar(false);
            const ok = await onAplicar(elegidos.map(g => {
              const destino = (destinos[clave(g)] ?? g.destino).trim();
              return { padre: g.padre, destino, valores: g.variantes.map(v => v.valor) };
            }));
            if (ok) setSel({});
          }} />
      )}
    </>
  );
}

export default function Catalogos({ showToast }) {
  const datos = useCatalogos();
  const [tipo, setTipo] = useState('marca_modelo');
  const [padre, setPadre] = useState('');
  const [rev, setRev] = useState(null);
  const [nuevo, setNuevo] = useState('');
  const [pedidos, setPedidos] = useState([]);
  const [renombre, setRenombre] = useState(null); // { v, nuevo, usos, fusion }
  const toast = useCallback((m, t) => showToast?.(m, t), [showToast]);

  const def = datos?.tipos?.[tipo];
  const opcionesPadre = useMemo(() => {
    if (!def?.padre) return [];
    const lista = [...(datos.padres[def.padre] || [])];
    if ((datos.valores[tipo] || []).some(v => v.padre === '')) lista.push({ valor: '', nombre: 'Sin edificio' });
    return lista;
  }, [datos, def, tipo]);
  const padreEf = def?.padre ? (opcionesPadre.some(p => p.valor === padre) ? padre : (opcionesPadre[0]?.valor ?? '')) : '';

  const cargarRevision = useCallback(() => {
    revisarCatalogo(tipo).then(setRev).catch(() => setRev({ usos: {}, fuera: [], grupos: [] }));
  }, [tipo]);
  const cargarPedidos = useCallback(() => {
    getSolicitudesCatalogo('pendiente').then(setPedidos).catch(() => setPedidos([]));
  }, []);
  useEffect(() => { cargarRevision(); }, [cargarRevision]);
  useEffect(() => { cargarPedidos(); }, [cargarPedidos]);

  const refrescar = async () => { await recargarCatalogos(); cargarRevision(); };
  const accion = async (promesa, ok) => {
    try { const r = await promesa; if (ok) toast(typeof ok === 'function' ? ok(r) : ok); await refrescar(); return r; }
    catch (err) { toast(errorDe(err, 'No se pudo guardar'), 'error'); return null; }
  };

  const valores = (datos?.valores?.[tipo] || []).filter(v => !def?.padre || v.padre === padreEf);
  const fuera = (rev?.fuera || []).filter(f => !def?.padre || f.padre === padreEf);
  const grupos = (rev?.grupos || []).filter(g => !def?.padre || g.padre === padreEf);

  const mover = async (v, dir) => {
    const ids = valores.map(x => x.id);
    const i = ids.indexOf(v.id), j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await accion(ordenarCatalogo(ids));
  };
  const renombrar = async (v, texto) => {
    const usos = rev?.usos?.[v.id] || 0;
    const existe = valores.find(x => x.id !== v.id && x.valor.trim().toLowerCase() === texto.toLowerCase());
    if (usos > 0 || existe) { setRenombre({ v, nuevo: texto, usos, fusion: existe }); return; }
    await accion(editarValorCatalogo(v.id, { valor: texto }), `Renombrado a «${texto}»`);
  };
  const confirmarRenombre = async (aplicar) => {
    const { v, nuevo: texto } = renombre;
    setRenombre(null);
    await accion(editarValorCatalogo(v.id, { valor: texto, aplicar }),
      r => r.fusionado ? `Fusionado en «${texto}» (${r.registros} registros actualizados)` : `Renombrado a «${texto}»${aplicar ? ` (${r.registros} registros actualizados)` : ''}`);
  };
  const agregar = async (valor) => {
    if (!valor.trim()) return false;
    const r = await accion(crearValorCatalogo({ tipo, valor: valor.trim(), padre: padreEf }), f => f.reactivado ? `«${f.valor}» reactivado` : `«${f.valor}» agregado`);
    return !!r;
  };
  const resolver = async (s, acc, valor) => {
    try {
      await resolverSolicitudCatalogo(s.id, { accion: acc, valor });
      toast(acc === 'aprobar' ? `«${valor}» agregado a ${s.tipo_nombre}` : 'Pedido rechazado');
      cargarPedidos();
      await refrescar();
    } catch (err) { toast(errorDe(err, 'No se pudo resolver'), 'error'); }
  };

  if (!datos) return <div className="tab-suspense-fallback">Cargando catálogos…</div>;

  const porGrupo = Object.entries(datos.tipos).reduce((acc, [k, t]) => { (acc[t.grupo] ||= []).push([k, t]); return acc; }, {});
  // Tipos que existen en la tabla pero no están registrados en el servidor (p. ej. recién movidos)
  for (const k of Object.keys(datos.valores)) if (!datos.tipos[k]) (porGrupo.Otros ||= []).push([k, { nombre: k }]);

  return (
    <div className="catalogos-page">
      <div className="catalogos-header">
        <div>
          <h2 className="catalogos-title"><ListChecks size={20} /> Catálogos</h2>
          <p className="catalogos-sub">Las listas de las que se eligen las opciones en los formularios (modelos, RAM, pisos, áreas, proveedores…). El texto libre queda solo para notas, descripciones e identificadores.</p>
        </div>
      </div>

      <Pedidos pedidos={pedidos} datos={datos} onResolver={resolver} />

      <div className="cat-layout">
        <nav className="cat-tipos card" aria-label="Catálogos">
          {Object.entries(porGrupo).map(([grupo, tipos]) => (
            <div key={grupo} className="cat-tipos-grupo">
              <span className="cat-tipos-label">{grupo}</span>
              {tipos.map(([k, t]) => {
                const n = (datos.valores[k] || []).filter(v => v.activo).length;
                const pend = pedidos.filter(s => s.tipo === k).length;
                return (
                  <button key={k} className={`cat-tipo ${k === tipo ? 'activo' : ''}`} onClick={() => { setTipo(k); setPadre(''); setRev(null); }}>
                    <span>{t.nombre}</span>
                    <small>{n}{pend > 0 && <b className="cat-badge" title="Pedidos pendientes">{pend}</b>}</small>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <section className="cat-panel card" aria-label={def?.nombre || tipo}>
          <header className="cat-panel-cab">
            <div>
              <h3>{def?.nombre || tipo}</h3>
              {def?.usadoEn?.length > 0 && <small className="cat-ayuda">Se usa en: {def.usadoEn.join(', ')}</small>}
            </div>
            {def?.padre && (
              <select className="form-input cat-padre" value={padreEf} onChange={e => setPadre(e.target.value)} aria-label={def.padre === 'edificio' ? 'Edificio' : 'Categoría'}>
                {opcionesPadre.map(p => <option key={p.valor} value={p.valor}>{p.nombre}</option>)}
              </select>
            )}
          </header>

          <ul className="cat-valores">
            {valores.map((v, i) => (
              <FilaValor key={v.id} v={v} usos={rev ? (rev.usos[v.id] || 0) : undefined} primero={i === 0} ultimo={i === valores.length - 1}
                onMover={mover} onRenombrar={renombrar}
                onActivo={(x, activo) => accion(editarValorCatalogo(x.id, { activo }), activo ? `«${x.valor}» activado` : `«${x.valor}» desactivado: ya no se ofrece, los registros que lo tienen lo conservan`)}
                onQuitar={(x) => accion(borrarValorCatalogo(x.id), r => r.desactivado ? `«${x.valor}» está en uso: se desactivó` : `«${x.valor}» quitado`)} />
            ))}
            {valores.length === 0 && <li className="cat-ayuda">Esta lista está vacía.</li>}
          </ul>

          <form className="cat-agregar" onSubmit={async e => { e.preventDefault(); if (await agregar(nuevo)) setNuevo(''); }}>
            <input className="form-input" value={nuevo} maxLength={120} onChange={e => setNuevo(e.target.value)} placeholder={`Nuevo valor de ${def?.nombre?.toLowerCase() || tipo}`} aria-label="Nuevo valor" />
            <button className="btn btn-primary btn-sm" type="submit" disabled={!nuevo.trim()}><Plus size={13} /> Agregar</button>
          </form>

          {fuera.length > 0 && (
            <div className="cat-bloque">
              <h4><AlertTriangle size={14} /> En uso pero fuera de la lista</h4>
              <p className="cat-ayuda">Valores que tienen registros y no están en el catálogo. Se pueden seguir guardando en esos registros; agrégalos si son válidos o unifícalos con otro.</p>
              <div className="cat-fuera">
                {fuera.map(f => (
                  <button key={f.valor} className="cat-chip cat-chip-btn" onClick={() => agregar(f.valor)} title="Agregar a la lista">
                    <Plus size={11} /> {f.valor} <small>{f.n}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="cat-bloque">
            <h4><Merge size={14} /> Unificar variantes</h4>
            {rev ? <Unificar key={`${tipo}|${padreEf}`} grupos={grupos} onAplicar={async (gs) => {
              const r = await accion(unificarCatalogo(tipo, gs), x => `${x.registros} registro(s) actualizados${x.quitados ? `, ${x.quitados} variante(s) quitadas de la lista` : ''}`);
              return !!r;
            }} /> : <p className="cat-ayuda">Buscando variantes…</p>}
          </div>
        </section>
      </div>

      {renombre && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setRenombre(null)}>
          <div className="modal-box" style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h2>{renombre.fusion ? 'Fusionar valores' : 'Renombrar valor'}</h2>
              <button className="modal-close" onClick={() => setRenombre(null)} aria-label="Cerrar">✕</button>
            </div>
            <div className="modal-body" style={{ gap: 16 }}>
              {renombre.fusion ? (
                <p className="cat-modal-txt">«{renombre.fusion.valor}» ya está en la lista. Al fusionar, los <b>{renombre.usos}</b> registro(s) con «{renombre.v.valor}» pasan a «{renombre.fusion.valor}» y «{renombre.v.valor}» sale de la lista.</p>
              ) : (
                <p className="cat-modal-txt"><b>{renombre.usos}</b> registro(s) usan «{renombre.v.valor}». ¿Los actualizo también a «{renombre.nuevo}»? Cada cambio queda en el historial del registro.</p>
              )}
              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setRenombre(null)}>Cancelar</button>
                {!renombre.fusion && <button className="btn btn-ghost" onClick={() => confirmarRenombre(false)}>Solo en la lista</button>}
                <button className="btn btn-primary" onClick={() => confirmarRenombre(true)}>
                  {renombre.fusion ? `Fusionar (${renombre.usos} registros)` : `Renombrar y actualizar ${renombre.usos}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
