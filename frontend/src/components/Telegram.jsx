import { useState, useEffect, useCallback } from 'react';
import { Send, Plus, Pencil, Trash2, Radar, RefreshCw, Bot, Clock, FlaskConical, Settings, Users, MessageSquare } from 'lucide-react';
import {
  getTelegramEstado, setTelegramConfig, getTelegramDestinos, crearTelegramDestino, editarTelegramDestino,
  borrarTelegramDestino, probarTelegramDestino, detectarTelegramChats, enviarTelegramResumen,
  getTelegramMensajes, getEdificios,
} from '../api';
import ConfirmModal from './ConfirmModal';
import PruebaAvisos from './PruebaAvisos';
import { Pagina, Migas, CabeceraFicha, Seccion } from './ui';
import './Telegram.css';

// Integraciones → Telegram (solo admin). El token del bot vive en el .env del
// servidor (TELEGRAM_BOT_TOKEN) y nunca llega acá: esta pantalla solo ve si
// hay bot o si está en modo simulado.

const ESTADO_BADGE = { enviado: 'badge-green', simulado: 'badge-yellow', error: 'badge-red' };
const HORAS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const fecha = (s) => (s ? new Date(s).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const errorDe = (err, txt) => err.response?.data?.error || txt;
// El texto se guarda con las etiquetas HTML de Telegram: para la tabla se muestran sin ellas
const sinHtml = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export default function Telegram({ showToast }) {
  const [estado, setEstado] = useState(null);
  const [destinos, setDestinos] = useState([]);
  const [edificios, setEdificios] = useState([]);
  const [mensajes, setMensajes] = useState([]);
  const [filtro, setFiltro] = useState({ estado: '', evento: '' });
  const [modal, setModal] = useState(null);       // destino a crear/editar
  const [borrar, setBorrar] = useState(null);
  const [ocupado, setOcupado] = useState('');
  const avisar = (m, t = 'success') => showToast?.(m, t);

  const cargarMensajes = useCallback(() => {
    const params = { limite: 150 };
    if (filtro.estado) params.estado = filtro.estado;
    if (filtro.evento) params.evento = filtro.evento;
    getTelegramMensajes(params).then(setMensajes).catch(() => {});
  }, [filtro]);

  const cargar = useCallback(() => {
    getTelegramEstado().then(setEstado).catch(() => {});
    getTelegramDestinos().then(setDestinos).catch(() => {});
  }, []);

  useEffect(() => { cargar(); getEdificios().then(setEdificios).catch(() => {}); }, [cargar]);
  useEffect(() => { cargarMensajes(); }, [cargarMensajes]);

  const nombreEvento = (k) => (k === 'prueba' ? 'Prueba' : estado?.eventos?.[k] || k);

  const guardarConfig = async (cambio) => {
    try {
      const config = await setTelegramConfig(cambio);
      setEstado(s => ({ ...s, config }));
    } catch (err) { avisar(errorDe(err, 'No se pudo guardar'), 'error'); }
  };

  const probar = async (d) => {
    setOcupado(`prueba-${d.id}`);
    try {
      const m = await probarTelegramDestino(d.id);
      if (m.estado === 'error') avisar(`Telegram respondió: ${m.error}`, 'error');
      else avisar(m.estado === 'simulado' ? 'Prueba registrada (modo simulado, no se envió)' : `Prueba enviada a ${d.nombre}`);
      cargarMensajes(); cargar();
    } catch (err) { avisar(errorDe(err, 'No se pudo enviar la prueba'), 'error'); }
    setOcupado('');
  };

  const resumenAhora = async () => {
    setOcupado('resumen');
    try {
      const r = await enviarTelegramResumen();
      avisar(r.enviados ? `Resumen: ${r.enviados} mensaje${r.enviados === 1 ? '' : 's'}` : 'No hay destinos suscritos al resumen (o no hay alertas)');
      cargarMensajes();
    } catch (err) { avisar(errorDe(err, 'No se pudo enviar el resumen'), 'error'); }
    setOcupado('');
  };

  const confirmarBorrar = async () => {
    const d = borrar; setBorrar(null);
    try { await borrarTelegramDestino(d.id); avisar('Destino eliminado'); cargar(); }
    catch (err) { avisar(errorDe(err, 'No se pudo eliminar'), 'error'); }
  };

  const migas = (
    <Migas items={[
      { label: 'Usuarios y sistema', to: '/usuarios', icono: <Settings size={13} /> },
      { label: 'Telegram' },
    ]} />
  );

  if (!estado) return <Pagina>{migas}<div className="tab-suspense-fallback">Cargando…</div></Pagina>;
  const simulado = estado.modo === 'simulado';

  return (
    <Pagina>
      {migas}
      <CabeceraFicha
        icono={Send}
        titulo="Telegram"
        subtitulo="El bot envía los pedidos de credenciales y de equipos, las bajas, los tickets y los avisos a IT."
        acciones={<button className="btn btn-primary" onClick={() => setModal({})}><Plus size={14} /> Nuevo destino</button>}
      />

      <div className="tg-estado">
        <Seccion icono={Bot} titulo="Estado del bot">
          {simulado ? (
            <>
              <div><span className="badge badge-yellow">Modo simulado</span></div>
              <p className="tg-texto">Falta <code>TELEGRAM_BOT_TOKEN</code> en el .env del servidor. Los avisos se registran abajo pero no se envían.</p>
            </>
          ) : estado.bot ? (
            <>
              <div><span className="badge badge-green">Conectado</span></div>
              <p className="tg-texto">Bot <b>@{estado.bot.usuario}</b> ({estado.bot.nombre}).</p>
            </>
          ) : (
            <>
              <div><span className="badge badge-red">Con token, sin conexión</span></div>
              <p className="tg-texto">{estado.error || 'Telegram no respondió.'}</p>
            </>
          )}
        </Seccion>

        <Seccion icono={Clock} titulo="Resumen diario de alertas"
          acciones={(
            <button className="btn btn-secondary btn-sm" onClick={resumenAhora} disabled={ocupado === 'resumen'}>
              <Send size={13} /> Enviar ahora
            </button>
          )}>
          <label className="tg-check">
            <input type="checkbox" checked={estado.config.resumen_activo}
              onChange={e => guardarConfig({ resumen_activo: e.target.checked })} />
            Enviar cada día a las
            <select className="form-input tg-hora" value={estado.config.resumen_hora} aria-label="Hora del resumen"
              onChange={e => guardarConfig({ resumen_hora: e.target.value })}>
              {HORAS.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
          </label>
          <p className="tg-texto">
            Al IT de cada edificio (lo suyo) y a los destinos sin edificio (el global). Hora de {estado.zona}.
            Último: {estado.config.ultimo_resumen || 'nunca'}.
          </p>
        </Seccion>
      </div>

      <Seccion icono={Users} titulo="Destinos" contador={destinos.length}
        ayuda="Grupos, canales o chats que reciben avisos. El botón de prueba de cada fila envía un mensaje para comprobar que llega.">
        <div className="table-wrapper">
          <table className="equip-table">
            <thead>
              <tr><th>Destino</th><th>Tipo</th><th>Edificio</th><th>Avisos</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              {destinos.length === 0 && (
                <tr><td colSpan={6} className="text-muted tg-vacio">Todavía no hay destinos. Agrega el bot a un grupo y usa “Nuevo destino”.</td></tr>
              )}
              {destinos.map(d => (
                <tr key={d.id} className="equip-row">
                  <td>
                    <div className="tg-nombre">{d.nombre}</div>
                    <div className="mono text-muted tg-chat">{d.chat_id}{d.hilo_id ? ` · tema ${d.hilo_id}` : ''}</div>
                    {d.nota && <div className="text-muted tg-nota">{d.nota}</div>}
                  </td>
                  <td>{estado.tipos[d.tipo] || d.tipo}</td>
                  <td className="text-muted">{d.edificio || 'Todos'}</td>
                  <td><div className="tg-chips">{d.eventos.map(ev => <span key={ev} className="badge badge-blue">{nombreEvento(ev)}</span>)}</div></td>
                  <td><span className={`badge ${d.activo ? 'badge-green' : 'badge-gray'}`}>{d.activo ? 'Activo' : 'Pausado'}</span></td>
                  <td className="actions-cell">
                    <button className="btn btn-ghost btn-sm" title="Enviar prueba" aria-label={`Enviar prueba a ${d.nombre}`} onClick={() => probar(d)} disabled={ocupado === `prueba-${d.id}`}>
                      <FlaskConical size={14} />
                    </button>
                    <button className="btn btn-ghost btn-sm" title="Editar" aria-label={`Editar ${d.nombre}`} onClick={() => setModal(d)}><Pencil size={14} /></button>
                    <button className="btn btn-ghost btn-sm danger-btn" title="Eliminar" aria-label={`Eliminar ${d.nombre}`} onClick={() => setBorrar(d)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Seccion>

      <PruebaAvisos tipos={estado?.tipos || {}} onEnviado={() => { cargarMensajes(); cargar(); }} showToast={showToast} />

      <Seccion icono={MessageSquare} titulo="Registro de mensajes" contador={mensajes.length}
        acciones={(
          <>
            <select className="form-input tg-filtro" value={filtro.estado} aria-label="Filtrar por estado" onChange={e => setFiltro(f => ({ ...f, estado: e.target.value }))}>
              <option value="">Todos los estados</option>
              <option value="enviado">Enviados</option>
              <option value="simulado">Simulados</option>
              <option value="error">Con error</option>
            </select>
            <select className="form-input tg-filtro" value={filtro.evento} aria-label="Filtrar por aviso" onChange={e => setFiltro(f => ({ ...f, evento: e.target.value }))}>
              <option value="">Todos los avisos</option>
              {Object.entries(estado.eventos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="prueba">Prueba</option>
            </select>
            <button className="btn btn-ghost btn-sm" onClick={cargarMensajes} title="Actualizar" aria-label="Actualizar registro"><RefreshCw size={14} /></button>
          </>
        )}>
        <div className="table-wrapper">
          <table className="equip-table">
            <thead><tr><th>Fecha</th><th>Destino</th><th>Aviso</th><th>Estado</th><th>Mensaje</th></tr></thead>
            <tbody>
              {mensajes.length === 0 && <tr><td colSpan={5} className="text-muted tg-vacio">Sin mensajes todavía.</td></tr>}
              {mensajes.map(m => (
                <tr key={m.id} className="equip-row">
                  <td className="text-muted tg-fecha">{fecha(m.creado_en)}</td>
                  <td>{m.destino_nombre || '—'}</td>
                  <td>{nombreEvento(m.evento)}{m.responde_a ? <span className="text-muted"> · respuesta</span> : null}</td>
                  <td>
                    <span className={`badge ${ESTADO_BADGE[m.estado]}`}>{m.estado}</span>
                    {m.error && <div className="tg-error">{m.error}</div>}
                  </td>
                  <td className="tg-mensaje" title={sinHtml(m.texto)}>{sinHtml(m.texto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Seccion>

      {modal && (
        <DestinoModal destino={modal} estado={estado} edificios={edificios}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); cargar(); avisar('Destino guardado'); }} />
      )}
      {borrar && (
        <ConfirmModal title="Eliminar destino"
          message={`¿Eliminar "${borrar.nombre}"? Dejará de recibir avisos; su registro de mensajes se conserva.`}
          onConfirm={confirmarBorrar} onCancel={() => setBorrar(null)} />
      )}
    </Pagina>
  );
}

function DestinoModal({ destino, estado, edificios, onClose, onSaved }) {
  const esNuevo = !destino.id;
  const [f, setF] = useState(() => ({
    nombre: destino.nombre || '',
    tipo: destino.tipo || '',
    edificio_id: destino.edificio_id ?? '',
    chat_id: destino.chat_id || '',
    hilo_id: destino.hilo_id ?? '',
    eventos: destino.eventos || [],
    activo: destino.activo ?? true,
    nota: destino.nota || '',
  }));
  const [chats, setChats] = useState(null);  // detectados
  const [manual, setManual] = useState(false);
  const [detectando, setDetectando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const elegirTipo = (tipo) => setF(x => ({ ...x, tipo, eventos: estado.eventosPorTipo[tipo] || [] }));
  const alternar = (ev) => setF(x => ({ ...x, eventos: x.eventos.includes(ev) ? x.eventos.filter(e => e !== ev) : [...x.eventos, ev] }));

  const detectar = async () => {
    setDetectando(true); setAviso('');
    try {
      const r = await detectarTelegramChats();
      setChats(r.chats);
      if (r.aviso) setAviso(r.aviso);
      else if (!r.chats.length) setAviso('El bot no vio actividad en las últimas 24 h. Escribe un mensaje en el grupo (o menciona al bot) y vuelve a detectar.');
    } catch (err) { setAviso(errorDe(err, 'No se pudo detectar')); }
    setDetectando(false);
  };

  // Opciones del chat: los detectados + el que ya tenía el destino
  const opciones = [...(chats || [])];
  if (f.chat_id && !opciones.some(c => c.chat_id === f.chat_id)) opciones.unshift({ chat_id: f.chat_id, titulo: `Actual (${f.chat_id})`, hilos: [] });
  const chatSel = opciones.find(c => c.chat_id === f.chat_id);
  const hilos = chatSel?.hilos || [];

  const guardar = async (e) => {
    e.preventDefault();
    setGuardando(true); setError('');
    try {
      if (esNuevo) await crearTelegramDestino(f);
      else await editarTelegramDestino(destino.id, f);
      onSaved();
    } catch (err) { setError(errorDe(err, 'No se pudo guardar')); setGuardando(false); }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box" style={{ maxWidth: 620 }}>
        <div className="modal-header">
          <h2>{esNuevo ? 'Nuevo destino' : 'Editar destino'}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <form className="modal-body" onSubmit={guardar}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Nombre</label>
              <input className="form-input" value={f.nombre} maxLength={80} onChange={e => set('nombre', e.target.value)} placeholder="Ej: Grupo L · ScreenerMarket" />
            </div>
            <div className="form-group">
              <label className="form-label">Tipo</label>
              <select className="form-input" value={f.tipo} onChange={e => elegirTipo(e.target.value)}>
                <option value="">Elegir…</option>
                {Object.entries(estado.tipos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Edificio</label>
              <select className="form-input" value={f.edificio_id} onChange={e => {
                // El grupo de un edificio se llama como su marca del proyecto (son lo mismo)
                const ed = edificios.find(x => String(x.id) === e.target.value);
                const marcaAnt = edificios.find(x => String(x.id) === String(f.edificio_id))?.marca;
                setF(x => ({ ...x, edificio_id: e.target.value,
                  nombre: ed?.marca && (!x.nombre.trim() || x.nombre === marcaAnt) ? ed.marca : x.nombre }));
              }}>
                <option value="">{f.tipo === 'it_edificio' ? 'Elegir…' : 'Todos los edificios'}</option>
                {edificios.map(ed => <option key={ed.id} value={ed.id}>{ed.nombre}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Chat de Telegram</label>
              {manual ? (
                <input className="form-input mono" value={f.chat_id} onChange={e => set('chat_id', e.target.value.trim())} placeholder="-100… o @canal" />
              ) : (
                <div className="tg-chat-sel">
                  <select className="form-input" value={f.chat_id} onChange={e => setF(x => ({ ...x, chat_id: e.target.value, hilo_id: '' }))}>
                    <option value="">{chats ? 'Elegir…' : 'Usa “Detectar grupos”'}</option>
                    {opciones.map(c => <option key={c.chat_id} value={c.chat_id}>{c.titulo}{c.tipo ? ` (${c.tipo === 'channel' ? 'canal' : 'grupo'})` : ''}</option>)}
                  </select>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={detectar} disabled={detectando} title="Busca los grupos donde está el bot">
                    <Radar size={13} /> {detectando ? 'Buscando…' : 'Detectar grupos'}
                  </button>
                </div>
              )}
              <button type="button" className="tg-link" onClick={() => setManual(m => !m)}>
                {manual ? 'Elegir de los grupos detectados' : 'Escribir el ID a mano'}
              </button>
            </div>
            {hilos.length > 0 && (
              <div className="form-group">
                <label className="form-label">Tema del grupo</label>
                <select className="form-input" value={f.hilo_id} onChange={e => set('hilo_id', e.target.value)}>
                  <option value="">General</option>
                  {hilos.map(h => <option key={h.id} value={h.id}>{h.nombre}</option>)}
                </select>
              </div>
            )}
            {aviso && <div className="form-hint full-width">{aviso}</div>}

            <div className="form-group full-width">
              <label className="form-label">Avisos que recibe</label>
              <div className="tg-eventos">
                {Object.entries(estado.eventos).map(([k, v]) => (
                  <label key={k} className="tg-check"><input type="checkbox" checked={f.eventos.includes(k)} onChange={() => alternar(k)} /> {v}</label>
                ))}
              </div>
            </div>
            <div className="form-group full-width">
              <label className="form-label">Nota</label>
              <input className="form-input" value={f.nota} maxLength={300} onChange={e => set('nota', e.target.value)} placeholder="Opcional" />
            </div>
            <label className="tg-check full-width"><input type="checkbox" checked={f.activo} onChange={e => set('activo', e.target.checked)} /> Activo</label>
          </div>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
