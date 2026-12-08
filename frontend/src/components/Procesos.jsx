import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { FileText, Route as RouteIcon } from 'lucide-react';
import ProcedimientoVisor from './ProcedimientoVisor';
import { parseProcedimiento } from './procedimiento';
import { getSeguridadProcedimientos } from '../api';

// Lista maestro-detalle de procedimientos: a la izquierda cada proceso, a la
// derecha su visor (texto + flujo + escena 3D). `inicial` abre uno directo,
// por ejemplo cuando se llega desde la guía de un foco en la pantalla Hoy.
export function ListaProcedimientos({ procedimientos, inicial = null }) {
  const [elegido, setElegido] = useState(inicial);
  const actual = procedimientos.find(p => p.id === elegido) || procedimientos[0];
  if (!actual) return <p className="pv-vacio">Todavía no hay procedimientos.</p>;
  return (
    <div className="seguridad-proc">
      <nav className="seguridad-proc-menu" aria-label="Procedimientos">
        {procedimientos.map(p => {
          const { nodos } = parseProcedimiento(p.contenido);
          const decisiones = nodos.filter(n => n.tipo === 'decision').length;
          return (
            <button key={p.id} className={`card seguridad-proc-op ${p.id === actual.id ? 'activo' : ''}`}
              aria-current={p.id === actual.id ? 'true' : undefined} onClick={() => setElegido(p.id)}>
              <FileText size={16} />
              <b>{p.titulo.replace(/^Procedimiento:\s*/i, '')}</b>
              <small>{nodos.length} pasos{decisiones ? ` · ${decisiones} decisión${decisiones > 1 ? 'es' : ''}` : ''}</small>
            </button>
          );
        })}
      </nav>
      <ProcedimientoVisor key={actual.id} procedimiento={actual} />
    </div>
  );
}

// Página "Procesos": la biblioteca de cómo se hace cada cosa.
export default function Procesos() {
  const location = useLocation();
  const [procedimientos, setProcedimientos] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getSeguridadProcedimientos().then(setProcedimientos).catch(() => setError('No se pudieron cargar los procesos.'));
  }, []);

  return (
    <div className="procesos-pagina">
      <header className="section-header" style={{ marginBottom: 16 }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}><RouteIcon size={20} /> Procesos</h2>
        <p style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 13 }}>Cómo se hace cada cosa, paso a paso.</p>
      </header>
      {error && <p className="pv-vacio">{error}</p>}
      {!error && !procedimientos && <p className="pv-vacio">Cargando…</p>}
      {procedimientos && <ListaProcedimientos procedimientos={procedimientos} inicial={location.state?.proc ?? null} />}
    </div>
  );
}
