// Ficha de un documento de Gobernanza (política, proceso o procedimiento):
// cabecera con su estado, quién es responsable, de qué depende, qué lo baja a
// tierra y el contenido (texto, o flujo y escena 3D si tiene pasos). Lo usan
// Políticas y Procesos. Editar abre el editor de SGSI.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Workflow, Pencil, ChevronLeft, FileText, Send, Undo2, Target, GitBranch } from 'lucide-react';
import { CabeceraFicha, Seccion, FilaFicha, Indicador, SiguientePaso } from '../ui';
import ProcedimientoVisor from '../ProcedimientoVisor';
import { TextoDoc } from '../SGSI';
import { parseProcedimiento } from '../procedimiento';
import { ESTADOS_DOC, RUTAS_GOB, TIPOS_DOC as TIPOS, rutaDoc as rutaDe } from './comun';
import { Filtros } from './piezas';


export default function FichaDocumento({ doc, docs, roles, onEditar, onCerrar, onEstado, volverTexto }) {
  const t = TIPOS[doc.tipo] || TIPOS.procedimiento;
  const e = ESTADOS_DOC[doc.estado] || ESTADOS_DOC.borrador;
  const pasos = parseProcedimiento(doc.contenido).nodos.filter(n => !n.virtual).length;
  const [vista, setVista] = useState(pasos >= 2 ? 'flujo' : 'texto');
  const resp = roles.find(r => r.id === doc.responsable_rol_id);
  const padre = docs.find(d => d.id === doc.padre_id);
  const hijos = docs.filter(d => d.padre_id === doc.id);
  const [cambiando, setCambiando] = useState(false);
  const cambiar = async (estado) => { setCambiando(true); try { await onEstado(doc, estado); } finally { setCambiando(false); } };

  // El siguiente paso de la aprobación, resuelto aquí mismo
  const siguiente = doc.estado === 'borrador'
    ? { texto: 'Está en borrador', detalle: 'Cuando el texto esté listo, envíalo a revisión.', accion: { label: 'Enviar a revisión', onClick: () => cambiar('revision') } }
    : doc.estado === 'revision'
      ? { texto: 'Espera aprobación', detalle: resp ? `Lo revisa y aprueba: ${resp.nombre}.` : 'Asígnale un responsable que lo apruebe.', accion: { label: 'Aprobar', onClick: () => cambiar('aprobado') } }
      : null;

  return (
    <>
      <CabeceraFicha icono={t.Icono} titulo={doc.titulo} codigo={doc.codigo || null}
        chips={<Indicador tono={e.tono}>{e.label}</Indicador>}
        subtitulo={<span>{t.label} · versión {doc.version}{pasos >= 2 ? ` · ${pasos} pasos` : ''}</span>}
        acciones={<>
          <button className="btn btn-ghost btn-sm" onClick={onCerrar}><ChevronLeft size={14} /> {volverTexto}</button>
          {doc.estado === 'revision' && <button className="btn btn-ghost btn-sm" disabled={cambiando} onClick={() => cambiar('borrador')}><Undo2 size={14} /> Devolver a borrador</button>}
          {doc.estado === 'aprobado' && <button className="btn btn-ghost btn-sm" disabled={cambiando} onClick={() => cambiar('revision')}><Send size={14} /> Abrir nueva revisión</button>}
          <button className="btn btn-primary btn-sm" onClick={onEditar}><Pencil size={14} /> Editar</button>
        </>} />

      {siguiente
        ? <SiguientePaso etiqueta="Aprobación" texto={siguiente.texto} detalle={siguiente.detalle} accion={cambiando ? null : siguiente.accion} tono={doc.estado === 'revision' ? 'ambar' : 'info'} />
        : <SiguientePaso hecho texto="Aprobado" detalle={`Versión ${doc.version} vigente.`} />}

      <Seccion icono={Target} titulo="Datos">
        <dl className="gob-doc-datos">
          <dt>Objetivo</dt><dd>{doc.objetivo || <span className="gob-nota">Sin objetivo escrito</span>}</dd>
          <dt>Responsable</dt>
          <dd>{resp
            ? <Link className="gob-enlace" to={`${RUTAS_GOB.organizacion}?rol=${resp.id}`}>{resp.nombre}{resp.titulares ? ` (${resp.titulares})` : ''}</Link>
            : <Indicador tono="ambar">Sin rol responsable · asígnalo con Editar</Indicador>}</dd>
          {doc.tipo !== 'politica' && <>
            <dt>Depende de</dt>
            <dd>{padre ? <FilaEnlace d={padre} /> : <span className="gob-nota">No cuelga de ninguna {doc.tipo === 'proceso' ? 'política' : 'proceso'}</span>}</dd>
          </>}
        </dl>
      </Seccion>

      {doc.tipo !== 'procedimiento' && (
        <Seccion icono={GitBranch} titulo={doc.tipo === 'politica' ? 'Procesos que la aplican' : 'Procedimientos de este proceso'} contador={hijos.length}>
          {hijos.length === 0
            ? <p className="gob-vacio">Todavía no hay {doc.tipo === 'politica' ? 'procesos que dependan de esta política' : 'procedimientos que dependan de este proceso'}.</p>
            : <div className="ui-lista">{hijos.map(h => <FilaHijo key={h.id} d={h} roles={roles} />)}</div>}
        </Seccion>
      )}

      <Seccion icono={pasos >= 2 && vista === 'flujo' ? Workflow : FileText} titulo={doc.tipo === 'politica' ? 'Texto de la política' : 'Cómo se hace'}
        acciones={pasos >= 2 && <Filtros valor={vista} onCambiar={setVista} opciones={[{ valor: 'flujo', label: 'Flujo y 3D' }, { valor: 'texto', label: 'Texto' }]} />}>
        {vista === 'flujo' && pasos >= 2 ? <ProcedimientoVisor key={doc.id} procedimiento={doc} /> : <TextoDoc contenido={doc.contenido} />}
      </Seccion>
    </>
  );
}

function FilaEnlace({ d }) {
  const t = TIPOS[d.tipo] || TIPOS.procedimiento;
  return <FilaFicha to={rutaDe(d)} icono={<t.Icono size={16} />} titulo={d.titulo} codigo={d.codigo || null} detalle={t.label} />;
}

function FilaHijo({ d, roles }) {
  const t = TIPOS[d.tipo] || TIPOS.procedimiento;
  const e = ESTADOS_DOC[d.estado] || ESTADOS_DOC.borrador;
  const resp = roles.find(r => r.id === d.responsable_rol_id);
  return (
    <FilaFicha to={rutaDe(d)} icono={<t.Icono size={16} />} titulo={d.titulo} codigo={d.codigo || null}
      detalle={`${t.label} · ${resp ? resp.nombre : 'sin responsable'}`}
      estado={<Indicador tono={e.tono}>{e.label}</Indicador>} />
  );
}
