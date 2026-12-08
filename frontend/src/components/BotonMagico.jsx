import { useState, useEffect, useMemo, Fragment } from 'react';
import { Zap, Wifi, WifiOff, CircleSlash, Building2, Laptop, History, AlertTriangle, RefreshCw, ChevronRight } from 'lucide-react';
import { getBotonMagicoEstado, getBotonMagicoHistorial, dispararWipe } from '../api';
import { Pagina, Migas, CabeceraFicha, TarjetasResumen, Seccion, Indicador } from './ui';
import { fmtDate } from './Dashboard';

// TODO: confirmar con un ejemplo real qué texto exacto devuelve el servicio
// para "conectado ahora" — por ahora se asume que contiene "online".
function esOnline(ep) {
  return !!ep && /online/i.test(ep.status || '');
}

// Reservado a admin y a la(s) cuenta(s) con puede_wipe=true (ver App.jsx y
// requirePuedeWipe en server.js, que vuelve a revisar esto contra la BD en
// cada petición). El estado se cruza con Action1 por número de serie.
export default function BotonMagico({ esGlobal, edificioSel, edificios, showToast }) {
  const [equipos, setEquipos] = useState(null); // null = cargando
  const [historial, setHistorial] = useState([]);
  const [noConfigurado, setNoConfigurado] = useState(false);
  const [error, setError] = useState('');
  const [buscar, setBuscar] = useState('');
  const [edificioWipe, setEdificioWipe] = useState('');
  const [confirmando, setConfirmando] = useState(null); // { tipo: 'equipo'|'edificio', equipo|edificio }
  const [detalle, setDetalle] = useState(null); // equipo cuyo detalle en vivo se está mostrando
  const [sinCoincidencia, setSinCoincidencia] = useState([]); // endpoints del servicio sin match en el inventario

  const cargar = () => {
    setError('');
    getBotonMagicoEstado().then(d => { setEquipos(d.equipos); setSinCoincidencia(d.sin_coincidencia || []); setNoConfigurado(false); })
      .catch(e => {
        if (e?.response?.status === 503) setNoConfigurado(true);
        else setError(e?.response?.data?.error || 'No se pudo cargar el estado en vivo.');
        setEquipos([]);
      });
    getBotonMagicoHistorial().then(setHistorial).catch(() => {});
  };
  useEffect(cargar, [edificioSel]);

  // La lista de abajo es exclusivamente la de equipos que el servicio
  // reporta con el agente instalado (lo único que de verdad se puede
  // wipear) — los que no matchean se investigan aparte, en "Detectados en
  // el servicio sin coincidencia" más abajo.
  const conAgente = useMemo(() => (equipos || []).filter(e => e.action1), [equipos]);

  const filtrados = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    if (!t) return conAgente;
    return conAgente.filter(eq =>
      [eq.marca_modelo, eq.numero_serie, eq.id_activo, eq.responsable, eq.edificio_nombre]
        .filter(Boolean).some(v => String(v).toLowerCase().includes(t)));
  }, [conAgente, buscar]);

  const resumen = useMemo(() => {
    const lista = equipos || [];
    const online = conAgente.filter(e => esOnline(e.action1)).length;
    return { total: lista.length, online, offline: conAgente.length - online, sinAgente: lista.length - conAgente.length };
  }, [equipos, conAgente]);

  // Agrupados por edificio para que se vea separado por organización, igual
  // que el resto de la app. Si todo es un solo edificio (vista filtrada), no
  // tiene sentido mostrar el encabezado del grupo.
  const gruposPorEdificio = useMemo(() => {
    const porEdificio = new Map();
    for (const eq of filtrados) {
      const key = eq.edificio_nombre || 'Sin edificio';
      if (!porEdificio.has(key)) porEdificio.set(key, []);
      porEdificio.get(key).push(eq);
    }
    return [...porEdificio.entries()];
  }, [filtrados]);

  // Fila propia (no FilaFicha): hace falta un <button> de acción real
  // adentro — anidar un <button> dentro del <button> que arma FilaFicha es
  // HTML inválido y rompe la hidratación. El click en la fila abre el
  // detalle en vivo; el botón Wipe corta la propagación para no abrirlo.
  const renderFilaEquipo = (eq) => {
    const ep = eq.action1;
    const online = ep && esOnline(ep);
    const tono = ep ? (online ? 'ok' : 'rojo') : 'neutro';
    return (
      <div key={eq.equipo_id} className="ui-fila" style={{ cursor: 'pointer' }}
        role="button" tabIndex={0} onClick={() => setDetalle(eq)}
        onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && setDetalle(eq)}>
        <span className="ui-fila-icono"><Laptop size={16} /></span>
        <span className="ui-fila-txt">
          <b>{eq.marca_modelo || eq.numero_serie || `Equipo #${eq.equipo_id}`}{eq.id_activo && <span className="ui-codigo">{eq.id_activo}</span>}</b>
          <small>{[eq.edificio_nombre, eq.numero_serie, eq.responsable].filter(Boolean).join(' · ')}</small>
        </span>
        <span className="ui-fila-extra">
          {ep ? (
            <Indicador tono={tono} title={ep.last_seen ? `Última conexión: ${fmtDate(ep.last_seen)}` : ''}>
              <span style={{ color: `var(--${online ? 'neon-green' : 'neon-pink'})`, display: 'inline-flex' }}>
                {online ? <Wifi size={12} /> : <WifiOff size={12} />}
              </span>
              {ep.status || 'Desconocido'}
            </Indicador>
          ) : (
            <Indicador tono="neutro"><CircleSlash size={12} /> Sin agente</Indicador>
          )}
          <button className="btn btn-danger btn-sm" disabled={!ep}
            title={ep ? 'Formatear este equipo de forma remota' : 'Este equipo no tiene el agente de wipe remoto instalado'}
            onClick={e => { e.stopPropagation(); setConfirmando({ tipo: 'equipo', equipo: eq }); }}>
            Wipe
          </button>
        </span>
        <ChevronRight size={16} className="ui-fila-ir" aria-hidden="true" />
      </div>
    );
  };

  const dispararEquipo = async (eq, confirmacion) => {
    await dispararWipe({ modo: 'equipo', equipo_id: eq.equipo_id, confirmacion });
    setConfirmando(null);
    showToast?.(`Wipe disparado para ${eq.marca_modelo || eq.numero_serie}.`, 'success');
    cargar();
  };

  const dispararEdificio = async (ed, confirmacion) => {
    const r = await dispararWipe({ modo: 'edificio', edificio_id: ed.id, confirmacion });
    setConfirmando(null);
    const sobrante = r.sinAgente?.length ? ` ${r.sinAgente.length} sin agente, no se tocaron.` : '';
    showToast?.(`Wipe disparado: ${r.disparados} equipo(s) de ${ed.nombre}.${sobrante}`, 'success');
    cargar();
  };

  if (noConfigurado) {
    return (
      <Pagina>
        <Migas items={[{ label: 'Botón Mágico', icono: <Zap size={13} /> }]} />
        <CabeceraFicha icono={Zap} titulo="Botón Mágico" subtitulo="Estado en vivo y wipe remoto de equipos." />
        <Seccion icono={AlertTriangle} titulo="Botón Mágico no configurado"
          ayuda="Este servidor todavía no tiene cargadas las credenciales del servicio de wipe remoto. Avisa al administrador del servidor." />
      </Pagina>
    );
  }

  const edificioElegido = edificios.find(e => e.id === parseInt(edificioWipe));
  const equiposDelEdificio = edificioElegido ? (equipos || []).filter(e => e.edificio_id === edificioElegido.id) : [];
  const conAgenteDelEdificio = equiposDelEdificio.filter(e => e.action1);

  return (
    <Pagina>
      <Migas items={[{ label: 'Botón Mágico', icono: <Zap size={13} /> }]} />
      <CabeceraFicha icono={Zap} titulo="Botón Mágico"
        subtitulo="Estado en vivo cruzado con el inventario por número de serie, y wipe remoto de equipos."
        acciones={<button className="btn btn-ghost btn-sm" onClick={cargar}><RefreshCw size={14} /> Actualizar</button>} />

      {error && <p className="form-error">{error}</p>}

      <TarjetasResumen items={[
        { key: 'total', icono: Laptop, etiqueta: 'Equipos', valor: equipos == null ? '…' : resumen.total },
        { key: 'online', icono: Wifi, etiqueta: 'En línea', valor: equipos == null ? '…' : resumen.online, tono: 'ok' },
        { key: 'offline', icono: WifiOff, etiqueta: 'Fuera de línea', valor: equipos == null ? '…' : resumen.offline, tono: 'rojo' },
        { key: 'sin', icono: CircleSlash, etiqueta: 'Sin agente instalado', valor: equipos == null ? '…' : resumen.sinAgente, tono: 'neutro',
          detalle: 'o con serie que no coincide', title: 'No se encontró en el servicio un equipo con este número de serie. Puede que de verdad no tenga agente, o que sí lo tenga pero con un dato distinto cargado — revisá "Detectados en el servicio sin coincidencia" para confirmar cuál es el caso.' },
      ]} />

      <Seccion icono={Laptop} titulo="Equipos con agente instalado" contador={equipos == null ? null : filtrados.length}
        ayuda="Solo se muestran los equipos que el servicio reporta con el agente instalado (en línea o fuera de línea) — son los únicos que de verdad se pueden wipear. El estado se consulta en vivo cada vez que entras o actualizas. El wipe formatea el equipo de forma remota e irreversible."
        acciones={<input className="form-input" style={{ maxWidth: 260 }} placeholder="Buscar por serie, modelo o responsable…" value={buscar} onChange={e => setBuscar(e.target.value)} />}>
        {equipos == null ? (
          <div className="skeleton-bar" style={{ height: 160, borderRadius: 12 }} />
        ) : filtrados.length === 0 ? (
          <p className="ui-ayuda">{buscar ? 'Nada coincide con la búsqueda.' : 'Ningún equipo del inventario coincide con un equipo con agente instalado en el servicio.'}</p>
        ) : gruposPorEdificio.length <= 1 ? (
          <div className="ui-lista">{filtrados.map(renderFilaEquipo)}</div>
        ) : (
          gruposPorEdificio.map(([nombre, items]) => (
            <div key={nombre} style={{ marginBottom: 18 }}>
              <h4 style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '0 0 8px', color: 'var(--text-muted)', fontSize: 13, textTransform: 'uppercase', letterSpacing: '.04em' }}>
                <Building2 size={13} /> {nombre}
              </h4>
              <div className="ui-lista">{items.map(renderFilaEquipo)}</div>
            </div>
          ))
        )}
      </Seccion>

      {sinCoincidencia.length > 0 && (
        <Seccion icono={AlertTriangle} titulo="Detectados en el servicio sin coincidencia en el inventario" contador={sinCoincidencia.length}
          ayuda="El servicio reporta estos equipos con el agente instalado, pero ninguno de los números de serie del inventario coincide con los suyos. Suele ser una diferencia de formato (guiones, espacios, o el inventario tiene cargado otro dato) — compará el 'Serie en el servicio' de acá contra el número de serie de ese equipo en Inventario y corregí el que esté mal.">
          <div className="table-wrapper">
            <table className="equip-table">
              <thead><tr><th>Nombre en el servicio</th><th>Serie en el servicio</th><th>Estado</th></tr></thead>
              <tbody>
                {sinCoincidencia.map((ep, i) => (
                  <tr key={i}>
                    <td>{ep.nombre || '—'}</td>
                    <td className="mono">{ep.serial || '—'}</td>
                    <td className="text-muted">{ep.status || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Seccion>
      )}

      {esGlobal && (
        <Seccion icono={Building2} titulo="Wipe por edificio"
          ayuda="Formatea todos los equipos con agente instalado de un edificio completo, sin tocar los demás edificios.">
          <div className="form-grid" style={{ marginBottom: 12 }}>
            <div className="form-group">
              <label className="form-label">Edificio</label>
              <select className="form-input" value={edificioWipe} onChange={e => setEdificioWipe(e.target.value)}>
                <option value="">Selecciona un edificio</option>
                {edificios.map(ed => <option key={ed.id} value={ed.id}>{ed.nombre}</option>)}
              </select>
            </div>
          </div>
          {edificioElegido && (
            <p className="ui-ayuda">
              {equiposDelEdificio.length} equipo(s) en {edificioElegido.nombre}, {conAgenteDelEdificio.length} con agente instalado.
            </p>
          )}
          <button className="btn btn-danger" disabled={!edificioElegido || conAgenteDelEdificio.length === 0}
            onClick={() => setConfirmando({ tipo: 'edificio', edificio: edificioElegido })}>
            Wipear {edificioElegido ? edificioElegido.nombre : 'edificio'}
          </button>
        </Seccion>
      )}

      <Seccion icono={History} titulo="Historial de wipes" contador={historial.length}>
        {historial.length === 0 ? <p className="ui-ayuda">Todavía no se disparó ningún wipe.</p> : (
          <div className="table-wrapper">
            <table className="equip-table">
              <thead><tr><th>Fecha</th><th>Equipo</th><th>Edificio</th><th>Por</th><th>Estado</th></tr></thead>
              <tbody>
                {historial.map(h => (
                  <tr key={h.id}>
                    <td className="text-muted">{fmtDate(h.created_at)}</td>
                    <td>{h.nombre_equipo || h.numero_serie}</td>
                    <td className="text-muted">{h.edificio_nombre}</td>
                    <td className="text-muted">{h.usuario_nombre}</td>
                    <td>
                      {h.estado === 'disparado'
                        ? <span className="badge badge-green">Disparado</span>
                        : <span className="badge badge-red" title={h.detalle_error}>Error</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Seccion>

      {confirmando?.tipo === 'equipo' && (
        <ConfirmarWipeModal
          titulo={`Wipe de ${confirmando.equipo.marca_modelo || confirmando.equipo.numero_serie}`}
          mensaje={`Se enviará el script de formateo remoto a este equipo (${confirmando.equipo.edificio_nombre}).`}
          textoEsperado={confirmando.equipo.numero_serie}
          onCancel={() => setConfirmando(null)}
          onConfirm={(valor) => dispararEquipo(confirmando.equipo, valor)}
        />
      )}
      {confirmando?.tipo === 'edificio' && (
        <ConfirmarWipeModal
          titulo={`Wipe de todo ${confirmando.edificio.nombre}`}
          mensaje={`Se enviará el script de formateo remoto a los ${conAgenteDelEdificio.length} equipo(s) de ${confirmando.edificio.nombre} que tienen el agente instalado. Los demás edificios no se tocan.`}
          textoEsperado={confirmando.edificio.nombre}
          onCancel={() => setConfirmando(null)}
          onConfirm={(valor) => dispararEdificio(confirmando.edificio, valor)}
        />
      )}

      {detalle && <DetalleEquipoModal eq={detalle} onClose={() => setDetalle(null)} />}
    </Pagina>
  );
}

// Nombres más legibles para los campos que devuelve el servicio en vivo
// (fields=*); lo que no esté acá se muestra tal cual vino.
const ETIQUETA_CAMPO = {
  OS: 'Sistema operativo', os: 'Sistema operativo', status: 'Estado',
  last_seen: 'Última conexión', missing_updates: 'Actualizaciones pendientes',
  vulnerabilities: 'Vulnerabilidades', installed_software: 'Software instalado',
  software: 'Software instalado', applications: 'Software instalado',
  ip_address: 'Dirección IP', ip: 'Dirección IP', domain: 'Dominio',
};
const etiquetaCampo = (k) => ETIQUETA_CAMPO[k] || k;

function valorLegible(v) {
  if (v == null || v === '') return '—';
  if (Array.isArray(v)) {
    if (v.length === 0) return 'Ninguno';
    return v.map(x => (typeof x === 'object' ? (x.name || x.title || JSON.stringify(x)) : String(x))).join(', ');
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Datos en vivo del equipo (lo que el rol dado de alta en el servicio puede
// ver): se muestra todo lo que llega, sin filtrar campo por campo, porque no
// sabemos de antemano qué nombre usa el servicio para "software instalado".
function DetalleEquipoModal({ eq, onClose }) {
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ep = eq.action1;
  const OCULTOS = new Set(['id', 'serial', 'name', 'device_name']);
  const campos = ep ? Object.entries(ep).filter(([k]) => !OCULTOS.has(k)) : [];

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth: 560, maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header">
          <h2>{eq.marca_modelo || eq.numero_serie || `Equipo #${eq.equipo_id}`}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="modal-body" style={{ overflowY: 'auto', gap: 12 }}>
          <p className="ui-ayuda" style={{ margin: 0 }}>
            {[eq.edificio_nombre, eq.numero_serie, eq.responsable].filter(Boolean).join(' · ')}
          </p>
          {!ep ? (
            <p className="ui-ayuda">Este equipo no tiene el agente de wipe remoto instalado — no hay datos en vivo para mostrar.</p>
          ) : campos.length === 0 ? (
            <p className="ui-ayuda">El servicio no devolvió más datos para este equipo.</p>
          ) : (
            <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, auto) 1fr', gap: '10px 16px', margin: 0 }}>
              {campos.map(([k, v]) => (
                <Fragment key={k}>
                  <dt style={{ color: 'var(--text-muted)', fontSize: 13 }}>{etiquetaCampo(k)}</dt>
                  <dd style={{ margin: 0, wordBreak: 'break-word' }}>{k === 'last_seen' && v ? fmtDate(v) : valorLegible(v)}</dd>
                </Fragment>
              ))}
            </dl>
          )}
        </div>
      </div>
    </div>
  );
}

// Confirmación por texto exacto (como borrar un repo en GitHub): el botón de
// wipe solo se habilita cuando lo escrito coincide con el número de serie o
// el nombre del edificio. El servidor vuelve a validar esta misma igualdad.
function ConfirmarWipeModal({ titulo, mensaje, textoEsperado, onConfirm, onCancel }) {
  const [valor, setValor] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const coincide = valor === textoEsperado;

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !enviando) onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enviando, onCancel]);

  const confirmar = async () => {
    setEnviando(true);
    setError('');
    try {
      await onConfirm(valor);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'No se pudo disparar el wipe.');
      setEnviando(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && !enviando && onCancel()}>
      <div className="modal-box" style={{ maxWidth: 460 }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={20} color="var(--neon-pink)" />
            <h2 style={{ margin: 0 }}>{titulo}</h2>
          </div>
          <button className="modal-close" onClick={onCancel} aria-label="Cerrar" disabled={enviando}>✕</button>
        </div>
        <div className="modal-body" style={{ gap: 16 }}>
          <p style={{ color: 'var(--text-muted)', margin: 0 }}>{mensaje}</p>
          <p className="form-error" style={{ margin: 0 }}>
            <b>Esta acción no se puede deshacer.</b> El equipo queda formateado de forma remota.
          </p>
          <div className="form-group">
            <label className="form-label">Para confirmar, escribe «{textoEsperado}»</label>
            <input className="form-input" value={valor} onChange={e => setValor(e.target.value)}
              autoFocus disabled={enviando} placeholder={textoEsperado} />
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-footer">
            <button className="btn btn-secondary" onClick={onCancel} disabled={enviando}>Cancelar</button>
            <button className="btn btn-danger" disabled={!coincide || enviando} onClick={confirmar}>
              {enviando ? 'Disparando…' : 'Wipe remoto'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
