// Ticket de credenciales (se abre solo al crear un agente): el encargado de
// credenciales carga los accesos de CRM, CROCO y VOISO. Cada sistema se ve
// como una tarjeta con su estado; con los tres activos el ticket se cierra
// solo y Telegram avisa cuánto se tardó.
//
// Los campos de cada sistema (Usuario, Contraseña y lo propio de cada uno)
// salen de SISTEMAS / CAMPOS_PERFIL del servidor (catalogosAgente.js) y se
// dibujan con <CamposPerfil>, el mismo que usa la ficha del agente. La
// contraseña se guarda cifrada y nunca vuelve en las listas: solo con «Ver»,
// que queda registrado.
import { useState, useEffect, useRef } from 'react';
import { KeyRound, CheckCircle2, Clock, User, MapPin, Save, Mail, Copy, Eye, EyeOff, Lock, Pencil, X } from 'lucide-react';
import { cargarCredenciales, verClaveCredencial } from '../../api';
import { Seccion, Indicador, Progreso } from '../ui';
import { errorDe, fmtFechaHora, AVISO_CLAVE, limpiarPerfil } from './comun';
import './tickets.css';

const SEGUNDOS_VISIBLE = 20;

// Campo de contraseña: oculta mientras se escribe, con ojo para mostrarla
function EntradaClave({ valor, onCambiar, max, placeholder, autoFocus }) {
  const [ver, setVer] = useState(false);
  return (
    <span className="cp-clave">
      <input className="form-input" type={ver ? 'text' : 'password'} value={valor} maxLength={max} placeholder={placeholder}
        autoComplete="new-password" autoFocus={autoFocus} onChange={e => onCambiar(e.target.value)} />
      <button type="button" className="btn btn-ghost btn-sm" title={ver ? 'Ocultar' : 'Mostrar'} aria-label={ver ? 'Ocultar contraseña' : 'Mostrar contraseña'}
        onClick={() => setVer(v => !v)}>
        {ver ? <EyeOff size={14} /> : <Eye size={14} />}
      </button>
    </span>
  );
}

// "Contraseña guardada · fecha" con «Ver» (la muestra 20 s, con Copiar).
// Sin onVer (sin permiso) solo dice que hay una guardada.
export function ClaveGuardada({ fecha, onVer, showToast, children }) {
  const toast = showToast || (() => {});
  const [clave, setClave] = useState(null);
  const [cargando, setCargando] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const ver = async () => {
    setCargando(true);
    try {
      const r = await onVer();
      setClave(r.clave ?? '');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setClave(null), SEGUNDOS_VISIBLE * 1000);
    } catch (e) {
      toast(errorDe(e, 'No se pudo ver la contraseña'), 'error');
    } finally { setCargando(false); }
  };
  return (
    <div className="cp-guardada">
      <span className="cp-guardada-txt"><Lock size={13} /> Contraseña guardada{fecha ? ` · ${fmtFechaHora(fecha)}` : ''}</span>
      {clave != null ? (
        <span className="cp-visible">
          <code>{clave}</code>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(clave).then(() => toast('Contraseña copiada'), () => {})}>
            <Copy size={13} /> Copiar
          </button>
          <button type="button" className="btn btn-ghost btn-sm" title="Ocultar" aria-label="Ocultar contraseña" onClick={() => { clearTimeout(timer.current); setClave(null); }}>
            <EyeOff size={13} />
          </button>
        </span>
      ) : onVer && (
        <button type="button" className="btn btn-ghost btn-sm" disabled={cargando} onClick={ver}><Eye size={13} /> Ver</button>
      )}
      {children}
    </div>
  );
}

// Los campos de un perfil, en el orden del sistema: Usuario, Contraseña y
// luego lo propio (CRM: Marca y Rol; VOISO: Extensión).
//   defs       = CAMPOS_PERFIL (etiqueta, ayuda, largo máximo)
//   valores    = { usuario, clave, extension, marca, rol }
//   perfil     = el guardado (para saber si ya tiene contraseña)
//   onVerClave = () => Promise<{ clave }> (sin permiso: undefined)
export function CamposPerfil({ sistema, defs, valores, onCambiar, marcas = [], roles = [], perfil, onVerClave, showToast }) {
  const [cambiarClave, setCambiarClave] = useState(false);
  const etiqueta = (c) => {
    if (c === 'usuario' && sistema.id === 'telegram') return '@usuario';
    return `${defs[c]?.nombre || c}${defs[c]?.requerido ? '' : ' (opcional)'}`;
  };
  const conActual = (lista, valor) => (valor && !lista.some(x => x.id === valor) ? [...lista, { id: valor, nombre: valor }] : lista);
  return sistema.campos.filter(c => defs[c]).map(c => {
    const d = defs[c];
    let control;
    if (c === 'clave') {
      control = perfil?.tiene_clave && !cambiarClave ? (
        <ClaveGuardada fecha={perfil.clave_actualizada} onVer={onVerClave} showToast={showToast}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCambiarClave(true)}><Pencil size={13} /> Cambiar</button>
        </ClaveGuardada>
      ) : (
        <span className="cp-clave-fila">
          <EntradaClave valor={valores.clave || ''} max={d.max} placeholder={perfil?.tiene_clave ? 'Nueva contraseña' : d.ayuda}
            autoFocus={cambiarClave} onCambiar={v => onCambiar('clave', v)} />
          {perfil?.tiene_clave && (
            <button type="button" className="btn btn-ghost btn-sm" title="Dejar la que estaba" aria-label="Dejar la contraseña que estaba"
              onClick={() => { onCambiar('clave', ''); setCambiarClave(false); }}>
              <X size={13} />
            </button>
          )}
        </span>
      );
    } else if (d.lista) {
      const lista = d.lista === 'roles' ? roles : conActual(marcas, valores[c]);
      control = (
        <select className="form-input" value={valores[c] || ''} onChange={e => onCambiar(c, e.target.value)}>
          <option value="">{d.ayuda}</option>
          {lista.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}
        </select>
      );
    } else {
      control = (
        <input className="form-input" value={valores[c] || ''} maxLength={d.max} placeholder={d.ayuda} autoComplete="off"
          onChange={e => onCambiar(c, e.target.value)} />
      );
    }
    // La contraseña no va en un <label>: tiene botones adentro
    const Caja = c === 'clave' ? 'div' : 'label';
    return (
      <Caja key={c} className="form-group cp-campo">
        <span className="form-label">{etiqueta(c)}</span>
        {control}
      </Caja>
    );
  });
}

export default function CargarCredenciales({ ticket, puedeCargar, puedeVer, onHecho, showToast }) {
  const toast = showToast || (() => {});
  const datos = ticket.credenciales;
  const cerrado = ticket.estado === 'resuelto';
  const defs = datos.campos_perfil || {};
  const [form, setForm] = useState(() => Object.fromEntries(datos.sistemas.map(s => [s.id, {
    usuario: s.perfil?.usuario || '', clave: '', extension: s.perfil?.extension || '', marca: s.perfil?.marca || (s.id === 'crm' ? datos.agente?.marca_edificio || '' : ''), rol: s.perfil?.rol || '',
  }])));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  // Los obligatorios (CRM, CROCO, VOISO) cierran el ticket; THEATLANT es opcional
  const obligatorios = datos.sistemas.filter(s => !s.opcional);
  const listos = obligatorios.filter(s => s.perfil?.estado === 'activo').length;
  const a = datos.agente;
  const cambiar = (sis, campo, v) => setForm(f => ({ ...f, [sis]: { ...f[sis], [campo]: v } }));
  const conUsuario = datos.sistemas.filter(s => form[s.id].usuario.trim()).length;
  const cierra = obligatorios.every(s => s.perfil?.estado === 'activo' || form[s.id].usuario.trim());
  const sinUsuario = datos.sistemas.find(s => !form[s.id].usuario.trim() && form[s.id].clave.trim());
  const verClave = (s) => (puedeVer && s.perfil?.tiene_clave ? () => verClaveCredencial(ticket.id, s.id) : undefined);

  const guardar = async () => {
    setGuardando(true); setError('');
    try {
      const body = Object.fromEntries(datos.sistemas.filter(s => form[s.id].usuario.trim()).map(s => [s.id, limpiarPerfil(form[s.id])]));
      const r = await cargarCredenciales(ticket.id, body);
      // La contraseña no se queda escrita en pantalla
      setForm(f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, { ...v, clave: '' }])));
      toast(r.completo ? `Credenciales listas · se demoró ${r.duracion}. Ticket cerrado.` : 'Guardado. Faltan sistemas por cargar.');
      onHecho?.();
    } catch (e) {
      setError(errorDe(e, 'No se pudieron guardar las credenciales'));
    } finally { setGuardando(false); }
  };

  return (
    <Seccion id="sec-credenciales" icono={KeyRound} titulo="Credenciales del agente"
      ayuda={cerrado ? 'Ya se cargaron todas. Este ticket quedó cerrado.' : `Escribe el usuario y la contraseña que creaste en cada sistema. Con los que usa (${obligatorios.map(s => s.nombre).join(', ')}) el ticket se cierra solo y se avisa por Telegram.`}>
      {a && (
        <div className="cc-agente">
          <span><User size={15} /> <b>{a.nombre}</b> <code>{a.codigo}</code>{a.nombre_real && a.nombre_real !== a.nombre ? ` · ${a.nombre_real}` : ''}</span>
          <span><MapPin size={15} /> {[a.edificio, a.piso, a.mesa && `Mesa ${a.mesa}`].filter(Boolean).join(' › ') || 'Sin ubicación'}</span>
          {a.team_leader && <span>Team Leader: {a.team_leader}</span>}
        </div>
      )}
      {datos.correo && (
        <div className="cc-correo">
          <Mail size={16} /> <span className="ct-etq">Correo</span> <code>{datos.correo}</code>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(datos.correo).then(() => toast('Correo copiado'), () => {})}>
            <Copy size={13} /> Copiar
          </button>
        </div>
      )}
      <Progreso valor={listos} total={obligatorios.length} etiqueta="sistemas listos" />

      <div className="cc-sistemas">
        {datos.sistemas.map(s => {
          const activo = s.perfil?.estado === 'activo';
          const editable = puedeCargar && !cerrado;
          return (
            <div key={s.id} className={`cc-sistema ui-tono-${activo ? 'ok' : s.opcional ? 'neutro' : 'ambar'}`}>
              <div className="cc-cabeza">
                {activo ? <CheckCircle2 size={18} /> : <Clock size={18} />}
                <b>{s.nombre}</b>{s.opcional && <small className="cc-opcional">no lo pidió</small>}
                <Indicador tono={activo ? 'ok' : s.opcional ? 'neutro' : 'ambar'}>{activo ? 'Listo' : s.opcional ? 'Sin cargar' : 'Pendiente'}</Indicador>
              </div>
              {editable ? (
                <CamposPerfil sistema={s} defs={defs} valores={form[s.id]} onCambiar={(c, v) => cambiar(s.id, c, v)}
                  marcas={datos.marcas_crm} roles={datos.roles_crm} perfil={s.perfil} onVerClave={verClave(s)} showToast={toast} />
              ) : (
                <>
                  <p className="cc-valor">{activo ? [s.perfil.usuario, s.perfil.extension && `ext. ${s.perfil.extension}`, s.perfil.marca].filter(Boolean).join(' · ') : 'Todavía no se carga'}</p>
                  {s.perfil?.tiene_clave && <ClaveGuardada fecha={s.perfil.clave_actualizada} onVer={verClave(s)} showToast={toast} />}
                </>
              )}
            </div>
          );
        })}
      </div>

      {puedeCargar && !cerrado && (
        <div className="cc-pie">
          <p className="ui-ayuda"><Lock size={12} /> {AVISO_CLAVE}</p>
          {sinUsuario && <p className="form-error">Escribe el usuario de {sinUsuario.nombre}: sin usuario no se guarda su contraseña.</p>}
          {error && <p className="form-error">{error}</p>}
          <button className="btn btn-primary" disabled={guardando || !conUsuario || !!sinUsuario} onClick={guardar}>
            <Save size={15} /> {cierra ? 'Guardar y cerrar el ticket' : 'Guardar lo que tengo'}
          </button>
        </div>
      )}
    </Seccion>
  );
}
