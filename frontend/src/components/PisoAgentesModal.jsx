import { useNavigate } from 'react-router-dom';
import { Users, User } from 'lucide-react';
import { resolverAgente } from '../api';
import { rutaFicha } from '../fichaAgente';
import './PisoAgentesModal.css';

export default function PisoAgentesModal({ piso, agentes, onClose }) {
  const navigate = useNavigate();
  // Cada nombre lleva a la ficha del agente (si está en el registro)
  const abrir = async (nombre) => {
    try {
      const { id } = await resolverAgente(nombre);
      if (id) { onClose(); navigate(rutaFicha(id)); }
    } catch { /* sin ficha: no hace nada */ }
  };
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box piso-agentes-box">
        <div className="modal-header">
          <div>
            <h2>Agentes — {piso}</h2>
            <p className="piso-agentes-sub"><Users size={13} /> {agentes.length} {agentes.length === 1 ? 'agente' : 'agentes'}</p>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>

        <div className="modal-body">
          {agentes.length === 0 ? (
            <p className="piso-agentes-empty">No hay agentes o responsables registrados en este piso.</p>
          ) : (
            <ul className="piso-agentes-list">
              {agentes.map((nombre, i) => (
                <li key={i} className="piso-agentes-item" role="button" tabIndex={0} style={{ cursor: 'pointer' }} title="Abrir ficha del agente"
                  onClick={() => abrir(nombre)} onKeyDown={e => e.key === 'Enter' && abrir(nombre)}>
                  <User size={14} />
                  <span>{nombre}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
