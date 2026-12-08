import { useState, useEffect } from 'react';
import { History, Laptop } from 'lucide-react';
import { getHistorialCompleto, getHistorialRango } from '../api';
import { CAMPO_ICON } from '../semantica';
import { FilaFicha } from './ui';
import { FeedCambio, fmtDate } from './Dashboard';

function hoyISO() {
  return new Date().toISOString().slice(0, 10);
}

// Se abre desde "Actividad reciente" en Reportes: el feed de ahí solo
// muestra los últimos 15 cambios; acá se puede elegir cualquier rango de
// fechas desde que exista registro, sin ese límite.
export default function HistorialCompletoModal({ onClose, onOpenEquipo }) {
  const [rango, setRango] = useState(null); // { desde } más antiguo disponible
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState(hoyISO());
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getHistorialRango().then(r => {
      const minimo = r.desde ? r.desde.slice(0, 10) : hoyISO();
      setRango(r);
      setDesde(minimo);
    });
  }, []);

  const buscar = (d, h) => {
    setLoading(true);
    getHistorialCompleto(d, h).then(rows => { setItems(rows); setLoading(false); });
  };

  useEffect(() => {
    if (desde) buscar(desde, hasta);
  }, [desde, hasta]);

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth: 680, maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header">
          <h2><History size={18} style={{ verticalAlign: 'middle', marginRight: 6 }} />Historial completo</h2>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="modal-body" style={{ overflowY: 'auto' }}>
          <div className="form-grid" style={{ marginBottom: 16 }}>
            <div className="form-group">
              <label className="form-label">Desde</label>
              <input type="date" className="form-input" value={desde}
                min={rango?.desde ? rango.desde.slice(0, 10) : undefined} max={hasta}
                onChange={e => setDesde(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">Hasta</label>
              <input type="date" className="form-input" value={hasta}
                min={desde} max={hoyISO()}
                onChange={e => setHasta(e.target.value)} />
            </div>
          </div>

          {loading ? (
            <p className="ui-ayuda">Buscando...</p>
          ) : items.length === 0 ? (
            <p className="ui-ayuda">Sin cambios registrados en ese rango.</p>
          ) : (
            <div className="ui-lista dash-actividad">
              {items.map(h => {
                const Icono = CAMPO_ICON[h.campo] || Laptop;
                return (
                  <FilaFicha key={h.id} onClick={() => { onOpenEquipo?.(h.equipo_id); onClose(); }} icono={<Icono size={16} />}
                    titulo={h.equipo_modelo || `Equipo #${h.equipo_id}`}
                    detalle={[fmtDate(h.created_at), h.equipo_piso, `por ${h.usuario_nombre}`, h.nota && `“${h.nota}”`].filter(Boolean).join(' · ')}>
                    <FeedCambio h={h} />
                  </FilaFicha>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
