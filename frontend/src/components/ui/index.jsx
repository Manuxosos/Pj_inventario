// Kit de pantalla común (ver docs/DISENO_UX.md §4). Toda pantalla de
// Operación se arma con estas piezas para que todo se vea y se use igual:
// migas arriba, cabecera de la ficha, el siguiente paso, tarjetas de resumen,
// "qué falta aquí" y secciones apiladas. Los flujos de más de un paso usan
// FlujoGuiado.
import { useState, useEffect } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ChevronRight, ArrowRight, AlertTriangle, CheckCircle2, X, ChevronLeft } from 'lucide-react';
import './ui.css';

// Migas: [{ label, to }]; la última es donde estás (sin enlace)
export function Migas({ items }) {
  const lista = items.filter(Boolean);
  return (
    <nav className="ui-migas" aria-label="Dónde estás">
      {lista.map((it, i) => {
        const ultima = i === lista.length - 1;
        return (
          <span key={`${it.label}-${i}`} className="ui-miga">
            {ultima || !it.to
              ? <span className={ultima ? 'ui-miga-actual' : ''} aria-current={ultima ? 'page' : undefined}>{it.icono}{it.label}</span>
              : <Link to={it.to}>{it.icono}{it.label}</Link>}
            {!ultima && <ChevronRight size={13} className="ui-miga-sep" aria-hidden="true" />}
          </span>
        );
      })}
    </nav>
  );
}

// Cabecera de una ficha (agente, equipo, edificio, piso, mesa)
export function CabeceraFicha({ avatar, icono: Icono, titulo, codigo, chips, subtitulo, acciones, tono }) {
  return (
    <header className="card ui-cabecera">
      {avatar != null
        ? <span className="ui-avatar" data-tono={tono}>{avatar}</span>
        : Icono && <span className="ui-avatar ui-avatar-icono" data-tono={tono}><Icono size={22} /></span>}
      <div className="ui-cab-datos">
        <h2>{titulo} {codigo && <span className="ui-codigo">{codigo}</span>} {chips}</h2>
        {subtitulo && <div className="ui-cab-sub">{subtitulo}</div>}
      </div>
      {acciones && <div className="ui-cab-acciones">{acciones}</div>}
    </header>
  );
}

// El próximo paso del flujo en curso, resuelto ahí mismo
export function SiguientePaso({ etiqueta = 'Siguiente paso', texto, detalle, paso, total, accion, tono = 'ambar', hecho }) {
  if (hecho) {
    return (
      <div className="ui-siguiente ui-siguiente-ok">
        <CheckCircle2 size={18} /><span className="ui-sig-txt"><b>{texto}</b>{detalle && <small>{detalle}</small>}</span>
      </div>
    );
  }
  return (
    <div className={`ui-siguiente ui-siguiente-${tono}`}>
      <ArrowRight size={18} />
      <span className="ui-sig-txt">
        <small>{etiqueta}{paso ? ` · ${paso} de ${total}` : ''}</small>
        <b>{texto}</b>
        {detalle && <small>{detalle}</small>}
      </span>
      {accion && <button className="btn btn-primary btn-sm" onClick={accion.onClick}>{accion.label}</button>}
    </div>
  );
}

// Tarjetas de resumen: [{ key, icono, etiqueta, valor, detalle, tono: ok|ambar|rojo|neutro|info, onClick, activa }]
// `activa`: la tarjeta es un filtro y está elegido (aria-pressed).
export function TarjetasResumen({ items }) {
  return (
    <div className="ui-tarjetas">
      {items.map(({ key, icono: Icono, etiqueta, valor, detalle, tono = 'neutro', onClick, title, activa: activaProp, activo }) => {
        const activa = activaProp ?? activo; // se acepta `activo` o `activa`
        // Sin acción es un dato, no un botón deshabilitado (lectores de pantalla y teclado)
        const Tag = onClick ? 'button' : 'div';
        return (
          <Tag key={key} type={onClick ? 'button' : undefined} className={`ui-tarjeta ui-tono-${tono} ${activa ? 'activa' : ''}`} onClick={onClick} title={title}
            aria-pressed={onClick && activa != null ? !!activa : undefined}>
            <span className="ui-tarjeta-etq">{Icono && <Icono size={14} />} {etiqueta}</span>
            <b>{valor}</b>
            {detalle && <small className="ui-tarjeta-det">{detalle}</small>}
          </Tag>
        );
      })}
    </div>
  );
}

// Sección de una ficha (apiladas, en una sola columna)
export function Seccion({ id, icono: Icono, titulo, contador, acciones, ayuda, children }) {
  return (
    <section id={id} className="card ui-seccion">
      <div className="ui-sec-cab">
        <h3>{Icono && <Icono size={16} />} {titulo}{contador != null && <span className="ui-contador">{contador}</span>}</h3>
        {acciones && <div className="ui-sec-acciones">{acciones}</div>}
      </div>
      {ayuda && <p className="ui-ayuda">{ayuda}</p>}
      {children}
    </section>
  );
}

// "Qué falta aquí": [{ key, tono, titulo, detalle, accion }] → onElegir(item)
export function ListaPendientes({ items, activo, onElegir, vacio = 'Todo en orden aquí.' }) {
  if (!items?.length) return <div className="ui-pendientes-ok"><CheckCircle2 size={16} /> {vacio}</div>;
  return (
    <div className="ui-pendientes" role="list">
      {items.map(it => (
        <button key={it.key} type="button" role="listitem" className={`ui-pendiente ui-tono-${it.tono} ${activo === it.key ? 'activo' : ''}`}
          onClick={() => onElegir?.(it)} aria-pressed={activo === it.key}>
          <AlertTriangle size={15} />
          <span>{it.titulo}{it.detalle && <small className="ui-pendiente-detalle">{it.detalle}</small>}</span>
          {it.accion && <em>{it.accion} <ChevronRight size={13} /></em>}
        </button>
      ))}
    </div>
  );
}

// Fila de una lista que lleva a una ficha
export function FilaFicha({ to, onClick, icono, titulo, codigo, detalle, estado, children }) {
  const contenido = (
    <>
      {icono && <span className="ui-fila-icono">{icono}</span>}
      <span className="ui-fila-txt">
        <b>{titulo}{codigo && <span className="ui-codigo">{codigo}</span>}</b>
        {detalle && <small>{detalle}</small>}
      </span>
      {children && <span className="ui-fila-extra">{children}</span>}
      {estado}
      <ChevronRight size={16} className="ui-fila-ir" aria-hidden="true" />
    </>
  );
  return to
    ? <Link to={to} className="ui-fila">{contenido}</Link>
    : <button type="button" className="ui-fila" onClick={onClick}>{contenido}</button>;
}

// Indicador compacto (punto + texto) para estados en filas
export function Indicador({ tono = 'neutro', children, title }) {
  return <span className={`ui-indicador ui-tono-${tono}`} title={title}><i aria-hidden="true" />{children}</span>;
}

// Flujo guiado: pasos numerados, uno por pantalla, con resumen final.
// pasos: [{ titulo, render: () => JSX, valido: bool, falta: ['qué falta', …] }]
// Si el paso no es válido, el botón queda bloqueado y se dice por qué.
export function FlujoGuiado({ titulo, pasos, onCerrar, onFinalizar, textoFinal = 'Confirmar', resumen, tituloResumen = 'Confirmar' }) {
  const [i, setI] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  // Clic afuera o Escape no cierran de golpe: preguntan si quiere salir del
  // registro (lo escrito se perdería). Cancelar y la X sí cierran directo.
  const [salir, setSalir] = useState(false);
  useEffect(() => {
    const alTeclear = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || enviando) return;
      if (salir) setSalir(false); else setSalir(true);
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [enviando, salir]);
  const total = pasos.length + (resumen ? 1 : 0);
  const enResumen = resumen && i === pasos.length;
  const actual = pasos[i];
  const ultimo = i === total - 1;
  const siguiente = async () => {
    setError('');
    if (!ultimo) { setI(i + 1); return; }
    setEnviando(true);
    try { await onFinalizar(); } catch (e) {
      // Si quien llama no mostró el error, se muestra aquí en vez de quedar en silencio
      setError(e?.response?.data?.error || e?.message || 'No se pudo guardar. Revisa la conexión e inténtalo de nuevo.');
    } finally { setEnviando(false); }
  };
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && !enviando && setSalir(true)}>
      <div className="modal-box ui-flujo" role="dialog" aria-label={titulo}>
        {salir && (
          <div className="ui-flujo-salir" role="alertdialog" aria-label="¿Salir del registro?">
            <div className="ui-flujo-salir-caja">
              <b>¿Salir del registro?</b>
              <p>Lo que escribiste en «{titulo}» se pierde.</p>
              <div className="ui-flujo-salir-acciones">
                <button type="button" className="btn btn-primary btn-sm" autoFocus onClick={() => setSalir(false)}>Seguir aquí</button>
                <button type="button" className="btn btn-danger btn-sm" onClick={onCerrar}>Salir sin guardar</button>
              </div>
            </div>
          </div>
        )}
        <div className="modal-header">
          <h2>{titulo}</h2>
          <button className="modal-close" onClick={onCerrar} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <ol className="ui-flujo-pasos">
          {[...pasos.map(p => p.titulo), ...(resumen ? [tituloResumen] : [])].map((t, k) => (
            <li key={t} className={k === i ? 'actual' : k < i ? 'hecho' : ''}><span>{k + 1}</span>{t}</li>
          ))}
        </ol>
        <div className="modal-body">{enResumen ? resumen() : actual.render()}</div>
        {error && <p className="form-error ui-flujo-error" role="alert">{error}</p>}
        <div className="modal-footer">
          {i > 0 ? <button className="btn btn-ghost" onClick={() => { setError(''); setI(i - 1); }}><ChevronLeft size={14} /> Atrás</button> : <button className="btn btn-ghost" onClick={onCerrar}>Cancelar</button>}
          {!enResumen && actual?.valido === false && actual?.falta?.length > 0 && (
            <small className="ui-flujo-falta" role="status">Para seguir: {actual.falta.join(' · ')}</small>
          )}
          <button className="btn btn-primary" disabled={enviando || (!enResumen && actual?.valido === false)} onClick={siguiente}>
            {enviando ? 'Guardando…' : ultimo ? textoFinal : 'Siguiente'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Barra de avance: "31 de 86 listos". El color dice si falta mucho.
export function Progreso({ valor, total, etiqueta = 'listos', compacto }) {
  const pct = total ? Math.round((valor / total) * 100) : 100;
  const tono = pct >= 100 ? 'ok' : pct >= 60 ? 'ambar' : 'rojo';
  return (
    <span className={`ui-progreso ui-tono-${tono} ${compacto ? 'ui-progreso-compacto' : ''}`} title={`${valor} de ${total} ${etiqueta} (${pct}%)`}>
      <span className="ui-progreso-barra"><i style={{ width: `${pct}%` }} /></span>
      <span className="ui-progreso-txt"><b>{valor}</b> de {total} {etiqueta}</span>
    </span>
  );
}

// Fila de íconos de estado: se entiende de un vistazo qué tiene y qué le falta.
// items: [{ key, icono, tono: ok|ambar|rojo|neutro, label }]
export function Checks({ items, grande }) {
  return (
    <span className={`ui-checks ${grande ? 'ui-checks-grande' : ''}`}>
      {items.map(({ key, icono: Icono, tono = 'neutro', label, detalle, onClick }) => {
        const Tag = onClick ? 'button' : 'span';
        return (
          <Tag key={key} type={onClick ? 'button' : undefined} onClick={onClick} className={`ui-check ui-tono-${tono}`} title={detalle ? `${label}: ${detalle}` : label} aria-label={detalle ? `${label}: ${detalle}` : label}>
            <span className="ui-check-ico"><Icono size={grande ? 22 : 15} /></span>
            {grande && <small>{label}{detalle && <em>{detalle}</em>}</small>}
          </Tag>
        );
      })}
    </span>
  );
}

// Página de Operación con su ancho y separación estándar
export function Pagina({ children }) {
  return <div className="ui-pagina">{children}</div>;
}

// Pestañas de un módulo (vistas hermanas): [[ruta, etiqueta, contador?]].
// Con `valor` + `onCambio` son pestañas de la misma pantalla: [[clave, etiqueta, contador?]].
export function Pestanas({ items, etiqueta, valor, onCambio }) {
  if (onCambio) {
    return (
      <nav className="ui-pestanas" role="tablist" aria-label={etiqueta}>
        {items.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={valor === k} className={`ui-pestana ${valor === k ? 'activa' : ''}`} onClick={() => onCambio(k)}>
            {label}{n > 0 && <span className="ui-contador">{n}</span>}
          </button>
        ))}
      </nav>
    );
  }
  return (
    <nav className="ui-pestanas" aria-label={etiqueta}>
      {items.map(([to, label, n]) => (
        <NavLink key={to} to={to} end className={({ isActive }) => `ui-pestana ${isActive ? 'activa' : ''}`}>
          {label}{n > 0 && <span className="ui-contador">{n}</span>}
        </NavLink>
      ))}
    </nav>
  );
}

// Pipeline visual conectado: los pasos de un agente en una línea, unidos por
// flechas, con de quién es cada paso y la acción ahí mismo.
// nodos: [{ key, titulo, responsable, icono, tono, estado, detalle, accion: { label, onClick } }]
export function FlujoAgente({ titulo, nodos, pie }) {
  return (
    <section className="card ui-flujo-agente" aria-label={titulo}>
      <h3>{titulo}</h3>
      <ol className="ui-fa-nodos">
        {nodos.map((n, i) => {
          const Icono = n.icono;
          return (
            <li key={n.key} className={`ui-fa-nodo ui-tono-${n.tono}`}>
              <div className="ui-fa-cab">
                <span className="ui-fa-num">{i + 1}</span>
                {Icono && <Icono size={16} />}
                <b>{n.titulo}</b>
              </div>
              {n.responsable && <small className="ui-fa-resp">Le toca a: {n.responsable}</small>}
              <Indicador tono={n.tono}>{n.estado}</Indicador>
              {n.detalle && <small className="ui-fa-det">{n.detalle}</small>}
              {n.accion && <button type="button" className={`btn btn-sm ${n.tono === 'ok' ? 'btn-ghost' : 'btn-primary'}`} onClick={n.accion.onClick}>{n.accion.label}</button>}
              {i < nodos.length - 1 && <ArrowRight size={18} className="ui-fa-flecha" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
      {pie}
    </section>
  );
}
