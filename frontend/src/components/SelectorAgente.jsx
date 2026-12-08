import { useState, useMemo } from 'react';
import { Search, User, Laptop, UserPlus, X } from 'lucide-react';
import { registrarAgente } from '../api';
import { codigoAgente } from '../agente';
import { slug } from './procedimiento';
import EnlaceFicha, { EstadoAgente } from './EnlaceFicha';
import './SelectorAgente.css';

// Elegir un agente por su ID único. Se busca por nombre, nombre interno, ID
// de agente o por un equipo que tenga (ID de activo / serie): el resultado
// siempre es el AGENTE, nunca el equipo. Los equipos cuyo responsable no está
// registrado se ofrecen para registrar a esa persona como agente.
export default function SelectorAgente({ agentes, equipos, agente, onElegir, onRegistrado, placeholder, autoFocus }) {
  const [q, setQ] = useState('');
  const [registrando, setRegistrando] = useState(null);
  const [error, setError] = useState('');

  const porId = useMemo(() => new Map(agentes.map(a => [a.id, a])), [agentes]);

  const { encontrados, sinRegistro } = useMemo(() => {
    const s = slug(q.trim());
    if (s.length < 2) return { encontrados: [], sinRegistro: [] };
    const res = new Map();
    for (const a of agentes) {
      // El ID de agente solo se busca escribiendo "AG" (así "012" no se confunde con un ID de activo)
      const porCodigo = Number(/^ag[-\s]?(\d+)$/.exec(s)?.[1]) === a.id;
      if (porCodigo || slug(`${a.nombre} ${a.nombre_interno}`).includes(s)) res.set(a.id, { a, equipo: null });
    }
    const sueltos = new Map();
    for (const e of equipos) {
      const enEquipo = slug(`${e.id_activo} ${e.numero_serie}`).includes(s);
      const enResp = slug(e.responsable).includes(s);
      if (!enEquipo && !enResp) continue;
      if (e.persona_id && porId.has(e.persona_id)) {
        if (enEquipo) res.set(e.persona_id, { a: porId.get(e.persona_id), equipo: e });
      } else if (e.responsable?.trim()) {
        const k = slug(e.responsable.trim());
        if (!sueltos.has(k)) sueltos.set(k, { texto: e.responsable.trim(), equipos: [] });
        sueltos.get(k).equipos.push(e);
      }
    }
    return { encontrados: [...res.values()].slice(0, 8), sinRegistro: [...sueltos.values()].slice(0, 4) };
  }, [q, agentes, equipos, porId]);

  const registrar = async (texto, nombre) => {
    setRegistrando(texto || nombre); setError('');
    try {
      const nuevo = await registrarAgente(texto, nombre);
      setQ('');
      await onRegistrado?.(nuevo);
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo registrar el agente');
    } finally { setRegistrando(null); }
  };

  if (agente) {
    return (
      <div className="sa-elegido">
        <EnlaceFicha id={agente.id} />
        <b>{agente.nombre}</b>
        {agente.estado && agente.estado !== 'activo' && <EstadoAgente estado={agente.estado} />}
        {agente.area && <small>{agente.area}</small>}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onElegir(null)}><X size={13} /> Cambiar</button>
      </div>
    );
  }

  const nada = q.trim().length >= 2 && !encontrados.length && !sinRegistro.length;
  return (
    <div className="sa">
      <label className="sa-buscar"><Search size={14} />
        <input autoFocus={autoFocus} className="form-input" value={q} onChange={e => setQ(e.target.value)}
          placeholder={placeholder || 'Nombre, AG-0000 o ID de un equipo suyo'} />
      </label>
      {encontrados.length > 0 && (
        <ul className="sa-lista">
          {encontrados.map(({ a, equipo }) => (
            <li key={a.id}>
              <button type="button" onClick={() => { onElegir(a, equipo); setQ(''); }}>
                <span className="sa-codigo">{codigoAgente(a.id)}</span>
                <User size={13} /> <b>{a.nombre}</b>
                <small>{[a.area, a.nombre_interno].filter(Boolean).join(' · ')}</small>
                {a.estado && a.estado !== 'activo' && <EstadoAgente estado={a.estado} />}
                {equipo && <span className="sa-tiene"><Laptop size={12} /> tiene {equipo.id_activo || equipo.numero_serie}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {sinRegistro.length > 0 && onRegistrado && (
        <div className="sa-sin">
          <span className="sa-sin-tit">Responsables del inventario sin ID de agente</span>
          {sinRegistro.map(x => (
            <div key={x.texto} className="sa-sin-fila">
              <span><b>{x.texto}</b><small><Laptop size={11} /> {x.equipos.map(e => e.id_activo || e.numero_serie).join(', ')}</small></span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!!registrando} onClick={() => registrar(x.texto)}>
                <UserPlus size={13} /> {registrando === x.texto ? 'Registrando…' : 'Darle ID de agente'}
              </button>
            </div>
          ))}
        </div>
      )}
      {nada && (
        <div className="sa-sin-fila sa-nuevo">
          <span>Nadie se llama así.</span>
          {onRegistrado && (
            <button type="button" className="btn btn-secondary btn-sm" disabled={!!registrando} onClick={() => registrar('', q.trim())}>
              <UserPlus size={13} /> Registrar «{q.trim()}» como agente nuevo
            </button>
          )}
        </div>
      )}
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}
