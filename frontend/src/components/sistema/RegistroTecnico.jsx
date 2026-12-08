// Sistema › Registro técnico (solo lectura): los mensajes de Telegram que
// salieron (o se simularon, o fallaron) y los eventos que quedan en la base
// (migraciones de datos, pedidos de catálogo, sincronizaciones de Zoho).
import { useState, useEffect, Fragment } from 'react';
import { Link } from 'react-router-dom';
import { ScrollText, Send, Activity, CheckCircle2, FlaskConical, XCircle } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, Indicador } from '../ui';
import { getTelegramMensajes, getRegistroEventos, getSistemaResumen } from '../../api';
import { Filtros, Cargando } from '../gobernanza/piezas';
import { useFiltros, fmtFechaHora } from '../gobernanza/comun';

const ESTADO_MSG = { enviado: ['Enviado', 'ok'], simulado: ['Simulado', 'neutro'], error: ['Error', 'rojo'] };
const TIPO_EV = { migracion: 'Migración', catalogo: 'Catálogo', zoho: 'Correo' };

export default function RegistroTecnico() {
  const [f, poner] = useFiltros();
  const [mensajes, setMensajes] = useState(null);
  const [eventos, setEventos] = useState([]);
  const [info, setInfo] = useState(null);
  const [abierto, setAbierto] = useState(null);
  const [error, setError] = useState('');
  const ver = f.ver === 'eventos' ? 'eventos' : 'telegram';

  useEffect(() => { getSistemaResumen().then(setInfo).catch(() => {}); getRegistroEventos({ limite: 200 }).then(setEventos).catch(() => {}); }, []);
  useEffect(() => {
    getTelegramMensajes({ estado: f.estado || undefined, evento: f.evento || undefined, limite: 200 })
      .then(setMensajes).catch(() => setError('No se pudo leer el registro de Telegram.'));
  }, [f.estado, f.evento]);

  if (!mensajes || !info) return <Cargando error={error} />;
  const etiquetaEvento = (k) => (k === 'prueba' ? 'Mensaje de prueba' : info.eventosTelegram[k] || k);
  const m7 = info.telegram.mensajes7d;
  const evVis = f.tipo ? eventos.filter(e => e.tipo === f.tipo) : eventos;

  return (
    <Pagina>
      <CabeceraFicha icono={ScrollText} titulo="Registro técnico"
        subtitulo={<><span>Qué avisos salieron por Telegram y qué cambios técnicos quedaron registrados. Solo lectura.</span>
          <span>Los cambios de permisos de usuarios están en <Link className="gob-enlace" to="/usuarios">Accesos</Link>.</span></>} />

      <TarjetasResumen items={[
        { key: 'env', icono: CheckCircle2, etiqueta: 'Enviados (7 días)', valor: m7.enviado, tono: 'ok', onClick: () => poner({ ver: null, estado: 'enviado' }) },
        { key: 'sim', icono: FlaskConical, etiqueta: 'Simulados (7 días)', valor: m7.simulado, tono: 'neutro', onClick: () => poner({ ver: null, estado: 'simulado' }) },
        { key: 'err', icono: XCircle, etiqueta: 'Con error (7 días)', valor: m7.error, tono: m7.error ? 'rojo' : 'ok', onClick: () => poner({ ver: null, estado: 'error' }) },
        { key: 'ev', icono: Activity, etiqueta: 'Eventos registrados', valor: eventos.length, onClick: () => poner({ ver: 'eventos' }) },
      ]} />

      <Filtros valor={ver} onCambiar={v => poner({ ver: v === 'telegram' ? null : v })}
        opciones={[{ valor: 'telegram', label: 'Mensajes de Telegram' }, { valor: 'eventos', label: 'Eventos del sistema' }]} />

      {ver === 'telegram' && (
        <Seccion icono={Send} titulo="Mensajes de Telegram" contador={mensajes.length} ayuda="Los últimos 200. Toca uno para leer el texto que se mandó.">
          <Filtros etiqueta="Estado" valor={f.estado || ''} onCambiar={v => poner({ estado: v })}
            opciones={[{ valor: '', label: 'Todos' }, ...Object.entries(ESTADO_MSG).map(([k, [l]]) => ({ valor: k, label: l }))]} />
          <Filtros etiqueta="Aviso" valor={f.evento || ''} onCambiar={v => poner({ evento: v })}
            opciones={[{ valor: '', label: 'Todos' }, ...Object.entries(info.eventosTelegram).map(([k, l]) => ({ valor: k, label: l })), { valor: 'prueba', label: 'Prueba' }]} />
          {mensajes.length === 0 ? <p className="gob-vacio">No hay mensajes con este filtro.</p> : (
            <div className="gob-tabla-wrap">
              <table className="gob-tabla">
                <thead><tr><th>Cuándo</th><th>Aviso</th><th>Chat</th><th>Estado</th><th>Quién</th></tr></thead>
                <tbody>
                  {mensajes.map(m => {
                    const [l, t] = ESTADO_MSG[m.estado] || [m.estado, 'neutro'];
                    return (
                      <Fragment key={m.id}>
                        <tr className="gob-clic" onClick={() => setAbierto(abierto === m.id ? null : m.id)} aria-expanded={abierto === m.id}>
                          <td>{fmtFechaHora(m.creado_en)}</td>
                          <td>{etiquetaEvento(m.evento)}{m.responde_a ? ' · respuesta' : ''}</td>
                          <td>{m.destino_nombre || '—'}</td>
                          <td><Indicador tono={t}>{l}</Indicador></td>
                          <td>{m.usuario || 'Sistema'}</td>
                        </tr>
                        {abierto === m.id && (
                          <tr><td colSpan={5}>
                            {m.error && <p className="gob-nota" style={{ color: 'var(--neon-pink)' }}>Error: {m.error}</p>}
                            <pre className="gob-texto-msg">{m.texto.replace(/<[^>]+>/g, '')}</pre>
                            {m.persona_id && <Link className="gob-enlace" to={`/agentes/${m.persona_id}`}>Abrir la ficha del agente</Link>}
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Seccion>
      )}

      {ver === 'eventos' && (
        <Seccion icono={Activity} titulo="Eventos del sistema" contador={evVis.length} ayuda="Migraciones de datos aplicadas al arrancar, pedidos de catálogo y sincronizaciones de cuentas de correo.">
          <Filtros etiqueta="Tipo" valor={f.tipo || ''} onCambiar={v => poner({ tipo: v })}
            opciones={[{ valor: '', label: 'Todos', n: eventos.length }, ...Object.entries(TIPO_EV).map(([k, l]) => ({ valor: k, label: l, n: eventos.filter(e => e.tipo === k).length }))]} />
          {evVis.length === 0 ? <p className="gob-vacio">No hay eventos registrados.</p> : (
            <div className="gob-tabla-wrap">
              <table className="gob-tabla">
                <thead><tr><th>Cuándo</th><th>Tipo</th><th>Qué pasó</th><th>Detalle</th><th>Quién</th></tr></thead>
                <tbody>
                  {evVis.map((e, i) => (
                    <tr key={`${e.tipo}-${e.fecha}-${i}`}>
                      <td>{fmtFechaHora(e.fecha)}</td>
                      <td>{TIPO_EV[e.tipo] || e.tipo}</td>
                      <td>{e.titulo}</td>
                      <td className={e.tipo === 'migracion' ? 'gob-mono' : ''}>{e.detalle}</td>
                      <td>{e.usuario || 'Sistema'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Seccion>
      )}
    </Pagina>
  );
}
