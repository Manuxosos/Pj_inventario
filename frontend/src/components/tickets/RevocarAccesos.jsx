// Ticket de BAJA (se abre solo al dar de baja a un agente): el encargado de
// credenciales marca CRM, CROCO y Voiso como revocados. Con los tres, el
// ticket se cierra solo. La baja queda definitiva cuando además el IT del
// edificio suspendió el correo y recuperó el equipo (se muestra abajo, para
// ver el avance completo).
import { useState } from 'react';
import { UserMinus, CheckCircle2, ShieldAlert, User, MapPin, Mail, Laptop } from 'lucide-react';
import { revocarAccesos } from '../../api';
import { Seccion, Indicador, Progreso } from '../ui';
import { errorDe } from './comun';

export default function RevocarAccesos({ ticket, puedeRevocar, onHecho, showToast }) {
  const toast = showToast || (() => {});
  const datos = ticket.revocacion;
  const cerrado = ticket.estado === 'resuelto';
  const vivo = (s) => s.perfil && s.perfil.estado !== 'revocado';
  const [marcados, setMarcados] = useState(() => datos.sistemas.filter(vivo).map(s => s.id));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const conPerfil = datos.sistemas.filter(s => s.perfil);
  const revocados = conPerfil.filter(s => !vivo(s)).length;
  const a = datos.agente;
  const delIT = [...datos.correos.map(c => ({ Icono: Mail, txt: `Suspender el correo ${c}` })), ...datos.equipos.map(e => ({ Icono: Laptop, txt: `Recuperar el equipo ${e}` }))];

  const alternar = (id) => setMarcados(m => (m.includes(id) ? m.filter(x => x !== id) : [...m, id]));
  const guardar = async () => {
    setGuardando(true); setError('');
    try {
      const r = await revocarAccesos(ticket.id, { sistemas: marcados });
      toast(r.completo ? 'Accesos revocados. Ticket cerrado.' : 'Guardado. Faltan accesos por revocar.');
      onHecho?.();
    } catch (e) {
      setError(errorDe(e, 'No se pudo guardar'));
    } finally { setGuardando(false); }
  };

  return (
    <Seccion id="sec-revocar" icono={UserMinus} titulo="Revocar accesos (baja)"
      ayuda={cerrado ? 'Ya no le quedan accesos. Este ticket quedó cerrado.' : 'Quita su acceso en cada sistema y márcalo aquí. Con los tres, el ticket se cierra solo.'}>
      {a && (
        <div className="cc-agente">
          <span><User size={15} /> <b>{a.nombre}</b> <code>{a.codigo}</code></span>
          <span><MapPin size={15} /> {[a.edificio, a.piso, a.mesa && `Mesa ${a.mesa}`].filter(Boolean).join(' › ') || 'Sin ubicación'}</span>
        </div>
      )}
      {conPerfil.length > 0 && <Progreso valor={revocados} total={conPerfil.length} etiqueta="accesos revocados" />}

      <div className="cc-sistemas">
        {datos.sistemas.map(s => {
          const quitado = s.perfil && !vivo(s);
          const editable = puedeRevocar && !cerrado && vivo(s);
          return (
            <div key={s.id} className={`cc-sistema ui-tono-${!s.perfil || quitado ? 'ok' : 'rojo'}`}>
              <div className="cc-cabeza">
                {!s.perfil || quitado ? <CheckCircle2 size={18} /> : <ShieldAlert size={18} />}
                <b>{s.nombre}</b>
                <Indicador tono={!s.perfil || quitado ? 'ok' : 'rojo'}>{!s.perfil ? 'No tenía' : quitado ? 'Revocado' : s.perfil.estado === 'pedido' ? 'Pedido' : s.perfil.estado === 'suspendido' ? 'Suspendido' : 'Activo'}</Indicador>
              </div>
              <p className="cc-valor">{s.perfil?.usuario ? `Usuario: ${s.perfil.usuario}${s.perfil.extension ? ` · ext. ${s.perfil.extension}` : ''}` : s.perfil ? 'Se había pedido (sin usuario cargado)' : 'Sin acceso en este sistema'}</p>
              {editable && (
                <label className={`cc-check ${marcados.includes(s.id) ? 'activa' : ''}`}>
                  <input type="checkbox" checked={marcados.includes(s.id)} onChange={() => alternar(s.id)} /> Ya lo revoqué
                </label>
              )}
            </div>
          );
        })}
      </div>

      {delIT.length > 0 && (
        <div className="cc-it">
          <span className="ct-etq">Lo cierra el IT del edificio</span>
          {delIT.map(x => <span key={x.txt}><x.Icono size={14} /> {x.txt}</span>)}
        </div>
      )}

      {puedeRevocar && !cerrado && (
        <div className="cc-pie">
          {error && <p className="form-error">{error}</p>}
          <button className="btn btn-primary" disabled={guardando || !marcados.length} onClick={guardar}>
            <CheckCircle2 size={15} /> {marcados.length === conPerfil.filter(vivo).length ? 'Marcar como revocados y cerrar' : 'Guardar lo revocado'}
          </button>
        </div>
      )}
    </Seccion>
  );
}
