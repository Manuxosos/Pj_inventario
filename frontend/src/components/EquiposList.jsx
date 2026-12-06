import { useState, useEffect, useMemo } from 'react';
import { getEquipos, getOpciones, deleteEquipo, updateEquipo, exportarExcel } from '../api';
import { Eye, Pencil, Trash2, Ban, ChevronUp, ChevronDown, ChevronsUpDown, X, Download, Trash, PlusCircle, Rows3, Rows4, Headphones, Monitor, Smartphone, Laptop, Hash } from 'lucide-react';
import { metaEstado } from '../semantica';
import { EstadoBadge, GrupoChip } from './Etiquetas';
import ConfirmModal from './ConfirmModal';
import PapeleraModal from './PapeleraModal';
import BajaModal from './BajaModal';
import AccesorioCard from './AccesorioCard';
import { AUDIFONO_TIPOS } from '../accesorioConfig';
import './EquiposList.css';
import { codigoAgente } from '../agente';
import { useCatalogo, edificioEnFoco } from '../catalogos';
import EnlaceFicha from './EnlaceFicha';
import EstandarizarIds from './EstandarizarIds';

const VISTAS_ACCESORIO = {
  audifonos: { titulo: 'Audífonos disponibles', Icono: Headphones, atributoOptions: AUDIFONO_TIPOS },
  monitores: { titulo: 'Monitores disponibles', Icono: Monitor },
  celulares: { titulo: 'Celulares disponibles', Icono: Smartphone },
};

const COLUMNAS = [
  { key: 'id_activo',    label: 'ID Activo' },
  { key: 'piso',         label: 'Piso' },
  { key: 'marca_modelo', label: 'Marca / Modelo' },
  { key: 'procesador',   label: 'Procesador' },
  { key: 'ram',          label: 'RAM' },
  { key: 'disco_duro',   label: 'Disco' },
  { key: 'numero_serie', label: 'Nº Serie' },
  { key: 'estado',       label: 'Estado' },
  { key: 'responsable',  label: 'Agente' },
];

const ESTADOS = ['En uso', 'Disponible', 'En revisión'];


const ACCESORIO_LABEL = {
  cargador: 'Cargador', mouse: 'Mouse', audifonos: 'Audífonos',
  monitor: 'Monitor', estuche: 'Estuche', adaptador_tplink: 'Adaptador Tp-Link',
};

const FILTERS_KEY = 'inventario_filtros_v1';
const SORT_KEY = 'inventario_orden_v1';
const DENSIDAD_KEY = 'inventario_densidad_v1';
const FILTROS_VACIOS = { search: '', piso: '', estado: '', estadoIn: '', ram: '', modelo: '', accesorio: '' };

function leerGuardado(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export default function EquiposList({ refresh, externalFilters, rol, esGlobal, edificioSel, onEdit, onView, onCreate, showToast }) {
  const puedeEditar = rol === 'admin' || rol === 'it';
  const esAdmin = rol === 'admin';
  const puedeExportar = rol === 'admin' || rol === 'observador';
  const [vista, setVista] = useState('equipos'); // 'equipos' | 'audifonos' | 'monitores' | 'celulares'
  const [equipos, setEquipos] = useState([]);
  const [todos, setTodos] = useState([]);
  const [opciones, setOpciones] = useState({ pisos: [] });
  // Cambio de piso en lote: pisos del catálogo del edificio en foco (si
  // se está mirando "Todos los edificios", los que hay en los datos)
  const edificioLote = edificioEnFoco(esGlobal ? edificioSel : undefined);
  const pisosCatalogo = useCatalogo('piso', edificioLote ?? '__ninguno__');
  const pisosLote = edificioLote != null ? pisosCatalogo : opciones.pisos;
  const [filters, setFilters] = useState(() => ({
    ...FILTROS_VACIOS,
    ...(externalFilters || leerGuardado(FILTERS_KEY) || {}),
  }));
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null); // { id, label } | { ids: [] }
  const [bajaEquipo, setBajaEquipo] = useState(null); // equipo a dar de baja, o null
  const [sortConfig, setSortConfig] = useState(() => leerGuardado(SORT_KEY) || { key: null, direction: 'asc' });
  const [densidad, setDensidad] = useState(() => leerGuardado(DENSIDAD_KEY) || 'comoda'); // 'comoda' | 'compacta'
  const [seleccion, setSeleccion] = useState(new Set());
  const [nuevoEstadoLote, setNuevoEstadoLote] = useState('');
  const [nuevoPisoLote, setNuevoPisoLote] = useState('');
  const [aplicandoLote, setAplicandoLote] = useState(false);
  const [papeleraAbierta, setPapeleraAbierta] = useState(false);
  const [estandarAbierto, setEstandarAbierto] = useState(false);
  const [exportando, setExportando] = useState(false);

  const handleSort = (key) => {
    setSortConfig(prev => prev.key === key
      ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: 'asc' });
  };

  const equiposOrdenados = useMemo(() => {
    if (!sortConfig.key) return equipos;
    const { key, direction } = sortConfig;
    return [...equipos].sort((a, b) => {
      const av = (a[key] ?? '').toString();
      const bv = (b[key] ?? '').toString();
      if (!av && bv) return 1;
      if (av && !bv) return -1;
      if (!av && !bv) return 0;
      const cmp = av.localeCompare(bv, 'es', { numeric: true, sensitivity: 'base' });
      return direction === 'asc' ? cmp : -cmp;
    });
  }, [equipos, sortConfig]);

  // Persistir filtros y orden para recordarlos la próxima vez
  useEffect(() => { localStorage.setItem(FILTERS_KEY, JSON.stringify(filters)); }, [filters]);
  useEffect(() => { localStorage.setItem(SORT_KEY, JSON.stringify(sortConfig)); }, [sortConfig]);
  useEffect(() => { localStorage.setItem(DENSIDAD_KEY, JSON.stringify(densidad)); }, [densidad]);

  const buildParams = () => {
    const params = {};
    if (filters.search)   params.search   = filters.search;
    if (filters.piso)     params.piso     = filters.piso;
    if (filters.estado)   params.estado   = filters.estado;
    if (filters.estadoIn) params.estadoIn = filters.estadoIn;
    if (filters.ram)      params.ram      = filters.ram;
    if (filters.modelo)   params.modelo   = filters.modelo;
    if (filters.accesorio) params.accesorio = filters.accesorio;
    return params;
  };

  const cargarTodos = () => {
    getEquipos().then(setTodos);
    getOpciones().then(setOpciones);
  };

  // Cargar totales globales (sin filtros) para los stats
  useEffect(() => { cargarTodos(); }, [refresh]);

  // Cargar equipos filtrados para la tabla
  useEffect(() => {
    setLoading(true);
    getEquipos(buildParams()).then(data => {
      setEquipos(data);
      setLoading(false);
    });
    setSeleccion(new Set());
  }, [refresh, filters]);

  const handleDelete = async () => {
    if (!confirmDelete) return;
    if (confirmDelete.ids) {
      setAplicandoLote(true);
      const idsSet = new Set(confirmDelete.ids);
      try {
        await Promise.all(confirmDelete.ids.map(id => deleteEquipo(id)));
        setEquipos(e => e.filter(x => !idsSet.has(x.id)));
        setTodos(e => e.filter(x => !idsSet.has(x.id)));
        setSeleccion(new Set());
        setConfirmDelete(null);
        showToast?.(`${idsSet.size} equipos movidos a la papelera`);
      } catch (err) {
        showToast?.('Error al eliminar algunos equipos. Revisa cuáles se aplicaron.', 'error');
      } finally {
        setAplicandoLote(false);
      }
      return;
    }
    setDeleting(confirmDelete.id);
    setConfirmDelete(null);
    try {
      await deleteEquipo(confirmDelete.id);
      setEquipos(e => e.filter(x => x.id !== confirmDelete.id));
      setTodos(e => e.filter(x => x.id !== confirmDelete.id));
      showToast?.('Equipo movido a la papelera');
    } catch (err) {
      showToast?.('Error al eliminar el equipo', 'error');
    } finally {
      setDeleting(null);
    }
  };

  const toggleSeleccion = (id) => {
    setSeleccion(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSeleccionarTodos = () => {
    setSeleccion(prev =>
      prev.size === equiposOrdenados.length ? new Set() : new Set(equiposOrdenados.map(e => e.id))
    );
  };

  const aplicarCambioLote = async (campo, valor) => {
    if (!valor || seleccion.size === 0) return;
    setAplicandoLote(true);
    const seleccionados = equipos.filter(e => seleccion.has(e.id));
    try {
      await Promise.all(seleccionados.map(eq => updateEquipo(eq.id, { ...eq, [campo]: valor })));
      const actualizar = list => list.map(e => seleccion.has(e.id) ? { ...e, [campo]: valor } : e);
      setEquipos(actualizar);
      setTodos(actualizar);
      setNuevoEstadoLote('');
      setNuevoPisoLote('');
      setSeleccion(new Set());
      showToast?.(`${seleccionados.length} equipos actualizados`);
    } catch (err) {
      showToast?.('Error al aplicar el cambio en lote. Revisa cuáles se aplicaron.', 'error');
    } finally {
      setAplicandoLote(false);
    }
  };

  const handleExportar = async () => {
    setExportando(true);
    try {
      const blob = await exportarExcel(buildParams());
      const fecha = new Date().toISOString().slice(0, 10);
      const nombreArchivo = `inventario_equipos_${fecha}.xlsx`;
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: nombreArchivo,
          types: [{ description: 'Excel', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        showToast?.('Excel exportado correctamente');
      } catch (e) {
        if (e.name !== 'AbortError') {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = nombreArchivo;
          a.click();
          URL.revokeObjectURL(url);
          showToast?.('Excel exportado correctamente');
        }
      }
    } catch (err) {
      showToast?.('Error al exportar', 'error');
    } finally {
      setExportando(false);
    }
  };

  const hayFiltrosActivos = Object.values(filters).some(Boolean);
  const enUso      = todos.filter(e => e.estado === 'En uso').length;
  const disponibles = todos.filter(e => e.estado === 'Disponible').length;
  const enRevision = todos.filter(e => e.estado === 'En revisión').length;
  // Edificios de un solo piso (más bodega) no necesitan el filtro — se detecta
  // solo según los pisos que realmente existan en los datos de ese edificio.
  const mostrarFiltroPiso = opciones.pisos.length > 1;

  const vistaToggle = (
    <div className="inventario-vista-toggle">
      <button
        className={`inventario-vista-btn ${vista === 'equipos' ? 'active' : ''}`}
        onClick={() => setVista('equipos')}
      >
        Equipos
      </button>
      {Object.entries(VISTAS_ACCESORIO).map(([key, { titulo }]) => (
        <button
          key={key}
          className={`inventario-vista-btn ${vista === key ? 'active' : ''}`}
          onClick={() => setVista(key)}
        >
          {titulo.replace(' disponibles', '')}
        </button>
      ))}
    </div>
  );

  if (vista !== 'equipos') {
    const { titulo, Icono, atributoOptions } = VISTAS_ACCESORIO[vista];
    return (
      <div>
        {vistaToggle}
        <AccesorioCard key={vista} categoria={vista} titulo={titulo} Icono={Icono} atributoOptions={atributoOptions}
          rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} refresh={refresh} />
      </div>
    );
  }

  return (
    <div>
      {vistaToggle}

      {/* Stats — siempre totales globales. Click filtra la tabla por estado. */}
      <div className="stats-row">
        {[
          { estado: '',            num: todos.length, label: 'Total Equipos' },
          { estado: 'En uso',      num: enUso,        label: 'En Uso' },
          { estado: 'Disponible',  num: disponibles,  label: 'Disponibles' },
          { estado: 'En revisión', num: enRevision,   label: 'En Revisión' },
        ].map(({ estado, num, label }) => {
          // El total usa el cian de la marca; cada estado, su color e icono reservados.
          const meta = estado ? metaEstado(estado) : { color: 'var(--neon-cyan)', Icon: Laptop, desc: 'Todos los equipos' };
          const activo = (filters.estado || '') === estado;
          return (
            <div
              key={label}
              className={`stat-card card stat-card-clickable ${activo ? 'stat-card-active' : ''}`}
              style={{ '--c': meta.color }}
              title={meta.desc}
              onClick={() => setFilters(f => ({ ...f, estado, estadoIn: '' }))}
            >
              <span className="stat-icon"><meta.Icon size={16} /></span>
              <span className="stat-num">{num}</span>
              <span className="stat-label">{label}</span>
            </div>
          );
        })}
      </div>

      {/* Filters */}
      <div className="filters-bar card">
        <input
          className="form-input search-input"
          placeholder="Buscar por ID, serial, modelo, agente..."
          value={filters.search}
          onChange={e => setFilters(f => ({ ...f, search: e.target.value }))}
        />
        {mostrarFiltroPiso && (
          <select
            className="form-input"
            value={filters.piso}
            onChange={e => setFilters(f => ({ ...f, piso: e.target.value }))}
          >
            <option value="">Todos los pisos</option>
            {opciones.pisos.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
        {hayFiltrosActivos && (
          <button className="btn btn-ghost btn-sm" onClick={() => setFilters({ ...FILTROS_VACIOS })}>
            Limpiar
          </button>
        )}

        <div className="filters-bar-spacer" />

        <button
          className="btn-icon-neon"
          onClick={() => setDensidad(d => d === 'comoda' ? 'compacta' : 'comoda')}
          title={densidad === 'comoda' ? 'Vista compacta' : 'Vista cómoda'}
          aria-label={densidad === 'comoda' ? 'Vista compacta' : 'Vista cómoda'}
        >
          {densidad === 'comoda' ? <Rows4 size={16} /> : <Rows3 size={16} />}
        </button>

        {puedeExportar && (
          <button className="btn btn-secondary" onClick={handleExportar} disabled={exportando}>
            <Download size={14} /> {exportando ? 'Exportando...' : hayFiltrosActivos ? 'Exportar filtrado' : 'Exportar Excel'}
          </button>
        )}
        {esAdmin && (
          <button className="btn btn-ghost" onClick={() => setPapeleraAbierta(true)} title="Ver equipos eliminados">
            <Trash size={14} /> Papelera
          </button>
        )}
        {esAdmin && (
          <button className="btn btn-ghost" onClick={() => setEstandarAbierto(true)} title="IDs de activo: SIGLA-TIPO-NNNN">
            <Hash size={14} /> IDs estándar
          </button>
        )}
      </div>

      {/* Chip de filtro activo desde dashboard */}
      {(filters.ram || filters.modelo || filters.estadoIn || filters.estado || filters.accesorio) && (
        <div className="active-filter-bar">
          <span className="active-filter-label">Filtro activo:</span>
          {filters.estado    && <span className="active-filter-chip">Estado: {filters.estado}</span>}
          {filters.estadoIn  && <span className="active-filter-chip">Estado: {filters.estadoIn.split(',').join(' / ')}</span>}
          {filters.ram       && <span className="active-filter-chip">RAM: {filters.ram}</span>}
          {filters.modelo    && <span className="active-filter-chip">Modelo: {filters.modelo}</span>}
          {filters.accesorio && <span className="active-filter-chip">{ACCESORIO_LABEL[filters.accesorio] || filters.accesorio}: Con accesorio</span>}
          <button className="btn btn-ghost btn-sm" onClick={() => setFilters({ ...FILTROS_VACIOS })}>
            × Quitar
          </button>
        </div>
      )}

      {/* Table */}
      <div className="table-wrapper card">
        {loading ? (
          <TableSkeleton conCheckbox={puedeEditar} />
        ) : equipos.length === 0 ? (
          <div className="table-empty">
            {hayFiltrosActivos ? (
              <>
                <p>No se encontraron equipos con estos filtros.</p>
                <button className="btn btn-secondary btn-sm" onClick={() => setFilters({ ...FILTROS_VACIOS })}>
                  Quitar filtros
                </button>
              </>
            ) : (
              <>
                <p>Todavía no hay equipos cargados.</p>
                {onCreate && (
                  <button className="btn btn-primary btn-sm" onClick={onCreate}>
                    <PlusCircle size={14} /> Agregar el primero
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <table className={`equip-table ${densidad === 'compacta' ? 'equip-table-compacta' : ''}`}>
            <thead>
              <tr>
                {puedeEditar && (
                  <th className="checkbox-th">
                    <input
                      type="checkbox"
                      checked={seleccion.size > 0 && seleccion.size === equiposOrdenados.length}
                      ref={el => { if (el) el.indeterminate = seleccion.size > 0 && seleccion.size < equiposOrdenados.length; }}
                      onChange={toggleSeleccionarTodos}
                    />
                  </th>
                )}
                {COLUMNAS.map(col => {
                  const active = sortConfig.key === col.key;
                  return (
                    <th key={col.key} className="sortable-th" onClick={() => handleSort(col.key)}>
                      <span className="th-content">
                        {col.label}
                        {active
                          ? (sortConfig.direction === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)
                          : <ChevronsUpDown size={12} className="th-sort-idle" />}
                      </span>
                    </th>
                  );
                })}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {equiposOrdenados.map(eq => (
                <tr key={eq.id} className={`equip-row ${seleccion.has(eq.id) ? 'equip-row-selected' : ''}`}>
                  {puedeEditar && (
                    <td className="checkbox-td">
                      <input type="checkbox" checked={seleccion.has(eq.id)} onChange={() => toggleSeleccion(eq.id)} />
                    </td>
                  )}
                  <td><span className="id-badge">{eq.id_activo || '—'}</span>{eq.id_activo_anterior && <small className="eq-id-ant" title="ID anterior">antes {eq.id_activo_anterior}</small>}</td>
                  <td>{eq.piso ? <GrupoChip piso={eq.piso} /> : <span className="text-muted">—</span>}</td>
                  <td className="model-cell">{eq.marca_modelo || '—'}</td>
                  <td className="text-muted small">{eq.procesador || '—'}</td>
                  <td>{eq.ram || '—'}</td>
                  <td>{eq.disco_duro || '—'}</td>
                  <td className="mono text-muted small">{eq.numero_serie || '—'}</td>
                  <td>
                    {eq.estado
                      ? <EstadoBadge estado={eq.estado} />
                      : <span className="text-muted">—</span>
                    }
                  </td>
                  <td>
                    {eq.responsable || '—'}
                    {eq.persona_nombre && (
                      <small className="eq-persona" title={eq.persona_correo || 'Persona enlazada en Correos'}>
                        <EnlaceFicha id={eq.persona_id}>{codigoAgente(eq.persona_id)}</EnlaceFicha> · {eq.persona_nombre}{eq.persona_area ? ` · ${eq.persona_area}` : ''}
                      </small>
                    )}
                  </td>
                  <td className="actions-cell">
                    <button className="btn btn-ghost btn-sm" onClick={() => onView(eq)} title="Ver detalle" aria-label="Ver detalle"><Eye size={14}/></button>
                    {puedeEditar && onEdit && (
                      <button className="btn btn-ghost btn-sm" onClick={() => onEdit(eq)} title="Editar" aria-label="Editar"><Pencil size={14}/></button>
                    )}
                    {puedeEditar && (
                      <button className="btn btn-ghost btn-sm"
                        onClick={() => setBajaEquipo(eq)}
                        title="Dar de baja (dañado, sin reparación)" aria-label="Dar de baja"><Ban size={14}/></button>
                    )}
                    {puedeEditar && (
                      <button className="btn btn-ghost btn-sm danger-btn"
                        onClick={() => setConfirmDelete({ id: eq.id, label: eq.id_activo || eq.marca_modelo || `Equipo #${eq.id}` })}
                        disabled={deleting === eq.id} title="Eliminar" aria-label="Eliminar"><Trash2 size={14}/></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmDelete && (
        <ConfirmModal
          title={confirmDelete.ids ? `Eliminar ${confirmDelete.ids.length} equipos` : 'Eliminar equipo'}
          message={confirmDelete.ids
            ? `¿Estás seguro de que quieres mover los ${confirmDelete.ids.length} equipos seleccionados a la papelera?`
            : `¿Estás seguro de que quieres mover el equipo "${confirmDelete.label}" a la papelera?`}
          confirmLabel="Mover a la papelera"
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {bajaEquipo && (
        <BajaModal
          equipo={bajaEquipo}
          esGlobal={esGlobal}
          onClose={() => setBajaEquipo(null)}
          onSaved={() => {
            setBajaEquipo(null);
            setEquipos(prev => prev.filter(e => e.id !== bajaEquipo.id));
            cargarTodos();
            showToast?.(`${bajaEquipo.marca_modelo || bajaEquipo.id_activo} dado de baja correctamente`);
          }}
        />
      )}

      {estandarAbierto && (
        <EstandarizarIds onClose={() => setEstandarAbierto(false)}
          onHecho={(n) => { setEstandarAbierto(false); showToast?.(`${n} equipos con su ID estándar`); cargarTodos(); getEquipos(buildParams()).then(setEquipos); }} />
      )}
      {papeleraAbierta && (
        <PapeleraModal
          onClose={() => setPapeleraAbierta(false)}
          onCambio={() => { cargarTodos(); getEquipos(buildParams()).then(setEquipos); }}
          showToast={showToast}
        />
      )}

      {puedeEditar && seleccion.size > 0 && (
        <div className="bulk-bar">
          <span className="bulk-bar-count">{seleccion.size} seleccionado{seleccion.size === 1 ? '' : 's'}</span>

          <div className="bulk-bar-group">
            <select className="form-input" value={nuevoEstadoLote} onChange={e => setNuevoEstadoLote(e.target.value)} disabled={aplicandoLote}>
              <option value="">Cambiar estado a...</option>
              {ESTADOS.map(e => <option key={e} value={e}>{e}</option>)}
            </select>
            <button className="btn btn-secondary btn-sm" disabled={!nuevoEstadoLote || aplicandoLote}
              onClick={() => aplicarCambioLote('estado', nuevoEstadoLote)}>
              Aplicar
            </button>
          </div>

          <div className="bulk-bar-group">
            <select className="form-input" value={nuevoPisoLote} onChange={e => setNuevoPisoLote(e.target.value)} disabled={aplicandoLote}>
              <option value="">Cambiar piso a...</option>
              {pisosLote.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <button className="btn btn-secondary btn-sm" disabled={!nuevoPisoLote || aplicandoLote}
              onClick={() => aplicarCambioLote('piso', nuevoPisoLote)}>
              Aplicar
            </button>
          </div>

          <button className="btn btn-danger btn-sm" disabled={aplicandoLote}
            onClick={() => setConfirmDelete({ ids: [...seleccion] })}>
            <Trash2 size={13} /> Eliminar
          </button>

          <button className="btn-icon-neon bulk-bar-cerrar" onClick={() => setSeleccion(new Set())} title="Cancelar selección" aria-label="Cancelar selección">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

function TableSkeleton({ conCheckbox }) {
  const cols = COLUMNAS.length + (conCheckbox ? 1 : 0) + 1;
  return (
    <table className="equip-table">
      <tbody>
        {Array.from({ length: 8 }).map((_, i) => (
          <tr key={i} className="equip-row">
            {Array.from({ length: cols }).map((_, j) => (
              <td key={j}><div className="skeleton-bar" style={{ animationDelay: `${(i * cols + j) * 0.02}s` }} /></td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
