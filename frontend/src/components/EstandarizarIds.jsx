import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Hash, CheckCircle2, AlertTriangle } from 'lucide-react';
import { getEstandarizarIds, aplicarEstandarizarIds } from '../api';
import './EstandarizarIds.css';

// Estandarizar IDs de activo: SIGLA-TIPO-NNNN. Muestra las siglas de cada
// edificio, el tipo deducido por modelo (corregible) y aplica la
// renumeración. El ID anterior queda guardado y se puede seguir buscando.
export default function EstandarizarIds({ onClose, onHecho }) {
  const [d, setD] = useState(null);
  const [tipos, setTipos] = useState({});
  const [aplicando, setAplicando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getEstandarizarIds().then(r => { setD(r); setTipos(Object.fromEntries(r.modelos.map(m => [m.modelo, m.tipo]))); })
      .catch(() => setError('No se pudo cargar la vista previa'));
  }, []);

  const aplicar = async () => {
    if (!confirm(`Se van a renumerar ${d.pendientes} equipos. El ID anterior queda guardado y se sigue pudiendo buscar. Hay que reetiquetar los equipos. ¿Continuar?`)) return;
    setAplicando(true); setError('');
    try { const r = await aplicarEstandarizarIds(tipos); onHecho(r.renumerados); }
    catch (e) { setError(e.response?.data?.error || 'No se pudo aplicar'); setAplicando(false); }
  };

  return createPortal(
    <div className="modal-overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth: 820 }} role="dialog" aria-label="Estandarizar IDs de activo">
        <div className="modal-header">
          <h2><Hash size={18} /> Estandarizar IDs de activo</h2>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar"><X size={18} /></button>
        </div>
        <div className="modal-body ei-body">
          {!d ? <p className="text-muted">{error || 'Cargando…'}</p> : (
            <>
              <div className="ei-formato">
                <span className="ei-id">JAP-LAP-0012</span>
                <span><b>Sigla del edificio</b> · <b>tipo de dispositivo</b> · <b>correlativo</b> por edificio y tipo. Lo asigna el sistema al registrar, al cambiar el tipo o al trasladar a otro edificio.</span>
              </div>

              <section>
                <h3>Siglas de los edificios</h3>
                <div className="ei-siglas">
                  {d.edificios.map(e => <span key={e.id} className="ei-sigla"><b>{e.sigla}</b> {e.nombre}</span>)}
                </div>
              </section>

              {d.pendientes === 0 ? (
                <p className="ei-ok"><CheckCircle2 size={16} /> Los {d.total} equipos ya tienen su ID estándar.</p>
              ) : (
                <>
                  <section>
                    <h3>Tipo de dispositivo por modelo <small>revisa que esté bien antes de aplicar</small></h3>
                    <div className="ei-modelos">
                      {d.modelos.map(m => (
                        <label key={m.modelo} className="ei-modelo">
                          <span><b>{m.modelo}</b><small>{m.equipos} {m.equipos === 1 ? 'equipo' : 'equipos'}</small></span>
                          <select className="form-input" value={tipos[m.modelo]} onChange={e => setTipos({ ...tipos, [m.modelo]: e.target.value })}>
                            {Object.entries(d.tipos).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                  </section>
                  <p className="ei-aviso"><AlertTriangle size={15} /> Cambian de ID <b>{d.pendientes}</b> de {d.total} equipos. El ID anterior queda guardado en cada equipo (y en su historial) y se puede seguir buscando por él. Hay que reetiquetar físicamente.</p>
                </>
              )}
              {error && <p className="form-error">{error}</p>}
            </>
          )}
        </div>
        {d && d.pendientes > 0 && (
          <div className="modal-footer ei-pie">
            <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
            <button className="btn btn-primary" disabled={aplicando} onClick={aplicar}>
              <Hash size={14} /> {aplicando ? 'Renumerando…' : `Renumerar ${d.pendientes} equipos`}
            </button>
          </div>
        )}
      </div>
    </div>, document.body);
}
