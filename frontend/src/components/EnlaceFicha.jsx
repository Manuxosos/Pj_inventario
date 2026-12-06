import { useNavigate } from 'react-router-dom';
import { IdCard, AlertTriangle } from 'lucide-react';
import { codigoAgente } from '../agente';
import { ESTADO_CLASE, rutaFicha, fmtFecha } from '../fichaAgente';
import './EnlaceFicha.css';

const NOMBRE_ESTADO = { candidato: 'Candidato', tomado: 'En ingreso', activo: 'Activo', no_tomado: 'No tomado', baja: 'De baja' };

// Estado del ciclo de vida del agente (candidato, en ingreso, activo...)
export function EstadoAgente({ estado, nombre }) {
  if (!estado) return null;
  return <span className={`fa-estado ${ESTADO_CLASE[estado] || ''}`}>{nombre || NOMBRE_ESTADO[estado] || estado}</span>;
}

// Lleva a la ficha única del agente. `antes` se llama antes de navegar
// (por ejemplo, para cerrar el modal desde el que se abre).
export default function EnlaceFicha({ id, children, antes, titulo = 'Abrir la ficha del agente', boton = false }) {
  const navigate = useNavigate();
  if (id == null) return children ?? null;
  const abrir = (e) => {
    e.preventDefault();
    e.stopPropagation();
    antes?.();
    navigate(rutaFicha(id));
  };
  if (boton) {
    return (
      <button type="button" className="btn btn-secondary btn-sm" onClick={abrir} title={titulo}>
        <IdCard size={13} /> {children || 'Ficha del agente'}
      </button>
    );
  }
  return (
    <a href={rutaFicha(id)} className="fa-enlace" onClick={abrir} title={titulo}>
      {children || <><span className="sa-codigo">{codigoAgente(id)}</span> <IdCard size={12} /></>}
    </a>
  );
}

// Aviso de que el documento ya está registrado en otra persona
export function Antecedente({ a }) {
  return (
    <div className="fa-aviso fa-aviso-baja full-width">
      <AlertTriangle size={15} />
      <span>
        Ese documento ya está registrado: <EnlaceFicha id={a.id}>{a.codigo} {a.nombre_real || a.nombre}</EnlaceFicha> · <b>{a.estado_nombre}</b>
        {a.estado_fecha && <> desde el {fmtFecha(a.estado_fecha)}</>}{a.motivo_nombre && <> · {a.motivo_nombre}</>}
        {a.estado_usuario && <> · decidió {a.estado_usuario}</>}{a.edificio && <> · {a.edificio}</>}
        {a.estado_nota && <><br /><small>{a.estado_nota}</small></>}
      </span>
    </div>
  );
}
