// Gobernanza › Procesos: cómo se hace cada cosa. Procesos (de punta a punta) y
// sus procedimientos (los pasos), cada uno con su rol responsable y su visor
// de flujo. Antes estaban repartidos entre la página Procesos, la pestaña
// Procedimientos de Seguridad y "Documentos" de SGSI.
import { useState, useEffect, useCallback } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { Workflow, ListChecks, Plus, UserX, Hourglass, ClipboardList, Landmark, X } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador } from '../ui';
import { EditorDoc } from '../SGSI';
import { parseProcedimiento } from '../procedimiento';
import { getSeguridadProcedimientos, getRolesSgsi, actualizarDocumentoSgsi } from '../../api';
import FichaDocumento from './FichaDocumento';
import { Filtros, Cargando } from './piezas';
import { ESTADOS_DOC, TIPOS_DOC, RUTAS_GOB, useFiltros, errorDe, conEstado } from './comun';

const FILTROS = {
  sin_rol: { label: 'Sin rol responsable', prueba: d => !d.responsable_rol_id },
  por_aprobar: { label: 'Por aprobar', prueba: d => d.estado !== 'aprobado' },
};

export default function ProcesosGob({ showToast }) {
  const toast = showToast || (() => {});
  const location = useLocation();
  const [docs, setDocs] = useState(null);
  const [roles, setRoles] = useState([]);
  const [error, setError] = useState('');
  const [editando, setEditando] = useState(null);
  const [f, poner] = useFiltros();

  const cargar = useCallback(() => {
    getSeguridadProcedimientos().then(setDocs).catch(() => setError('No se pudieron cargar los procesos.'));
    getRolesSgsi().then(setRoles).catch(() => {});
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  if (!docs) return <Cargando error={error} />;

  // Se puede llegar con ?doc=ID o, desde la guía de Hoy, con state.proc
  const idAbierto = Number(f.doc || location.state?.proc || 0);
  const abierto = idAbierto ? docs.find(d => d.id === idAbierto) : null;

  const cambiarEstado = async (doc, estado) => {
    try {
      await actualizarDocumentoSgsi(doc.id, conEstado(doc, estado));
      toast(estado === 'aprobado' ? 'Aprobado' : estado === 'revision' ? 'Enviado a revisión' : 'Devuelto a borrador');
      cargar();
    } catch (e) { toast(errorDe(e, 'No se pudo cambiar el estado'), 'error'); }
  };
  const editor = editando && (
    <EditorDoc doc={editando} docs={docs} roles={roles} toast={toast}
      onClose={() => setEditando(null)} onGuardado={() => { setEditando(null); cargar(); }} />
  );

  if (abierto) {
    return (
      <Pagina>
        <FichaDocumento key={abierto.id} doc={abierto} docs={docs} roles={roles} volverTexto="Todos los procesos"
          onCerrar={() => poner({ doc: null })} onEditar={() => setEditando(abierto)} onEstado={cambiarEstado} />
        {editor}
      </Pagina>
    );
  }

  const todos = docs.filter(d => d.tipo === 'proceso' || d.tipo === 'procedimiento');
  const politicas = docs.filter(d => d.tipo === 'politica');
  const rolSel = f.rol ? roles.find(r => r.id === Number(f.rol)) : null;
  const polSel = f.politica ? politicas.find(p => p.id === Number(f.politica)) : null;
  const filtro = FILTROS[f.filtro];
  const pasa = (d) => (!f.tipo || d.tipo === f.tipo) && (!filtro || filtro.prueba(d)) && (!rolSel || d.responsable_rol_id === rolSel.id);
  const visibles = todos.filter(pasa);
  const n = (k) => todos.filter(FILTROS[k].prueba).length;
  const rolDe = (id) => roles.find(r => r.id === id);

  const fila = (d) => {
    const t = TIPOS_DOC[d.tipo];
    const e = ESTADOS_DOC[d.estado] || ESTADOS_DOC.borrador;
    const resp = rolDe(d.responsable_rol_id);
    const pasos = parseProcedimiento(d.contenido).nodos.filter(x => !x.virtual).length;
    return (
      <FilaFicha key={d.id} onClick={() => poner({ doc: d.id })} icono={<t.Icono size={16} />} titulo={d.titulo.replace(/^Procedimiento:\s*/i, '')} codigo={d.codigo || null}
        detalle={[t.label, resp ? resp.nombre : null, pasos >= 2 ? `${pasos} pasos` : null].filter(Boolean).join(' · ')}
        estado={<Indicador tono={e.tono}>{e.label}</Indicador>}>
        {!resp && <Indicador tono="ambar">Sin responsable</Indicador>}
      </FilaFicha>
    );
  };

  // Vista agrupada: política › proceso › procedimientos (solo sin filtros)
  const agrupada = !f.tipo && !filtro && !rolSel;
  const procesosDe = (polId) => todos.filter(d => d.tipo === 'proceso' && (polId ? d.padre_id === polId : !politicas.some(p => p.id === d.padre_id)));
  const procsDe = (id) => todos.filter(d => d.tipo === 'procedimiento' && d.padre_id === id);
  const procesosIds = new Set(todos.filter(d => d.tipo === 'proceso').map(d => d.id));
  const procsSueltos = todos.filter(d => d.tipo === 'procedimiento' && !procesosIds.has(d.padre_id));
  const bloque = (p) => (
    <div key={p.id} className="gob-grupo">
      {fila(p)}
      {procsDe(p.id).length > 0 && <div className="gob-hijos">{procsDe(p.id).map(fila)}</div>}
    </div>
  );

  const sinRol = todos.filter(FILTROS.sin_rol.prueba);
  const enRevision = todos.filter(d => d.estado === 'revision');
  const pendientes = [
    ...sinRol.slice(0, 4).map(d => ({ key: `s${d.id}`, tono: 'ambar', titulo: `Asignar el rol responsable de "${d.titulo}"`, accion: 'Abrir', doc: d })),
    ...(sinRol.length > 4 ? [{ key: 'smas', tono: 'ambar', titulo: `…y ${sinRol.length - 4} más sin rol responsable`, accion: 'Ver todos', filtro: 'sin_rol' }] : []),
    ...enRevision.slice(0, 3).map(d => ({ key: `r${d.id}`, tono: 'neutro', titulo: `Aprobar "${d.titulo}"`, accion: 'Leer y aprobar', doc: d })),
    ...(enRevision.length > 3 ? [{ key: 'rmas', tono: 'neutro', titulo: `…y ${enRevision.length - 3} más en revisión`, accion: 'Ver todos', filtro: 'por_aprobar' }] : []),
  ];

  return (
    <Pagina>
      <CabeceraFicha icono={Workflow} titulo="Procesos"
        subtitulo={<><span>Cómo se hace cada cosa: los procesos de punta a punta y sus procedimientos paso a paso.</span><span>Cada uno tiene un rol responsable de la Organización.</span></>}
        acciones={<>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditando({ tipo: 'procedimiento', contenido: '' })}><Plus size={14} /> Nuevo procedimiento</button>
          <button className="btn btn-primary btn-sm" onClick={() => setEditando({ tipo: 'proceso', contenido: '' })}><Plus size={14} /> Nuevo proceso</button>
        </>} />

      <TarjetasResumen items={[
        { key: 'pro', icono: Workflow, etiqueta: 'Procesos', valor: todos.filter(d => d.tipo === 'proceso').length, onClick: () => poner({ tipo: 'proceso', filtro: null, rol: null }) },
        { key: 'pcd', icono: ListChecks, etiqueta: 'Procedimientos', valor: todos.filter(d => d.tipo === 'procedimiento').length, onClick: () => poner({ tipo: 'procedimiento', filtro: null, rol: null }) },
        { key: 'sin', icono: UserX, etiqueta: 'Sin rol responsable', valor: n('sin_rol'), tono: n('sin_rol') ? 'ambar' : 'ok', onClick: () => poner({ filtro: 'sin_rol', tipo: null, rol: null }) },
        { key: 'apr', icono: Hourglass, etiqueta: 'Por aprobar', valor: n('por_aprobar'), tono: n('por_aprobar') ? 'ambar' : 'ok', onClick: () => poner({ filtro: 'por_aprobar', tipo: null, rol: null }) },
      ]} />

      <Seccion icono={ClipboardList} titulo="Qué falta aquí" contador={pendientes.length || null}>
        <ListaPendientes items={pendientes} onElegir={p => (p.doc ? poner({ doc: p.doc.id }) : poner({ filtro: p.filtro, tipo: null, rol: null }))}
          vacio="Todos los procesos tienen responsable y están aprobados." />
      </Seccion>

      <Seccion icono={Workflow} titulo={agrupada ? 'Procesos por política' : 'Procesos y procedimientos'} contador={visibles.length}
        ayuda={agrupada ? 'Cada política con los procesos que la aplican; debajo de cada proceso, sus procedimientos. Toca uno para ver su flujo.' : 'Toca uno para ver su flujo paso a paso.'}>
        <Filtros etiqueta="Tipo" valor={f.tipo || ''} onCambiar={v => poner({ tipo: v })}
          opciones={[{ valor: '', label: 'Todos', n: todos.length }, { valor: 'proceso', label: 'Procesos' }, { valor: 'procedimiento', label: 'Procedimientos' }]} />
        <Filtros etiqueta="Mostrar" valor={f.filtro || ''} onCambiar={v => poner({ filtro: v })}
          opciones={[{ valor: '', label: 'Todos' }, ...Object.entries(FILTROS).map(([k, x]) => ({ valor: k, label: x.label, n: n(k) }))]} />
        {rolSel && (
          <div className="gob-filtros">
            <span className="gob-filtros-etq">Responsable</span>
            <button className="gob-chip activo" onClick={() => poner({ rol: null })}>{rolSel.nombre} <X size={12} /></button>
            <Link className="gob-enlace" to={`${RUTAS_GOB.organizacion}?rol=${rolSel.id}`}>Ver el rol</Link>
          </div>
        )}
        {visibles.length === 0 && <p className="gob-vacio">No hay procesos con este filtro.</p>}

        {agrupada ? (
          <>
            {politicas.filter(p => !polSel || p.id === polSel.id).map(pol => {
              const ps = procesosDe(pol.id);
              if (!ps.length) return null;
              return (
                <div key={pol.id} className="gob-grupo">
                  <div className="gob-grupo-titulo"><Landmark size={13} /> <Link className="gob-enlace" to={`${RUTAS_GOB.politicas}?doc=${pol.id}`}>{pol.codigo ? `${pol.codigo} · ` : ''}{pol.titulo}</Link> <span className="ui-contador">{ps.length}</span></div>
                  {ps.map(bloque)}
                </div>
              );
            })}
            {!polSel && procesosDe(null).length > 0 && (
              <div className="gob-grupo">
                <div className="gob-grupo-titulo">Procesos sin política <span className="ui-contador">{procesosDe(null).length}</span></div>
                {procesosDe(null).map(bloque)}
              </div>
            )}
            {!polSel && procsSueltos.length > 0 && (
              <div className="gob-grupo">
                <div className="gob-grupo-titulo">Procedimientos sin proceso <span className="ui-contador">{procsSueltos.length}</span></div>
                {procsSueltos.map(fila)}
              </div>
            )}
          </>
        ) : <div className="ui-lista">{visibles.map(fila)}</div>}
      </Seccion>
      {editor}
    </Pagina>
  );
}
