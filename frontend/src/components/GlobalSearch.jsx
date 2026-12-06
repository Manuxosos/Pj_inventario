import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Laptop, User, CheckSquare, X } from 'lucide-react';
import { getEquipos, getFichas, getTareas } from '../api';
import { EstadoAgente } from './EnlaceFicha';
import { rutaFicha } from '../fichaAgente';
import './GlobalSearch.css';

export default function GlobalSearch({ onClose, onOpenEquipo, onGoToTab }) {
  const [query, setQuery] = useState('');
  const [equiposRes, setEquiposRes] = useState([]);
  const [agentesRes, setAgentesRes] = useState([]);
  const navigate = useNavigate();
  const [tareasTodos, setTareasTodos] = useState([]);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
    getTareas().then(setTareasTodos);
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!query.trim()) return;
    const t = setTimeout(() => {
      getEquipos({ search: query.trim() }).then(d => setEquiposRes(d.slice(0, 6)));
      // Agentes del registro (nombre, nombre real, nombre interno, AG-0000)
      getFichas({ q: query.trim() }).then(d => setAgentesRes(d.personas.slice(0, 6))).catch(() => setAgentesRes([]));
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  const q = query.trim().toLowerCase();
  const tareasRes = q
    ? tareasTodos.filter(t =>
        t.titulo.toLowerCase().includes(q) ||
        (t.asignado_nombre || '').toLowerCase().includes(q)
      ).slice(0, 6)
    : [];

  const sinResultados = q && equiposRes.length === 0 && agentesRes.length === 0 && tareasRes.length === 0;

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box global-search-box">
        <div className="global-search-input-wrap">
          <Search size={16} className="global-search-icon" />
          <input
            ref={inputRef}
            className="global-search-input"
            placeholder="Buscar equipos, agentes o tareas..."
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <button className="modal-close" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>

        <div className="global-search-body">
          {!q ? (
            <p className="global-search-hint">Escribe para buscar en todo el sistema.</p>
          ) : sinResultados ? (
            <p className="global-search-hint">Sin resultados para "{query}".</p>
          ) : (
            <>
              {equiposRes.length > 0 && (
                <div className="global-search-grupo">
                  <span className="global-search-grupo-titulo">Equipos</span>
                  {equiposRes.map(eq => (
                    <div key={eq.id} className="global-search-item"
                      onClick={() => { onOpenEquipo(eq.id); onClose(); }}>
                      <Laptop size={14} className="global-search-item-icon" />
                      <span className="global-search-item-texto">
                        {eq.marca_modelo || 'Sin modelo'} <span className="global-search-item-sub">· {eq.id_activo || eq.numero_serie || '—'} · {eq.piso || 'Sin piso'}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {agentesRes.length > 0 && (
                <div className="global-search-grupo">
                  <span className="global-search-grupo-titulo">Agentes</span>
                  {agentesRes.map(a => (
                    <div key={a.id} className="global-search-item"
                      onClick={() => { navigate(rutaFicha(a.id)); onClose(); }}>
                      <User size={14} className="global-search-item-icon" />
                      <span className="global-search-item-texto">
                        <span className="sa-codigo">{a.codigo}</span> {a.nombre}{' '}
                        <span className="global-search-item-sub">· {[a.edificio, a.piso, a.area].filter(Boolean).join(' · ') || 'Sin ubicación'}</span>{' '}
                        {a.estado !== 'activo' && <EstadoAgente estado={a.estado} />}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {tareasRes.length > 0 && (
                <div className="global-search-grupo">
                  <span className="global-search-grupo-titulo">Tareas</span>
                  {tareasRes.map(t => (
                    <div key={t.id} className="global-search-item"
                      onClick={() => { onGoToTab('tareas'); onClose(); }}>
                      <CheckSquare size={14} className="global-search-item-icon" />
                      <span className="global-search-item-texto">
                        {t.titulo} <span className="global-search-item-sub">· {t.estado}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
