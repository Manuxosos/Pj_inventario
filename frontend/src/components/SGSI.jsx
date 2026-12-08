// Módulo SGSI: lo que hace falta para armar el Sistema de Gestión de
// Seguridad de la Información, a la vista.
//  · Resumen: pirámide 3D (políticas → procesos → procedimientos → roles) con
//    cuánto falta en cada capa.
//  · Estructura funcional: organigrama de roles con su sensibilidad, misión,
//    funciones, información y accesos.
//  · Documentos: gestor de políticas, procesos y procedimientos (crear, editar,
//    aprobar y ver; los que tienen pasos se dibujan como flujo y escena 3D).
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, createElement } from 'react';
import {
  Layers, Network, FileStack, Landmark, Workflow, ListChecks, Users, Plus, Pencil, Trash2,
  Crown, Briefcase, Building2, Target, UserCog, Headset, Server, KeyRound, Code2, ShieldCheck,
  Scale, Eye, Shield, AlertTriangle, CheckCircle2, CircleDashed, ArrowUpRight, Sparkles,
} from 'lucide-react';
import ProcedimientoVisor from './ProcedimientoVisor';
import ConfirmModal from './ConfirmModal';
import { parseProcedimiento } from './procedimiento';
import {
  getRolesSgsi, getAreasSgsi, crearRolSgsi, actualizarRolSgsi, borrarRolSgsi,
  getSeguridadProcedimientos, crearDocumentoSgsi, actualizarDocumentoSgsi, borrarDocumentoSgsi,
  getSeguridadControles,
} from '../api';
import './SGSI.css';

const errorDe = (e, porDefecto) => e?.response?.data?.error || porDefecto;
const lista = (txt) => String(txt || '').split(/\s*,\s*/).map(x => x.trim()).filter(Boolean);

// ── Catálogos de presentación ────────────────────────────────────────────
const SENSIBILIDAD = {
  critica: { label: 'Crítica', color: 'var(--neon-pink)', ayuda: 'Administra sistemas, tiene acceso físico a la infraestructura, puede cambiar permisos o borrar rastros.' },
  alta:    { label: 'Alta',    color: 'var(--neon-amber)', ayuda: 'Accede a datos masivos de clientes, información del personal o financiera.' },
  media:   { label: 'Media',   color: 'var(--neon-cyan)', ayuda: 'Accede a datos limitados a su tarea.' },
  baja:    { label: 'Baja',    color: 'var(--neon-green)', ayuda: 'No accede a ninguna información.' },
  '':      { label: 'Sin definir', color: 'var(--text-muted)', ayuda: 'Todavía no se evaluó.' },
};
const TIPOS_DOC = {
  politica:      { label: 'Política',      plural: 'Políticas',      Icono: Landmark,   color: 'var(--neon-purple)', ayuda: 'Qué se exige y por qué. La aprueba la dirección.' },
  proceso:       { label: 'Proceso',       plural: 'Procesos',       Icono: Workflow,   color: 'var(--neon-cyan)',   ayuda: 'Cómo encaja cada actividad, de punta a punta.' },
  procedimiento: { label: 'Procedimiento', plural: 'Procedimientos', Icono: ListChecks, color: 'var(--neon-green)',  ayuda: 'Los pasos concretos, uno por uno.' },
};
const ESTADOS_DOC = {
  borrador: { label: 'Borrador',    color: 'var(--text-muted)' },
  revision: { label: 'En revisión', color: 'var(--neon-amber)' },
  aprobado: { label: 'Aprobado',    color: 'var(--neon-green)' },
};
const ICONOS_ROL = [
  [/director/i, Crown], [/gerente/i, Briefcase], [/sede/i, Building2], [/proyecto/i, Target],
  [/head|leader/i, UserCog], [/agente/i, Headset], [/jefe de it|t[eé]cnico/i, Server],
  [/identidad|correo/i, KeyRound], [/desarroll/i, Code2], [/ciso|responsable de seguridad/i, ShieldCheck],
  [/dpo/i, Scale], [/personal de seguridad/i, Eye], [/seguridad/i, Shield],
];
// Áreas de la empresa (las mismas que valida el servidor)
const AREAS_POR_DEFECTO = ['Dirección', 'Operaciones', 'Correos', 'CRM', 'Telefonía', 'Infraestructura / IT', 'Seguridad'];
const iconoRol = (nombre) => (ICONOS_ROL.find(([re]) => re.test(nombre)) || [null, Users])[1];
const CAMPOS_ROL = ['mision', 'funciones', 'informacion', 'accesos', 'sensibilidad'];
const completitud = (r) => CAMPOS_ROL.filter(k => String(r[k] || '').trim()).length + (r.reporta_a?.length ? 1 : 0);
const TOTAL_CAMPOS = CAMPOS_ROL.length + 1;

const PLANTILLAS = {
  politica: `# Política de …

> Objetivo: …

## Alcance
- A quién y a qué aplica.

## Lineamientos
- **Regla 1**: …
- **Regla 2**: …

## Responsables
- **Aprueba**: Gerente de Operaciones
- **Hace cumplir**: …

## Incumplimiento
- Qué pasa si no se cumple.`,
  proceso: `# Proceso de …

> Para qué existe este proceso.

## 1. Inicio - Qué lo dispara
- **Entrada**: …

## 2. Actividad principal
- **Responsable**: …

## 3. Decisión: ¿Se cumple la condición?
- **Camino "Sí"**: pasa al paso 4
- **Camino "No"**: vuelve al paso 2

## 4. Fin del proceso
- **Salida**: …`,
  procedimiento: `# Procedimiento: …

> Procedimiento operativo.

## 1. Inicio - Solicitud
- **Canal**: …

## 2. Primer paso
- **Qué hacer**: …

## 3. Fin del proceso
- **Registro**: dejar constancia en …`,
};

// ── Pirámide 3D del SGSI ──────────────────────────────────────────────────
const COS = 0.866, SIN = 0.5;
const iso = (x, y, z) => [(x - y) * COS, (x + y) * SIN - z];
const pts = (...ps) => ps.map(p => p.join(',')).join(' ');

export function Piramide({ capas, onElegir, onVer, activo }) {
  // capas: de abajo hacia arriba [{ key, nombre, n, ok, color, Icono }]
  const ALTO = 26, SEP = 14, BASE = 230, PASO = 40;
  const total = capas.length * (ALTO + SEP);
  return (
    <svg className="sg-pir" viewBox={`-212 ${-total + 20} 640 ${total + BASE}`} role="group" aria-label="Pirámide del SGSI">
      {capas.map((c, i) => {
        const w = BASE - i * PASO, o = (BASE - w) / 2;
        const z0 = i * (ALTO + SEP), z1 = z0 + ALTO;
        const a = o, b = o + w;
        const [lx, ly] = iso(b, (a + b) / 2, (z0 + z1) / 2);
        return (
          <g key={c.key} className={`sg-pir-capa ${activo === c.key ? 'sg-pir-activa' : ''}`} style={{ '--c': c.color, '--i': i }} role="button" tabIndex={0}
            onClick={() => onElegir(c.key)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onElegir(c.key)}
            onMouseEnter={onVer && (() => onVer(c.key))} onFocus={onVer && (() => onVer(c.key))}
            aria-label={`${c.nombre}: ${c.n}`}>
            <polygon className="sg-pir-izq" points={pts(iso(a, b, z0), iso(b, b, z0), iso(b, b, z1), iso(a, b, z1))} />
            <polygon className="sg-pir-der" points={pts(iso(b, a, z0), iso(b, b, z0), iso(b, b, z1), iso(b, a, z1))} />
            <polygon className="sg-pir-sup" points={pts(iso(a, a, z1), iso(b, a, z1), iso(b, b, z1), iso(a, b, z1))} />
            <line className="sg-pir-guia" x1={lx + 4} y1={ly} x2={214} y2={ly} />
            <g transform={`translate(220 ${ly})`}>
              <text className="sg-pir-nombre" y="-3">{c.nombre}</text>
              <text className="sg-pir-n" y="13">{c.n} · {c.ok}</text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

// Leyenda de colores del organigrama (sensibilidad de cada rol)
export function LeyendaSensibilidad() {
  return (
    <div className="gob-leyenda" aria-label="Color: sensibilidad de la información que maneja el rol">
      {Object.entries(SENSIBILIDAD).map(([k, v]) => <span key={k || 'nd'} style={{ '--c': v.color }} title={v.ayuda}><i /> {v.label}</span>)}
    </div>
  );
}

// ── Organigrama ───────────────────────────────────────────────────────────
function niveles(roles) {
  const porId = new Map(roles.map(r => [r.id, r]));
  const memo = new Map();
  const nivel = (r, visto = new Set()) => {
    if (memo.has(r.id)) return memo.get(r.id);
    if (visto.has(r.id)) return 0;
    visto.add(r.id);
    const sup = (r.reporta_a || []).map(id => porId.get(id)).filter(Boolean);
    const n = sup.length ? Math.max(...sup.map(s => nivel(s, visto))) + 1 : 0;
    memo.set(r.id, n);
    return n;
  };
  const filas = [];
  for (const r of roles) { const n = nivel(r); (filas[n] ||= []).push(r); }
  return filas.filter(Boolean);
}

export function Organigrama({ roles, onAbrir }) {
  const caja = useRef(null);
  const [lineas, setLineas] = useState([]);
  const filas = useMemo(() => niveles(roles), [roles]);

  const medir = useCallback(() => {
    const c = caja.current;
    if (!c) return;
    const pos = new Map();
    c.querySelectorAll('[data-rol]').forEach(el => {
      pos.set(Number(el.dataset.rol), { x: el.offsetLeft + el.offsetWidth / 2, top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight });
    });
    const ls = [];
    for (const r of roles) for (const s of r.reporta_a || []) {
      const a = pos.get(s), b = pos.get(r.id);
      if (!a || !b) continue;
      const my = (a.bottom + b.top) / 2;
      ls.push({ k: `${s}-${r.id}`, d: `M${a.x},${a.bottom} C${a.x},${my} ${b.x},${my} ${b.x},${b.top}`, sens: r.sensibilidad });
    }
    setLineas(ls);
  }, [roles]);

  useLayoutEffect(() => {
    medir();
    const ro = new ResizeObserver(medir);
    if (caja.current) ro.observe(caja.current);
    return () => ro.disconnect();
  }, [medir]);

  return (
    <div className="sg-org-escena">
      <div className="sg-org" ref={caja}>
        <svg className="sg-org-lineas" aria-hidden="true">
          {lineas.map(l => <path key={l.k} d={l.d} style={{ '--c': SENSIBILIDAD[l.sens || ''].color }} />)}
        </svg>
        {filas.map((fila, i) => (
          <div key={i} className="sg-org-fila">
            {fila.map(r => {
              const s = SENSIBILIDAD[r.sensibilidad || ''];
              const comp = completitud(r);
              return (
                <button key={r.id} data-rol={r.id} className={`sg-rol ${comp < TOTAL_CAMPOS ? 'incompleto' : ''}`} style={{ '--c': s.color }} onClick={() => onAbrir(r)}>
                  <span className="sg-rol-cubo" aria-hidden="true">{createElement(iconoRol(r.nombre), { size: 20 })}</span>
                  {r.area && <span className="sg-rol-area">{r.area}</span>}
                  <b>{r.nombre}</b>
                  {r.titulares && <span className="sg-rol-titulares" title="Titulares">{r.titulares}</span>}
                  <span className="sg-rol-sens">{s.label}</span>
                  <span className="sg-rol-barra" aria-label={`${comp} de ${TOTAL_CAMPOS} datos`}><i style={{ width: `${(comp / TOTAL_CAMPOS) * 100}%` }} /></span>
                  {r.nuevo && <span className="sg-rol-nuevo">Nuevo</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function Chips({ texto, vacio = 'Por completar' }) {
  const items = lista(texto);
  if (!items.length) return <span className="sg-falta">{vacio}</span>;
  return <span className="sg-chips">{items.map(x => <span key={x} className={`sg-chip ${x.endsWith('?') ? 'duda' : ''}`} title={x.endsWith('?') ? 'Por confirmar' : undefined}>{x}</span>)}</span>;
}

export function FichaRol({ rol, roles, areas, onClose, onGuardado, toast }) {
  const nuevo = !rol.id;
  const [editando, setEditando] = useState(nuevo);
  const [f, setF] = useState({ nombre: '', area: '', titulares: '', mision: '', funciones: '', reporta_a: [], informacion: '', accesos: '', sensibilidad: '', nota: '', nuevo: false, ...rol });
  const [borrar, setBorrar] = useState(false);
  const s = SENSIBILIDAD[f.sensibilidad || ''];
  const nombreDe = (id) => roles.find(r => r.id === id)?.nombre || '—';
  const dependen = roles.filter(r => r.reporta_a?.includes(rol.id));

  const guardar = async (e) => {
    e.preventDefault();
    try {
      if (nuevo) await crearRolSgsi(f); else await actualizarRolSgsi(rol.id, f);
      toast(nuevo ? 'Rol creado' : 'Rol guardado');
      onGuardado();
    } catch (err) { toast(errorDe(err, 'No se pudo guardar'), 'error'); }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box sg-ficha" style={{ '--c': s.color }}>
        <div className="modal-header">
          <div className="sg-ficha-cab">
            <span className="sg-rol-cubo grande">{createElement(iconoRol(f.nombre || ''), { size: 26 })}</span>
            <div>
              <h2>{nuevo ? 'Nuevo rol' : f.nombre}</h2>
              {f.area && <span className="sg-rol-area">{f.area}</span>} <span className="sg-rol-sens">Sensibilidad {s.label}</span>{f.nota && <small className="sg-nota">{f.nota}</small>}
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        {!editando ? (
          <div className="modal-body sg-ficha-ver">
            <dl>
              <dt>Área</dt><dd>{f.area || <span className="sg-falta">Sin área</span>}</dd>
              <dt>Titulares</dt><dd>{lista(f.titulares).length ? <Chips texto={f.titulares} /> : <span className="sg-falta">Sin nombrar</span>}</dd>
              <dt>Misión</dt><dd>{f.mision || <span className="sg-falta">Por completar</span>}</dd>
              <dt>Reporta a</dt><dd>{f.reporta_a.length ? <span className="sg-chips">{f.reporta_a.map(id => <span key={id} className="sg-chip">{nombreDe(id)}</span>)}</span> : <span className="sg-falta">Nadie (o por definir)</span>}</dd>
              {dependen.length > 0 && <><dt>Le reportan</dt><dd><span className="sg-chips">{dependen.map(d => <span key={d.id} className="sg-chip">{d.nombre}</span>)}</span></dd></>}
              <dt>Funciones</dt><dd><Chips texto={f.funciones} /></dd>
              <dt>Información que maneja</dt><dd><Chips texto={f.informacion} /></dd>
              <dt>Accesos</dt><dd><Chips texto={f.accesos} /></dd>
              <dt>Sensibilidad</dt><dd>{s.ayuda}</dd>
            </dl>
            <p className="sg-ayuda">Los que terminan en "?" están por confirmar.</p>
            <div className="modal-footer">
              <button className="btn btn-danger btn-sm" onClick={() => setBorrar(true)}><Trash2 size={14} /> Eliminar</button>
              <button className="btn btn-primary" onClick={() => setEditando(true)}><Pencil size={14} /> Editar</button>
            </div>
          </div>
        ) : (
          <form className="modal-body sg-form" onSubmit={guardar}>
            <label>Nombre del rol<input className="form-input" value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></label>
            <div className="sg-fila">
              <label className="sg-crece">Área
                <select className="form-input" value={f.area || ''} onChange={e => setF({ ...f, area: e.target.value })}>
                  <option value="">Sin área</option>
                  {areas.map(a => <option key={a} value={a}>{a}</option>)}
                </select>
              </label>
              <label className="sg-crece">Titulares <small>(nombres, separados por coma)</small>
                <input className="form-input" value={f.titulares || ''} onChange={e => setF({ ...f, titulares: e.target.value })} placeholder="Ej.: Klaus, Victor" />
              </label>
            </div>
            <label>Misión<textarea className="form-input" rows={2} value={f.mision} onChange={e => setF({ ...f, mision: e.target.value })} /></label>
            <fieldset>
              <legend>Reporta a</legend>
              <div className="sg-checks">
                {roles.filter(r => r.id !== rol.id).map(r => (
                  <label key={r.id} className="sg-check">
                    <input type="checkbox" checked={f.reporta_a.includes(r.id)}
                      onChange={e => setF({ ...f, reporta_a: e.target.checked ? [...f.reporta_a, r.id] : f.reporta_a.filter(x => x !== r.id) })} />
                    {r.nombre}
                  </label>
                ))}
              </div>
            </fieldset>
            <label>Funciones <small>(separadas por coma)</small><textarea className="form-input" rows={3} value={f.funciones} onChange={e => setF({ ...f, funciones: e.target.value })} /></label>
            <label>Información que maneja <small>(separada por coma)</small><textarea className="form-input" rows={2} value={f.informacion} onChange={e => setF({ ...f, informacion: e.target.value })} /></label>
            <label>Accesos <small>(separados por coma; "?" = por confirmar)</small><textarea className="form-input" rows={2} value={f.accesos} onChange={e => setF({ ...f, accesos: e.target.value })} /></label>
            <fieldset>
              <legend>Sensibilidad</legend>
              <div className="sg-sens-opciones">
                {Object.entries(SENSIBILIDAD).map(([k, v]) => (
                  <label key={k} className={`sg-sens-op ${f.sensibilidad === k ? 'activo' : ''}`} style={{ '--c': v.color }} title={v.ayuda}>
                    <input type="radio" name="sens" checked={f.sensibilidad === k} onChange={() => setF({ ...f, sensibilidad: k })} />{v.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label>Nota<input className="form-input" value={f.nota} onChange={e => setF({ ...f, nota: e.target.value })} placeholder="Ej.: escala a Alta si tiene datos financieros" /></label>
            <label className="sg-check"><input type="checkbox" checked={f.nuevo} onChange={e => setF({ ...f, nuevo: e.target.checked })} /> Es un rol nuevo (todavía no existe en la empresa)</label>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => (nuevo ? onClose() : setEditando(false))}>Cancelar</button>
              <button type="submit" className="btn btn-primary">Guardar</button>
            </div>
          </form>
        )}
      </div>
      {borrar && (
        <ConfirmModal title="Eliminar rol" message={`¿Eliminar "${f.nombre}"? Los roles que le reportaban quedan sin superior.`}
          onCancel={() => setBorrar(false)}
          onConfirm={async () => {
            try { await borrarRolSgsi(rol.id); toast('Rol eliminado'); onGuardado(); }
            catch (err) { toast(errorDe(err, 'No se pudo eliminar'), 'error'); }
          }} />
      )}
    </div>
  );
}

// ── Documentos ────────────────────────────────────────────────────────────
export function TextoDoc({ contenido }) {
  // Vista simple de texto: títulos, citas, viñetas y negritas
  return (
    <div className="sg-texto">
      {String(contenido || '').split('\n').map((l, i) => {
        const neg = (t) => t.split(/(\*\*[^*]+\*\*)/).map((p, j) => (p.startsWith('**') ? <b key={j}>{p.slice(2, -2)}</b> : p));
        if (/^#\s/.test(l)) return <h3 key={i}>{l.slice(2)}</h3>;
        if (/^##+\s/.test(l)) return <h4 key={i}>{l.replace(/^##+\s/, '')}</h4>;
        if (/^>\s?/.test(l)) return <blockquote key={i}>{neg(l.replace(/^>\s?/, ''))}</blockquote>;
        if (/^\s*[-*]\s/.test(l)) return <li key={i}>{neg(l.replace(/^\s*[-*]\s/, ''))}</li>;
        if (!l.trim()) return <br key={i} />;
        return <p key={i}>{neg(l)}</p>;
      })}
    </div>
  );
}

function VisorDoc({ doc, docs, roles, onClose, onEditar }) {
  const t = TIPOS_DOC[doc.tipo] || TIPOS_DOC.procedimiento;
  const e = ESTADOS_DOC[doc.estado] || ESTADOS_DOC.borrador;
  const pasos = parseProcedimiento(doc.contenido).nodos.filter(n => !n.virtual).length;
  const padre = docs.find(d => d.id === doc.padre_id);
  const hijos = docs.filter(d => d.padre_id === doc.id);
  const resp = roles.find(r => r.id === doc.responsable_rol_id);
  const [vista, setVista] = useState(pasos >= 2 ? 'flujo' : 'texto');
  return (
    <div className="modal-overlay" onClick={ev => ev.target === ev.currentTarget && onClose()}>
      <div className="modal-box sg-visor" style={{ '--c': t.color }}>
        <div className="modal-header">
          <div className="sg-ficha-cab">
            <span className="sg-doc-icono"><t.Icono size={24} /></span>
            <div>
              <h2>{doc.titulo}</h2>
              <div className="sg-doc-meta">
                <span className="sg-tipo">{t.label}</span>
                {doc.codigo && <span className="mono">{doc.codigo}</span>}
                <span>v{doc.version}</span>
                <span className="sg-estado" style={{ '--e': e.color }}>{e.label}</span>
                {resp && <span><Users size={12} /> {resp.nombre}</span>}
              </div>
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="modal-body">
          {doc.objetivo && <p className="sg-objetivo"><Target size={14} /> {doc.objetivo}</p>}
          {(padre || hijos.length > 0) && (
            <p className="sg-relacion">
              {padre && <>Depende de <b>{padre.titulo}</b>. </>}
              {hijos.length > 0 && <>Lo bajan a tierra: {hijos.map(h => <span key={h.id} className="sg-chip">{h.titulo}</span>)}</>}
            </p>
          )}
          {pasos >= 2 && (
            <div className="sg-tabs sg-visor-tabs" role="tablist">
              <button role="tab" aria-selected={vista === 'flujo'} className={vista === 'flujo' ? 'activo' : ''} onClick={() => setVista('flujo')}><Workflow size={14} /> Flujo y 3D</button>
              <button role="tab" aria-selected={vista === 'texto'} className={vista === 'texto' ? 'activo' : ''} onClick={() => setVista('texto')}><FileStack size={14} /> Texto</button>
            </div>
          )}
          {vista === 'flujo' ? <ProcedimientoVisor procedimiento={doc} /> : <TextoDoc contenido={doc.contenido} />}
          <div className="modal-footer">
            <button className="btn btn-primary" onClick={onEditar}><Pencil size={14} /> Editar</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function EditorDoc({ doc, docs, roles, onClose, onGuardado, toast }) {
  const nuevo = !doc.id;
  const [f, setF] = useState({ tipo: 'procedimiento', titulo: '', codigo: '', estado: 'borrador', version: '1.0', objetivo: '', responsable_rol_id: '', padre_id: '', contenido: '', ...doc });
  const [borrar, setBorrar] = useState(false);
  const pasos = parseProcedimiento(f.contenido).nodos.filter(n => !n.virtual).length;
  // Un proceso cuelga de una política; un procedimiento, de un proceso
  const padres = docs.filter(d => d.id !== doc.id && (f.tipo === 'proceso' ? d.tipo === 'politica' : f.tipo === 'procedimiento' ? d.tipo === 'proceso' : false));

  const guardar = async (e) => {
    e.preventDefault();
    try {
      if (nuevo) await crearDocumentoSgsi(f); else await actualizarDocumentoSgsi(doc.id, f);
      toast(nuevo ? 'Documento creado' : 'Documento guardado');
      onGuardado();
    } catch (err) { toast(errorDe(err, 'No se pudo guardar'), 'error'); }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <form className="modal-box sg-editor" onSubmit={guardar}>
        <div className="modal-header">
          <h2>{nuevo ? 'Nuevo documento' : 'Editar documento'}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="modal-body sg-form">
          <div className="sg-tipos">
            {Object.entries(TIPOS_DOC).map(([k, t]) => (
              <button type="button" key={k} className={`sg-tipo-op ${f.tipo === k ? 'activo' : ''}`} style={{ '--c': t.color }}
                onClick={() => setF({ ...f, tipo: k, padre_id: '', contenido: !f.contenido.trim() || Object.values(PLANTILLAS).includes(f.contenido) ? PLANTILLAS[k] : f.contenido })}>
                <t.Icono size={20} /><b>{t.label}</b><small>{t.ayuda}</small>
              </button>
            ))}
          </div>
          <div className="sg-fila">
            <label className="sg-crece">Título<input className="form-input" value={f.titulo} onChange={e => setF({ ...f, titulo: e.target.value })} required /></label>
            <label>Código<input className="form-input mono" value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} placeholder="POL-01" /></label>
            <label>Versión<input className="form-input mono" value={f.version} onChange={e => setF({ ...f, version: e.target.value })} /></label>
          </div>
          <label>Objetivo<input className="form-input" value={f.objetivo} onChange={e => setF({ ...f, objetivo: e.target.value })} placeholder="Para qué sirve, en una frase" /></label>
          <div className="sg-fila">
            <label className="sg-crece">Responsable
              <select className="form-input" value={f.responsable_rol_id || ''} onChange={e => setF({ ...f, responsable_rol_id: e.target.value })}>
                <option value="">Sin responsable</option>
                {roles.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
            </label>
            {f.tipo !== 'politica' && (
              <label className="sg-crece">Depende de
                <select className="form-input" value={f.padre_id || ''} onChange={e => setF({ ...f, padre_id: e.target.value })}>
                  <option value="">Ninguno</option>
                  {padres.map(d => <option key={d.id} value={d.id}>{d.codigo ? `${d.codigo} · ` : ''}{d.titulo}</option>)}
                </select>
              </label>
            )}
            <label>Estado
              <select className="form-input" value={f.estado} onChange={e => setF({ ...f, estado: e.target.value })}>
                {Object.entries(ESTADOS_DOC).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
          </div>
          <label>
            <span className="sg-label-fila">Contenido
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, contenido: PLANTILLAS[f.tipo] })}><Sparkles size={12} /> Usar plantilla</button>
            </span>
            <textarea className="form-input mono sg-contenido" rows={14} value={f.contenido} onChange={e => setF({ ...f, contenido: e.target.value })} spellCheck="false" />
          </label>
          <p className="sg-ayuda">
            Escribe los pasos como <code>## 1. Título</code> con viñetas debajo y se dibujan solos como flujo y escena 3D.
            Para una decisión: <code>## 3. Decisión: ¿…?</code> con <code>- **Camino "Sí"**: pasa al paso 4</code>.
            {pasos >= 2 && <> Ahora tiene <b>{pasos} pasos</b>.</>}
          </p>
          <div className="modal-footer">
            {!nuevo && <button type="button" className="btn btn-danger btn-sm" onClick={() => setBorrar(true)}><Trash2 size={14} /> Eliminar</button>}
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary">Guardar</button>
          </div>
        </div>
      </form>
      {borrar && (
        <ConfirmModal title="Eliminar documento" message={`¿Eliminar "${f.titulo}"? Esto no se puede deshacer.`}
          onCancel={() => setBorrar(false)}
          onConfirm={async () => {
            try { await borrarDocumentoSgsi(doc.id); toast('Documento eliminado'); onGuardado(); }
            catch (err) { toast(errorDe(err, 'No se pudo eliminar'), 'error'); }
          }} />
      )}
    </div>
  );
}

function TarjetaDoc({ d, roles, onAbrir }) {
  const t = TIPOS_DOC[d.tipo] || TIPOS_DOC.procedimiento;
  const e = ESTADOS_DOC[d.estado] || ESTADOS_DOC.borrador;
  const resp = roles.find(r => r.id === d.responsable_rol_id);
  const pasos = parseProcedimiento(d.contenido).nodos.filter(n => !n.virtual).length;
  return (
    <button className="card sg-doc" style={{ '--c': t.color }} onClick={() => onAbrir(d)}>
      <span className="sg-doc-icono"><t.Icono size={20} /></span>
      <span className="sg-doc-txt">
        <b>{d.titulo.replace(/^Procedimiento:\s*/i, '')}</b>
        <small>{d.codigo && <span className="mono">{d.codigo} · </span>}v{d.version}{pasos >= 2 && ` · ${pasos} pasos`}{resp && ` · ${resp.nombre}`}</small>
      </span>
      <span className="sg-estado" style={{ '--e': e.color }}>{e.label}</span>
    </button>
  );
}

function Documentos({ docs, roles, tipo, setTipo, onAbrir, onNuevo }) {
  const visibles = tipo ? docs.filter(d => d.tipo === tipo) : docs;
  // Árbol: cada política con sus procesos y cada proceso con sus procedimientos
  const hijos = (id, tp) => visibles.filter(d => d.padre_id === id && d.tipo === tp);
  const sueltos = visibles.filter(d => d.tipo !== 'politica' && !docs.some(p => p.id === d.padre_id));
  return (
    <div className="sg-docs">
      <div className="sg-docs-barra">
        <div className="sg-tabs" role="tablist" aria-label="Tipo de documento">
          <button role="tab" aria-selected={!tipo} className={!tipo ? 'activo' : ''} onClick={() => setTipo('')}><FileStack size={14} /> Todos <span className="sg-tab-n">{docs.length}</span></button>
          {Object.entries(TIPOS_DOC).map(([k, t]) => (
            <button key={k} role="tab" aria-selected={tipo === k} className={tipo === k ? 'activo' : ''} onClick={() => setTipo(k)}>
              <t.Icono size={14} /> {t.plural} <span className="sg-tab-n">{docs.filter(d => d.tipo === k).length}</span>
            </button>
          ))}
        </div>
        <button className="btn btn-primary btn-sm" onClick={onNuevo}><Plus size={14} /> Nuevo documento</button>
      </div>

      {visibles.length === 0 && <div className="card table-empty"><p>Todavía no hay {tipo ? TIPOS_DOC[tipo].plural.toLowerCase() : 'documentos'}. Crea el primero con "Nuevo documento".</p></div>}

      {tipo && visibles.length > 0 && (
        <div className="sg-grilla">{visibles.map(d => <TarjetaDoc key={d.id} d={d} roles={roles} onAbrir={onAbrir} />)}</div>
      )}

      {!tipo && visibles.filter(d => d.tipo === 'politica').map(pol => (
        <section key={pol.id} className="sg-rama">
          <TarjetaDoc d={pol} roles={roles} onAbrir={onAbrir} />
          <div className="sg-rama-hijos">
            {hijos(pol.id, 'proceso').map(pr => (
              <div key={pr.id} className="sg-rama">
                <TarjetaDoc d={pr} roles={roles} onAbrir={onAbrir} />
                <div className="sg-rama-hijos">{hijos(pr.id, 'procedimiento').map(pc => <TarjetaDoc key={pc.id} d={pc} roles={roles} onAbrir={onAbrir} />)}</div>
              </div>
            ))}
          </div>
        </section>
      ))}
      {!tipo && sueltos.length > 0 && (
        <>
          <p className="sg-sub">Sin política o proceso arriba</p>
          <div className="sg-grilla">
            {sueltos.map(d => (
              <div key={d.id} className="sg-rama">
                <TarjetaDoc d={d} roles={roles} onAbrir={onAbrir} />
                {d.tipo === 'proceso' && <div className="sg-rama-hijos">{hijos(d.id, 'procedimiento').map(pc => <TarjetaDoc key={pc.id} d={pc} roles={roles} onAbrir={onAbrir} />)}</div>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Página ────────────────────────────────────────────────────────────────
export default function SGSI({ showToast }) {
  const [vista, setVista] = useState('resumen');
  const [roles, setRoles] = useState(null);
  const [docs, setDocs] = useState(null);
  const [controles, setControles] = useState([]);
  const [tipo, setTipo] = useState('');
  const [rolAbierto, setRolAbierto] = useState(null);
  const [docAbierto, setDocAbierto] = useState(null);
  const [docEditando, setDocEditando] = useState(null);
  const [areas, setAreas] = useState(AREAS_POR_DEFECTO);
  const [areaSel, setAreaSel] = useState('');
  const toast = showToast || (() => {});

  const cargar = useCallback(() => {
    getRolesSgsi().then(setRoles).catch(() => setRoles([]));
    getAreasSgsi().then(a => a?.length && setAreas(a)).catch(() => {});
    getSeguridadProcedimientos().then(setDocs).catch(() => setDocs([]));
    getSeguridadControles().then(setControles).catch(() => {});
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  if (!roles || !docs) return <p className="tab-suspense-fallback">Cargando…</p>;

  const cuenta = (tp) => docs.filter(d => d.tipo === tp);
  const aprob = (ds) => ds.filter(d => d.estado === 'aprobado').length;
  const rolesCompletos = roles.filter(r => completitud(r) === TOTAL_CAMPOS).length;
  const ctrlOk = controles.filter(c => c.estado === 'implementado').length;
  const capas = [
    { key: 'roles', nombre: 'Roles y responsables', n: `${roles.length} roles`, ok: `${rolesCompletos} completos`, color: 'var(--neon-amber)' },
    { key: 'procedimiento', nombre: 'Procedimientos', n: `${cuenta('procedimiento').length}`, ok: `${aprob(cuenta('procedimiento'))} aprobados`, color: TIPOS_DOC.procedimiento.color },
    { key: 'proceso', nombre: 'Procesos', n: `${cuenta('proceso').length}`, ok: `${aprob(cuenta('proceso'))} aprobados`, color: TIPOS_DOC.proceso.color },
    { key: 'politica', nombre: 'Políticas', n: `${cuenta('politica').length}`, ok: `${aprob(cuenta('politica'))} aprobadas`, color: TIPOS_DOC.politica.color },
  ];
  const elegirCapa = (k) => { if (k === 'roles') setVista('roles'); else { setTipo(k); setVista('docs'); } };
  const pendientes = [
    ...roles.filter(r => completitud(r) < TOTAL_CAMPOS).slice(0, 6).map(r => ({ k: `r${r.id}`, txt: `Completar el rol "${r.nombre}"`, ir: () => setRolAbierto(r), Icono: iconoRol(r.nombre) })),
    ...(cuenta('politica').length === 0 ? [{ k: 'pol', txt: 'Crear la primera política (ej.: Política de seguridad de la información)', ir: () => setDocEditando({ tipo: 'politica', contenido: PLANTILLAS.politica }), Icono: Landmark }] : []),
    ...docs.filter(d => d.estado !== 'aprobado').slice(0, 4).map(d => ({ k: `d${d.id}`, txt: `Aprobar "${d.titulo}"`, ir: () => setDocAbierto(d), Icono: TIPOS_DOC[d.tipo]?.Icono || FileStack })),
  ];

  return (
    <div className="sg">
      <header className="sg-cab">
        <div>
          <h2><Layers size={22} /> SGSI</h2>
          <p>Sistema de Gestión de Seguridad de la Información: quién hace qué, y qué reglas, procesos y pasos lo sostienen.</p>
        </div>
        <div className="sg-tabs" role="tablist" aria-label="Vista">
          <button role="tab" aria-selected={vista === 'resumen'} className={vista === 'resumen' ? 'activo' : ''} onClick={() => setVista('resumen')}><Layers size={14} /> Resumen</button>
          <button role="tab" aria-selected={vista === 'roles'} className={vista === 'roles' ? 'activo' : ''} onClick={() => setVista('roles')}><Network size={14} /> Estructura funcional</button>
          <button role="tab" aria-selected={vista === 'docs'} className={vista === 'docs' ? 'activo' : ''} onClick={() => setVista('docs')}><FileStack size={14} /> Documentos</button>
        </div>
      </header>

      {vista === 'resumen' && (
        <div className="sg-resumen">
          <div className="card sg-pir-card">
            <Piramide capas={capas} onElegir={elegirCapa} />
            <p className="sg-ayuda">Toca una capa para entrar. Arriba lo que se exige (políticas), abajo quién lo hace (roles).</p>
          </div>
          <div className="sg-resumen-der">
            <div className="sg-kpis">
              <div className="card sg-kpi" style={{ '--c': 'var(--neon-amber)' }}><Users size={18} /><b>{rolesCompletos}/{roles.length}</b><span>roles completos</span></div>
              <div className="card sg-kpi" style={{ '--c': 'var(--neon-green)' }}><CheckCircle2 size={18} /><b>{aprob(docs)}/{docs.length}</b><span>documentos aprobados</span></div>
              <div className="card sg-kpi" style={{ '--c': 'var(--neon-cyan)' }}><ShieldCheck size={18} /><b>{ctrlOk}/{controles.length}</b><span>controles implementados</span></div>
            </div>
            <div className="card sg-pendientes">
              <h3><AlertTriangle size={16} /> Lo siguiente para avanzar</h3>
              {pendientes.length === 0 ? <p className="sg-ayuda">Todo al día.</p> : (
                <ul>
                  {pendientes.map(p => (
                    <li key={p.k}><button onClick={p.ir}><p.Icono size={15} /><span>{p.txt}</span><ArrowUpRight size={14} /></button></li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card sg-leyenda">
              <h3>Criterio de sensibilidad</h3>
              {Object.entries(SENSIBILIDAD).filter(([k]) => k).map(([k, v]) => (
                <p key={k} style={{ '--c': v.color }}><span className="sg-punto" /> <b>{v.label}:</b> {v.ayuda}</p>
              ))}
            </div>
          </div>
        </div>
      )}

      {vista === 'roles' && (
        <>
          <div className="sg-docs-barra">
            <p className="sg-ayuda"><CircleDashed size={13} /> La barrita de cada rol muestra cuánto está completo. Las líneas van del rol a quien reporta.</p>
            <button className="btn btn-primary btn-sm" onClick={() => setRolAbierto({ area: areaSel === '__sin' ? '' : areaSel })}><Plus size={14} /> Nuevo rol</button>
          </div>
          <div className="sg-tabs sg-areas" role="tablist" aria-label="Área">
            <button role="tab" aria-selected={!areaSel} className={!areaSel ? 'activo' : ''} onClick={() => setAreaSel('')}>Todas <span className="sg-tab-n">{roles.length}</span></button>
            {[...areas, ...(roles.some(r => !r.area) ? [''] : [])].map(a => {
              const n = roles.filter(r => (r.area || '') === a).length;
              const clave = a || '__sin';
              return (
                <button key={clave} role="tab" aria-selected={areaSel === clave} className={areaSel === clave ? 'activo' : ''} onClick={() => setAreaSel(clave)}>
                  {a || 'Sin área'} <span className="sg-tab-n">{n}</span>
                </button>
              );
            })}
          </div>
          <Organigrama roles={areaSel ? roles.filter(r => (r.area || '__sin') === areaSel) : roles} onAbrir={setRolAbierto} />
        </>
      )}

      {vista === 'docs' && (
        <Documentos docs={docs} roles={roles} tipo={tipo} setTipo={setTipo} onAbrir={setDocAbierto}
          onNuevo={() => setDocEditando({ tipo: tipo || 'procedimiento', contenido: PLANTILLAS[tipo || 'procedimiento'] })} />
      )}

      {rolAbierto && (
        <FichaRol key={rolAbierto.id || 'nuevo'} rol={rolAbierto} roles={roles} areas={areas} toast={toast}
          onClose={() => setRolAbierto(null)} onGuardado={() => { setRolAbierto(null); cargar(); }} />
      )}
      {docAbierto && !docEditando && (
        <VisorDoc doc={docAbierto} docs={docs} roles={roles} onClose={() => setDocAbierto(null)}
          onEditar={() => { setDocEditando(docAbierto); setDocAbierto(null); }} />
      )}
      {docEditando && (
        <EditorDoc doc={docEditando} docs={docs} roles={roles} toast={toast}
          onClose={() => setDocEditando(null)} onGuardado={() => { setDocEditando(null); cargar(); }} />
      )}
    </div>
  );
}

