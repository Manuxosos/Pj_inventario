import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Laptop, User, CheckSquare, X, Ticket } from 'lucide-react';
import { buscarTodo, getTareas } from '../api';
import './GlobalSearch.css';

export default function GlobalSearch({ onClose, onOpenEquipo, onGoToTab }) {
  const [query, setQuery] = useState('');
  const [resultados, setResultados] = useState([]);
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
      // Búsqueda universal: cédula, nombre, AG-0000, correo, ID de activo,
      // serie o #ticket. Cada resultado lleva a su ficha dentro del recorrido.
      buscarTodo(query.trim()).then(setResultados).catch(() => setResultados([]));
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

  const agentesRes = resultados.filter(r => r.tipo === 'agente');
  const equiposRes = resultados.filter(r => r.tipo === 'equipo');
  const ticketsRes = resultados.filter(r => r.tipo === 'ticket');
  const ir = (r) => {
    if (r.tipo === 'equipo') onOpenEquipo(r.id, r.ruta);
    else if (r.tipo === 'ticket') navigate('/tickets', { state: { ticket: r.id } });
    else navigate(r.ruta);
    onClose();
  };
  const sinResultados = q && resultados.length === 0 && tareasRes.length === 0;

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box global-search-box">
        <div className="global-search-input-wrap">
          <Search size={16} className="global-search-icon" />
          <input
            ref={inputRef}
            className="global-search-input"
            placeholder="Cédula, nombre, AG-0000, correo, ID de activo, serie o #ticket…"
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
              {[['Agentes', agentesRes, User], ['Equipos', equiposRes, Laptop], ['Tickets', ticketsRes, Ticket]].map(([titulo, lista, Icono]) => lista.length > 0 && (
                <div key={titulo} className="global-search-grupo">
                  <span className="global-search-grupo-titulo">{titulo}</span>
                  {lista.map(r => (
                    <div key={`${r.tipo}-${r.id}`} className="global-search-item" role="button" tabIndex={0}
                      onClick={() => ir(r)} onKeyDown={e => e.key === 'Enter' && ir(r)}>
                      <Icono size={14} className="global-search-item-icon" />
                      <span className="global-search-item-texto">
                        {r.codigo && <span className="sa-codigo">{r.codigo}</span>} {r.titulo}{' '}
                        <span className="global-search-item-sub">· {r.detalle || '—'}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ))}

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
