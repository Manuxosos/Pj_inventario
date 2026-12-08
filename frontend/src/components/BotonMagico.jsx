import { useState, useEffect, useMemo } from 'react';
import { Zap, Wifi, WifiOff, CircleSlash, Building2, Laptop, History, AlertTriangle, RefreshCw } from 'lucide-react';
import { getBotonMagicoEstado, getBotonMagicoHistorial, dispararWipe } from '../api';
import { Pagina, Migas, CabeceraFicha, TarjetasResumen, Seccion, FilaFicha, Indicador } from './ui';
import { fmtDate } from './Dashboard';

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

  const cargar = () => {
    setError('');
    getBotonMagicoEstado().then(d => { setEquipos(d); setNoConfigurado(false); })
      .catch(e => {
        if (e?.response?.status === 503) setNoConfigurado(true);
        else setError(e?.response?.data?.error || 'No se pudo cargar el estado de Action1.');
        setEquipos([]);
      });
    getBotonMagicoHistorial().then(setHistorial).catch(() => {});
  };
  useEffect(cargar, [edificioSel]);

  const filtrados = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    if (!t) return equipos || [];
    return (equipos || []).filter(eq =>
      [eq.marca_modelo, eq.numero_serie, eq.id_activo, eq.responsable, eq.edificio_nombre]
        .filter(Boolean).some(v => String(v).toLowerCase().includes(t)));
  }, [equipos, buscar]);

  const resumen = useMemo(() => {
    const lista = equipos || [];
    const conAgente = lista.filter(e => e.action1);
    const online = conAgente.filter(e => /online/i.test(e.action1.status || '')).length;
    return { total: lista.length, online, offline: conAgente.length - online, sinAgente: lista.length - conAgente.length };
  }, [equipos]);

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
        <CabeceraFicha icono={Zap} titulo="Botón Mágico" subtitulo="Estado en vivo de Action1 y wipe remoto de equipos." />
        <Seccion icono={AlertTriangle} titulo="Action1 no configurado"
          ayuda="Este servidor no tiene las credenciales de Action1 cargadas (ACTION1_CLIENT_ID, ACTION1_CLIENT_SECRET, ACTION1_ORG_ID, ACTION1_WIPE_SCRIPT_ID). Avisa al administrador del servidor." />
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
        subtitulo="Estado en vivo de Action1, cruzado con el inventario por número de serie, y wipe remoto de equipos."
        acciones={<button className="btn btn-ghost btn-sm" onClick={cargar}><RefreshCw size={14} /> Actualizar</button>} />

      {error && <p className="form-error">{error}</p>}

      <TarjetasResumen items={[
        { key: 'total', icono: Laptop, etiqueta: 'Equipos', valor: equipos == null ? '…' : resumen.total },
        { key: 'online', icono: Wifi, etiqueta: 'En línea', valor: equipos == null ? '…' : resumen.online, tono: 'ok' },
        { key: 'offline', icono: WifiOff, etiqueta: 'Fuera de línea', valor: equipos == null ? '…' : resumen.offline, tono: 'rojo' },
        { key: 'sin', icono: CircleSlash, etiqueta: 'Sin agente Action1', valor: equipos == null ? '…' : resumen.sinAgente, tono: 'neutro' },
      ]} />

      <Seccion icono={Laptop} titulo="Equipos" contador={equipos == null ? null : filtrados.length}
        ayuda="El estado se consulta en vivo a Action1 cada vez que entras o actualizas. El wipe formatea el equipo de forma remota e irreversible."
        acciones={<input className="form-input" style={{ maxWidth: 260 }} placeholder="Buscar por serie, modelo o responsable…" value={buscar} onChange={e => setBuscar(e.target.value)} />}>
        {equipos == null ? (
          <div className="skeleton-bar" style={{ height: 160, borderRadius: 12 }} />
        ) : filtrados.length === 0 ? (
          <p className="ui-ayuda">{buscar ? 'Nada coincide con la búsqueda.' : 'No hay equipos para mostrar.'}</p>
        ) : (
          <div className="ui-lista">
            {filtrados.map(eq => {
              const ep = eq.action1;
              const online = ep && /online/i.test(ep.status || '');
              return (
                <FilaFicha key={eq.equipo_id} icono={<Laptop size={16} />}
                  titulo={eq.marca_modelo || eq.numero_serie || `Equipo #${eq.equipo_id}`}
                  codigo={eq.id_activo}
                  detalle={[eq.edificio_nombre, eq.numero_serie, eq.responsable].filter(Boolean).join(' · ')}
                  estado={ep ? (
                    <Indicador tono={online ? 'ok' : 'rojo'} title={ep.last_seen ? `Última conexión: ${fmtDate(ep.last_seen)}` : ''}>
                      {online ? <Wifi size={12} /> : <WifiOff size={12} />} {ep.status || 'Desconocido'}
                    </Indicador>
                  ) : (
                    <Indicador tono="neutro"><CircleSlash size={12} /> Sin agente</Indicador>
                  )}>
                  <button className="btn btn-danger btn-sm" disabled={!ep}
                    title={ep ? 'Formatear este equipo de forma remota' : 'Este equipo no tiene agente de Action1 instalado'}
                    onClick={() => setConfirmando({ tipo: 'equipo', equipo: eq })}>
                    Wipe
                  </button>
                </FilaFicha>
              );
            })}
          </div>
        )}
      </Seccion>

      {esGlobal && (
        <Seccion icono={Building2} titulo="Wipe por edificio"
          ayuda="Formatea todos los equipos con agente de Action1 de un edificio completo, sin tocar los demás edificios.">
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
              {equiposDelEdificio.length} equipo(s) en {edificioElegido.nombre}, {conAgenteDelEdificio.length} con agente de Action1 instalado.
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
          mensaje={`Se enviará el script de formateo remoto a los ${conAgenteDelEdificio.length} equipo(s) de ${confirmando.edificio.nombre} que tienen agente de Action1 instalado. Los demás edificios no se tocan.`}
          textoEsperado={confirmando.edificio.nombre}
          onCancel={() => setConfirmando(null)}
          onConfirm={(valor) => dispararEdificio(confirmando.edificio, valor)}
        />
      )}
    </Pagina>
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
