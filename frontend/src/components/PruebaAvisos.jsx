// Probar todos los avisos de Telegram: qué aviso llega a qué destino, cómo
// se ve el texto y, si se quiere, mandar un mensaje de PRUEBA por cada uno
// para comprobar en Telegram qué llega y qué no. Datos inventados (AG-0000).
import { useState, useEffect } from 'react';
import { FlaskConical, Send, ChevronDown, ChevronRight, CheckCircle2, XCircle, MinusCircle } from 'lucide-react';
import { getTelegramMuestras, enviarTelegramMuestras, getTelegramDestinos, editarTelegramDestino } from '../api';
import { Seccion, Indicador, TarjetasResumen } from './ui';

// El texto de Telegram viene en HTML simple: se muestra como texto plano
// 'simulado' = sin bot configurado (local): se registra pero no sale
const salio = (e) => e === 'enviado' || e === 'simulado';
const plano = (html) => String(html || '').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

export default function PruebaAvisos({ tipos = {}, onEnviado, showToast }) {
  const toast = showToast || (() => {});
  const [muestras, setMuestras] = useState(null);
  const [abierto, setAbierto] = useState(null);
  const [confirmar, setConfirmar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState(null);

  const [destinos, setDestinos] = useState([]);
  const [recarga, setRecarga] = useState(0);
  useEffect(() => {
    getTelegramMuestras().then(setMuestras).catch(() => setMuestras([]));
    getTelegramDestinos().then(setDestinos).catch(() => setDestinos([]));
  }, [recarga]);
  if (!muestras) return null;

  // Un clic: el grupo pasa a recibir todos los avisos del sistema
  const todos = muestras.map(m => m.evento);
  const activarTodos = async (d) => {
    try {
      await editarTelegramDestino(d.id, { ...d, eventos: todos });
      toast(`${d.nombre} ahora recibe los ${todos.length} avisos`);
      setResultado(null); setRecarga(n => n + 1); onEnviado?.();
    } catch (e) { toast(e?.response?.data?.error || 'No se pudo actualizar el grupo', 'error'); }
  };
  const incompletos = destinos.filter(d => d.activo && todos.some(ev => !(d.eventos || []).includes(ev)));

  const sinDestino = muestras.filter(m => !m.destinos.length);
  const totalEnvios = muestras.reduce((n, m) => n + m.destinos.length, 0);
  const estadoDe = (ev, destinoId) => resultado?.resultados.find(r => r.evento === ev && r.destino_id === destinoId);

  const enviar = async () => {
    setConfirmar(false); setEnviando(true);
    try {
      const r = await enviarTelegramMuestras();
      setResultado(r);
      const ok = r.resultados.filter(x => salio(x.estado)).length;
      const mal = r.resultados.filter(x => x.estado === 'error').length;
      toast(r.modo === 'simulado' ? `Modo simulado: ${ok} mensajes registrados, ninguno salió a Telegram` : `${ok} mensajes de prueba enviados${mal ? ` · ${mal} con error` : ''}`, mal ? 'error' : 'success');
      onEnviado?.();
    } catch (e) {
      toast(e?.response?.data?.error || 'No se pudo enviar la prueba', 'error');
    } finally { setEnviando(false); }
  };

  return (
    <Seccion icono={FlaskConical} titulo="Probar todos los avisos" contador={muestras.length}
      ayuda="Cada aviso que puede mandar el sistema, a qué grupo llega y cómo se ve. «Enviar prueba» manda un mensaje marcado 🧪 PRUEBA por cada aviso a cada grupo que lo tiene activo, con datos inventados (AG-0000)."
      acciones={<button className="btn btn-primary btn-sm" disabled={enviando || !totalEnvios} onClick={() => setConfirmar(true)}>
        <Send size={14} /> {enviando ? `Enviando… (~${Math.ceil(totalEnvios * 1.2)} s)` : `Enviar prueba (${totalEnvios} mensajes)`}
      </button>}>
      {confirmar && (
        <div className="pa-confirmar">
          <b>¿Mandar {totalEnvios} mensajes de prueba a Telegram?</b>
          <span>Llegan a los grupos reales, marcados como PRUEBA. Tarda cerca de {Math.ceil(totalEnvios * 1.2)} segundos (Telegram limita la velocidad).</span>
          <div><button className="btn btn-primary btn-sm" onClick={enviar}>Sí, enviar</button> <button className="btn btn-ghost btn-sm" onClick={() => setConfirmar(false)}>Cancelar</button></div>
        </div>
      )}
      {incompletos.map(d => (
        <div key={d.id} className="pa-incompleto">
          <span><b>{d.nombre}</b> recibe {todos.filter(ev => (d.eventos || []).includes(ev)).length} de {todos.length} avisos.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => activarTodos(d)}>Que reciba todos</button>
        </div>
      ))}
      {resultado && (
        <TarjetasResumen items={[
          { key: 'ok', icono: CheckCircle2, etiqueta: resultado.modo === 'simulado' ? 'Registrados (simulado)' : 'Llegaron a Telegram', valor: resultado.resultados.filter(x => salio(x.estado)).length, tono: 'ok' },
          { key: 'mal', icono: XCircle, etiqueta: 'Con error', valor: resultado.resultados.filter(x => x.estado === 'error').length, tono: resultado.resultados.some(x => x.estado === 'error') ? 'rojo' : 'neutro' },
          { key: 'sin', icono: MinusCircle, etiqueta: 'Avisos que no llegan a ningún grupo', valor: sinDestino.length, tono: sinDestino.length ? 'ambar' : 'ok' },
        ]} />
      )}
      <div className="pa-lista">
        {muestras.map(m => (
          <div key={m.evento} className="pa-fila">
            <button type="button" className="pa-cab" onClick={() => setAbierto(abierto === m.evento ? null : m.evento)} aria-expanded={abierto === m.evento}>
              {abierto === m.evento ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <b>{m.nombre}</b>
              <span className="pa-destinos">
                {m.destinos.length === 0
                  ? <Indicador tono="ambar">No llega a ningún grupo</Indicador>
                  : m.destinos.map(d => {
                    const r = estadoDe(m.evento, d.id);
                    const tono = !r ? 'info' : salio(r.estado) ? 'ok' : r.estado === 'error' ? 'rojo' : 'neutro';
                    return <Indicador key={d.id} tono={tono} title={r?.error || tipos[d.tipo] || d.tipo}>{d.nombre}{r ? (salio(r.estado) ? ' ✓' : r.estado === 'error' ? ' ✗' : '') : ''}</Indicador>;
                  })}
              </span>
            </button>
            {abierto === m.evento && (
              <div className="pa-textos">
                {m.textos.map(t => (
                  <div key={t.tipo} className="pa-texto">
                    <small>Así le llega a un grupo «{tipos[t.tipo] || t.tipo}»</small>
                    <pre>{plano(t.texto)}</pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </Seccion>
  );
}
