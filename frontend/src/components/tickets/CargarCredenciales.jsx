// Ticket de credenciales (se abre solo al crear un agente): el encargado de
// credenciales carga los usuarios de CRM, CROCO y Voiso. Cada sistema se ve
// como una tarjeta con su estado; con los tres activos el ticket se cierra
// solo y Telegram avisa cuánto se tardó. Solo nombres de usuario, nunca
// contraseñas.
import { useState } from 'react';
import { KeyRound, CheckCircle2, Clock, User, MapPin, Save, Mail, Copy } from 'lucide-react';
import { cargarCredenciales } from '../../api';
import { Seccion, Indicador, Progreso } from '../ui';
import { errorDe } from './comun';

const CAMPO = {
  usuario: ['Usuario', 'Nombre de usuario en el sistema'],
  extension: ['Extensión', 'Ej. 1024'],
  marca: ['Marca', 'Marca del CRM'],
  rol: ['Rol', ''],
};

export default function CargarCredenciales({ ticket, puedeCargar, onHecho, showToast }) {
  const toast = showToast || (() => {});
  const datos = ticket.credenciales;
  const cerrado = ticket.estado === 'resuelto';
  const [form, setForm] = useState(() => Object.fromEntries(datos.sistemas.map(s => [s.id, {
    usuario: s.perfil?.usuario || '', extension: s.perfil?.extension || '', marca: s.perfil?.marca || '', rol: s.perfil?.rol || '',
  }])));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const listos = datos.sistemas.filter(s => s.perfil?.estado === 'activo').length;
  const a = datos.agente;
  const cambiar = (sis, campo, v) => setForm(f => ({ ...f, [sis]: { ...f[sis], [campo]: v } }));
  const conUsuario = datos.sistemas.filter(s => form[s.id].usuario.trim()).length;

  const guardar = async () => {
    setGuardando(true); setError('');
    try {
      const body = Object.fromEntries(datos.sistemas.filter(s => form[s.id].usuario.trim()).map(s => [s.id, form[s.id]]));
      const r = await cargarCredenciales(ticket.id, body);
      toast(r.completo ? `Credenciales listas · se demoró ${r.duracion}. Ticket cerrado.` : 'Guardado. Faltan sistemas por cargar.');
      onHecho?.();
    } catch (e) {
      setError(errorDe(e, 'No se pudieron guardar las credenciales'));
    } finally { setGuardando(false); }
  };

  return (
    <Seccion id="sec-credenciales" icono={KeyRound} titulo="Credenciales del agente"
      ayuda={cerrado ? 'Ya se cargaron las tres. Este ticket quedó cerrado.' : 'Escribe el usuario que creaste en cada sistema. Con los tres, el ticket se cierra solo y se avisa por Telegram.'}>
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
      <Progreso valor={listos} total={datos.sistemas.length} etiqueta="sistemas listos" />

      <div className="cc-sistemas">
        {datos.sistemas.map(s => {
          const activo = s.perfil?.estado === 'activo';
          const editable = puedeCargar && !cerrado;
          return (
            <div key={s.id} className={`cc-sistema ui-tono-${activo ? 'ok' : 'ambar'}`}>
              <div className="cc-cabeza">
                {activo ? <CheckCircle2 size={18} /> : <Clock size={18} />}
                <b>{s.nombre}</b>
                <Indicador tono={activo ? 'ok' : 'ambar'}>{activo ? 'Listo' : 'Pendiente'}</Indicador>
              </div>
              {editable ? s.campos.filter(c => CAMPO[c]).map(c => (
                <label key={c} className="ct-bloque">
                  <span className="ct-etq">{CAMPO[c][0]}{c === 'usuario' ? '' : ' (opcional)'}</span>
                  {c === 'rol' ? (
                    <select className="form-input" value={form[s.id].rol} onChange={e => cambiar(s.id, 'rol', e.target.value)}>
                      <option value="">—</option>
                      {datos.roles_crm.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                    </select>
                  ) : c === 'marca' ? (
                    <>
                      <input className="form-input" list={`cc-marcas-${s.id}`} value={form[s.id].marca} maxLength={120} onChange={e => cambiar(s.id, 'marca', e.target.value)} />
                      <datalist id={`cc-marcas-${s.id}`}>{datos.marcas_crm.map(m => <option key={m.id} value={m.nombre} />)}</datalist>
                    </>
                  ) : (
                    <input className="form-input" value={form[s.id][c]} maxLength={c === 'extension' ? 30 : 120} placeholder={CAMPO[c][1]}
                      autoComplete="off" onChange={e => cambiar(s.id, c, e.target.value)} />
                  )}
                </label>
              )) : (
                <p className="cc-valor">{activo ? [s.perfil.usuario, s.perfil.extension && `ext. ${s.perfil.extension}`, s.perfil.marca].filter(Boolean).join(' · ') : 'Todavía no se carga'}</p>
              )}
            </div>
          );
        })}
      </div>

      {puedeCargar && !cerrado && (
        <div className="cc-pie">
          <p className="ui-ayuda">No escribas contraseñas aquí: solo el nombre de usuario.</p>
          {error && <p className="form-error">{error}</p>}
          <button className="btn btn-primary" disabled={guardando || !conUsuario} onClick={guardar}>
            <Save size={15} /> {conUsuario === datos.sistemas.length ? 'Guardar y cerrar el ticket' : 'Guardar lo que tengo'}
          </button>
        </div>
      )}
    </Seccion>
  );
}
