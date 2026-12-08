import { useState, useEffect } from 'react';
import { X, Laptop, Eye, Pencil } from 'lucide-react';
import { EstadoBadge } from './Etiquetas';
import { getEquipos, resolverAgente } from '../api';
import EnlaceFicha from './EnlaceFicha';
import { codigoAgente } from '../agente';
import { colorAgente } from '../agenteColor';
import './AgenteInfoModal.css';

function iniciales(nombre) {
  return nombre.trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
}


export default function AgenteInfoModal({ nombre, piso, mesa, onClose, onOpenEquipo, onEditEquipo }) {
  const [equipos, setEquipos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [personaId, setPersonaId] = useState(null);

  useEffect(() => {
    getEquipos({ responsable: nombre }).then(d => { setEquipos(d); setLoading(false); });
    // La persona del registro: lleva a su ficha única (datos, ciclo, RRHH...)
    resolverAgente(nombre).then(r => setPersonaId(r.id)).catch(() => {});
  }, [nombre]);

  const color = colorAgente();

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box agente-info-box">
        <div className="modal-header">
          <div className="agente-info-encabezado">
            <span className="agente-info-avatar" style={{ background: color, boxShadow: `0 0 10px ${color}66` }}>
              {iniciales(nombre)}
            </span>
            <div>
              <h2>{nombre}</h2>
              <p className="agente-info-sub">{personaId && <span className="sa-codigo">{codigoAgente(personaId)}</span>} {piso} · Mesa {mesa}</p>
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar"><X size={18} /></button>
        </div>

        <div className="modal-body">
          {personaId ? (
            <p style={{ margin: '0 0 12px' }}>
              <EnlaceFicha id={personaId} boton antes={onClose}>Abrir ficha completa (identidad, ingreso, RRHH, sistemas)</EnlaceFicha>
            </p>
          ) : (
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: '0 0 12px' }}>Este nombre del inventario todavía no está enlazado a una persona del registro.</p>
          )}
          <h3 className="section-title">Equipos asignados</h3>
          {loading ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Cargando...</p>
          ) : equipos.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No tiene equipos asignados.</p>
          ) : (
            <div className="agente-info-equipos">
              {equipos.map(eq => (
                <div key={eq.id} className="agente-info-equipo">
                  <Laptop size={16} className="agente-info-equipo-icon" />
                  <div className="agente-info-equipo-datos">
                    <span className="agente-info-equipo-modelo">{eq.marca_modelo || 'Sin modelo'}</span>
                    <span className="agente-info-equipo-serie">NS: {eq.numero_serie || '—'} · ID: {eq.id_activo || '—'}</span>
                  </div>
                  {eq.estado && (
                    <EstadoBadge estado={eq.estado} />
                  )}
                  <div className="agente-info-equipo-acciones">
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => { onOpenEquipo?.(eq.id); onClose(); }}
                      title="Ver detalle"
                    >
                      <Eye size={14} />
                    </button>
                    {onEditEquipo && (
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => { onEditEquipo(eq.id); onClose(); }}
                        title="Editar"
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
