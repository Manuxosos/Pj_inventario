// Gobernanza › Políticas: qué se exige y por qué. Cada política con su estado
// (borrador → en revisión → aprobada), quién la aprueba y qué procesos la
// aplican. Antes estaban mezcladas con procesos en "Documentos" de SGSI.
import { useState, useEffect, useCallback } from 'react';
import { Landmark, Plus, FileStack, PenLine, Hourglass, CheckCircle2, UserX, ClipboardList } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador } from '../ui';
import { EditorDoc } from '../SGSI';
import { getSeguridadProcedimientos, getRolesSgsi, actualizarDocumentoSgsi } from '../../api';
import FichaDocumento from './FichaDocumento';
import { Filtros, Cargando } from './piezas';
import { ESTADOS_DOC, useFiltros, errorDe, conEstado } from './comun';

const FILTROS = {
  pendientes: { label: 'Por aprobar', prueba: d => d.estado !== 'aprobado' },
  borrador: { label: 'Borrador', prueba: d => d.estado === 'borrador' },
  revision: { label: 'En revisión', prueba: d => d.estado === 'revision' },
  aprobado: { label: 'Aprobadas', prueba: d => d.estado === 'aprobado' },
  sin_responsable: { label: 'Sin responsable', prueba: d => !d.responsable_rol_id },
};

export default function Politicas({ showToast }) {
  const toast = showToast || (() => {});
  const [docs, setDocs] = useState(null);
  const [roles, setRoles] = useState([]);
  const [error, setError] = useState('');
  const [editando, setEditando] = useState(null);
  const [f, poner] = useFiltros();

  const cargar = useCallback(() => {
    getSeguridadProcedimientos().then(setDocs).catch(() => setError('No se pudieron cargar las políticas.'));
    getRolesSgsi().then(setRoles).catch(() => {});
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  if (!docs) return <Cargando error={error} />;

  const politicas = docs.filter(d => d.tipo === 'politica');
  const abierta = f.doc ? docs.find(d => d.id === Number(f.doc)) : null;
  const n = (k) => politicas.filter(FILTROS[k].prueba).length;

  const cambiarEstado = async (doc, estado) => {
    try {
      await actualizarDocumentoSgsi(doc.id, conEstado(doc, estado));
      toast(estado === 'aprobado' ? 'Aprobada' : estado === 'revision' ? 'Enviada a revisión' : 'Devuelta a borrador');
      cargar();
    } catch (e) { toast(errorDe(e, 'No se pudo cambiar el estado'), 'error'); }
  };

  const editor = editando && (
    <EditorDoc doc={editando} docs={docs} roles={roles} toast={toast}
      onClose={() => setEditando(null)}
      onGuardado={() => { setEditando(null); cargar(); }} />
  );

  // Una política abierta: su ficha (si es otro tipo, se abre igual)
  if (abierta) {
    return (
      <Pagina>
        <FichaDocumento key={abierta.id} doc={abierta} docs={docs} roles={roles} volverTexto="Todas las políticas"
          onCerrar={() => poner({ doc: null })} onEditar={() => setEditando(abierta)} onEstado={cambiarEstado} />
        {editor}
      </Pagina>
    );
  }

  const filtro = FILTROS[f.estado];
  const visibles = filtro ? politicas.filter(filtro.prueba) : politicas;
  const rolDe = (id) => roles.find(r => r.id === id);
  const pendientes = [
    ...politicas.filter(d => d.estado === 'revision').map(d => ({ key: `r${d.id}`, tono: 'ambar', titulo: `Aprobar "${d.titulo}"`, accion: 'Leer y aprobar', doc: d })),
    ...politicas.filter(d => d.estado === 'borrador').map(d => ({ key: `b${d.id}`, tono: 'neutro', titulo: `Terminar el borrador de "${d.titulo}"`, accion: 'Abrir', doc: d })),
    ...politicas.filter(d => !d.responsable_rol_id).map(d => ({ key: `s${d.id}`, tono: 'ambar', titulo: `Asignar quién aprueba "${d.titulo}"`, accion: 'Abrir', doc: d })),
  ];

  return (
    <Pagina>
      <CabeceraFicha icono={Landmark} titulo="Políticas"
        subtitulo={<><span>Qué se exige y por qué. Las aprueba la dirección; los procesos las bajan a tierra.</span></>}
        acciones={<button className="btn btn-primary btn-sm" onClick={() => setEditando({ tipo: 'politica', contenido: '' })}><Plus size={14} /> Nueva política</button>} />

      <TarjetasResumen items={[
        { key: 'tot', icono: FileStack, etiqueta: 'Políticas', valor: politicas.length, onClick: () => poner({ estado: null }) },
        { key: 'bor', icono: PenLine, etiqueta: 'En borrador', valor: n('borrador'), tono: 'neutro', onClick: () => poner({ estado: 'borrador' }) },
        { key: 'rev', icono: Hourglass, etiqueta: 'Esperan aprobación', valor: n('revision'), tono: n('revision') ? 'ambar' : 'ok', onClick: () => poner({ estado: 'revision' }) },
        { key: 'apr', icono: CheckCircle2, etiqueta: 'Aprobadas', valor: n('aprobado'), tono: 'ok', onClick: () => poner({ estado: 'aprobado' }) },
        { key: 'sin', icono: UserX, etiqueta: 'Sin responsable', valor: n('sin_responsable'), tono: n('sin_responsable') ? 'ambar' : 'ok', onClick: () => poner({ estado: 'sin_responsable' }) },
      ]} />

      <Seccion icono={ClipboardList} titulo="Qué falta aquí" contador={pendientes.length || null}>
        <ListaPendientes items={pendientes.slice(0, 8)} onElegir={p => poner({ doc: p.doc.id })} vacio="Todas las políticas están aprobadas y tienen responsable." />
      </Seccion>

      <Seccion icono={Landmark} titulo={filtro ? `Políticas · ${filtro.label.toLowerCase()}` : 'Todas las políticas'} contador={visibles.length}
        ayuda="Toca una política para leerla, aprobarla o editarla.">
        <Filtros etiqueta="Mostrar" valor={f.estado || ''} onCambiar={v => poner({ estado: v })}
          opciones={[{ valor: '', label: 'Todas', n: politicas.length }, ...Object.entries(FILTROS).map(([k, x]) => ({ valor: k, label: x.label, n: n(k) }))]} />
        {visibles.length === 0
          ? <p className="gob-vacio">{politicas.length ? 'No hay políticas con este filtro.' : 'Todavía no hay políticas. Crea la primera con "Nueva política".'}</p>
          : (
            <div className="ui-lista">
              {visibles.map(d => {
                const e = ESTADOS_DOC[d.estado] || ESTADOS_DOC.borrador;
                const resp = rolDe(d.responsable_rol_id);
                const procesos = docs.filter(x => x.padre_id === d.id).length;
                return (
                  <FilaFicha key={d.id} onClick={() => poner({ doc: d.id })} icono={<Landmark size={16} />} titulo={d.titulo} codigo={d.codigo || null}
                    detalle={[`v${d.version}`, resp ? `aprueba ${resp.nombre}` : 'sin responsable', d.objetivo].filter(Boolean).join(' · ')}
                    estado={<Indicador tono={e.tono}>{e.label}</Indicador>}>
                    <span className="gob-nota">{procesos} {procesos === 1 ? 'proceso' : 'procesos'}</span>
                  </FilaFicha>
                );
              })}
            </div>
          )}
      </Seccion>
      {editor}
    </Pagina>
  );
}
