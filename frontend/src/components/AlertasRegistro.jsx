import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { getAlertasRegistro } from '../api';
import './AlertasRegistro.css';
import { itemsAlertas } from '../alertasRegistro';

export default function AlertasRegistro({ esSuperAdmin, refresh }) {
  const [a, setA] = useState(null);
  const navigate = useNavigate();
  useEffect(() => { getAlertasRegistro().then(setA).catch(() => setA(null)); }, [refresh]);
  const items = itemsAlertas(a);
  if (!items.length) return null;
  return (
    <section className="ar" aria-label="Datos por corregir">
      {items.map(x => (
        <div key={x.key} className={`ar-item card ar-${x.tono}`}>
          <AlertTriangle size={18} />
          <span className="ar-txt"><b>{x.titulo}</b><small>{x.detalle}</small></span>
          {esSuperAdmin
            ? <button className="btn btn-secondary btn-sm" onClick={() => navigate(`/correos?revisor=${x.sec}`)}>Corregir <ChevronRight size={13} /></button>
            : <small className="ar-quien">Lo corrige el IT del edificio o el equipo de Correos (gerente o gestores)</small>}
        </div>
      ))}
    </section>
  );
}
