import { useEffect, useState } from 'react';
import { Monitor, Globe2 } from 'lucide-react';
import EdificioIso from './EdificioIso';
import { getAgentesEdificios } from '../api';
import { desarmar } from '../animacion3d';
import './Entrada.css';
import AlertasRegistro from './AlertasRegistro';

// Primera pantalla después de entrar: los edificios en grande para elegir a
// cuál entrar. Al elegir, los demás se desarman, el elegido sube y se
// enciende, y recién ahí se entra al sistema (pantalla Hoy).
export default function Entrada({ nombre, onElegir, esSuperAdmin }) {
  const [edificios, setEdificios] = useState(null);
  const [elegido, setElegido] = useState(undefined); // undefined = nada; null = todos

  useEffect(() => {
    getAgentesEdificios().then(setEdificios).catch(() => setEdificios([]));
  }, []);

  const elegir = async (id) => {
    if (elegido !== undefined) return;
    setElegido(id);
    await desarmar('.entrada-ed:not(.elegido), .entrada-cab');
    setTimeout(() => onElegir(id), 900);
  };

  const nombreElegido = elegido === null ? 'Todos los edificios' : edificios?.find(e => e.id === elegido)?.nombre;

  return (
    <div className={`entrada ${elegido !== undefined ? 'entrando' : ''}`}>
      <div className="entrada-grilla" aria-hidden="true" />
      <header className="entrada-cab">
        <span className="entrada-marca"><Monitor size={20} /> OfficeTech</span>
        <h1>Hola{nombre ? `, ${nombre.split(' ')[0]}` : ''}. ¿A qué edificio entramos?</h1>
        <p>Elige uno para ver solo lo suyo, o entra a todos.</p>
      </header>
      <div className="entrada-alertas"><AlertasRegistro esSuperAdmin={esSuperAdmin} /></div>

      {edificios === null ? (
        <p className="entrada-cargando">Cargando edificios…</p>
      ) : (
        <div className="entrada-lista">
          {edificios.map((ed, i) => (
            <button key={ed.id} style={{ '--i': i }}
              className={`entrada-ed edificio-card ${elegido === ed.id ? 'elegido' : ''}`}
              onClick={() => elegir(ed.id)}>
              <span className="entrada-base" aria-hidden="true" />
              <EdificioIso nombre={ed.nombre} pisos={ed.pisos.length || 1} size={190} activo={elegido === ed.id} />
              <b>{ed.nombre}</b>
              <small>{ed.agentes} agentes · {ed.pisos.length} {ed.pisos.length === 1 ? 'piso' : 'pisos'}</small>
            </button>
          ))}
          <button style={{ '--i': edificios.length }}
            className={`entrada-ed entrada-todos edificio-card ${elegido === null ? 'elegido' : ''}`}
            onClick={() => elegir(null)}>
            <span className="entrada-base" aria-hidden="true" />
            <span className="entrada-ciudad">
              {edificios.slice(0, 3).map(ed => <EdificioIso key={ed.id} nombre={ed.nombre} pisos={ed.pisos.length || 1} size={80} />)}
              {edificios.length === 0 && <Globe2 size={60} />}
            </span>
            <b>Todos los edificios</b>
            <small>Vista general</small>
          </button>
        </div>
      )}

      {elegido !== undefined && (
        <div className="entrada-hud" role="status">
          <span>ENTRANDO A</span>
          <b>{nombreElegido}</b>
          <i />
        </div>
      )}
    </div>
  );
}
