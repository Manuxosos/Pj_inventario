// Inventario por ciclo de vida (docs/DISENO_UX.md §5): el inventario del
// edificio en foco (o de todos) organizado en Disponibles (bodega),
// Asignados (piso › mesa › agente), En reparación, De baja y Stock de
// accesorios. Arriba "qué falta aquí" y tarjetas cuyos números filtran.
// Cada fila abre la ficha del equipo, donde están las acciones (flujos).
// Solo para ver: los equipos se registran y asignan al crear un agente en
// su piso (Edificios › piso › Nuevo agente); aquí no se agregan ni importan.
import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Package, PackageCheck, UserCheck, Wrench, Ban, Boxes, Laptop, Download, Trash, Hash, Search, X, Layers, Armchair } from 'lucide-react';
import { Migas, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, Pagina, Indicador, SiguientePaso } from '../ui';
import { getInventario, getBajas, exportarExcel } from '../../api';
import { grupoRam } from '../../semantica';
import { migasDe, rutaAgente } from '../../recorrido';
import PapeleraModal from '../PapeleraModal';
import EstandarizarIds from '../EstandarizarIds';
import FilaEquipo from './FilaEquipo';
import VistaBajas from './VistaBajas';
import VistaStock from './VistaStock';
import TableroInventario from './TableroInventario';
import { TIPOS_EQUIPO, cicloDe, tonoDias, textoDias } from './equipo';
import './inventario.css';

const VISTA_DE_ESTADO = { 'Disponible': 'disponibles', 'En uso': 'asignados', 'En revisión': 'reparacion', 'De baja': 'baja' };
const ESTADO_DE_VISTA = { disponibles: 'Disponible', asignados: 'En uso', reparacion: 'En revisión' };
const FILTROS_VACIOS = { search: '', piso: '', tipo: '', modelo: '', ram: '', accesorio: '', estadoIn: '', pendiente: '' };
const ACCESORIO_LABEL = { cargador: 'Cargador', mouse: 'Mouse', audifonos: 'Audífonos', monitor: 'Monitor', estuche: 'Estuche', adaptador_tplink: 'Adaptador Tp-Link' };
const ordenTexto = (a, b) => String(a).localeCompare(String(b), 'es', { numeric: true });
const SIN_PISO = 'Sin piso';

// Filtros y vista que llegan desde Recorrido / Dashboard (location.state.filtros)
function desdeExterno(ext) {
  const f = { ...FILTROS_VACIOS };
  for (const k of Object.keys(FILTROS_VACIOS)) if (ext?.[k] != null) f[k] = String(ext[k]);
  const vista = ext?.vista || VISTA_DE_ESTADO[ext?.estado] || 'todos';
  return { filtros: f, vista };
}

// Pendientes del inventario: cada uno lleva a su vista y su filtro
const PENDIENTES = {
  agente_baja: { vista: 'asignados', es: e => cicloDe(e) === 'asignado' && ['baja', 'no_tomado'].includes(e.agente_estado) },
  reparacion_larga: { vista: 'reparacion', es: e => cicloDe(e) === 'reparacion' && e.dias_estado >= 14 },
  reparacion: { vista: 'reparacion', es: e => cicloDe(e) === 'reparacion' && e.dias_estado < 14 },
  sin_ficha: { vista: 'asignados', es: e => cicloDe(e) === 'asignado' && !e.persona_id },
};

function pendientesDe(lista) {
  const l = [];
  const n = (k) => lista.filter(PENDIENTES[k].es).length;
  const add = (key, tono, cant, uno, varios, accion) => { if (cant) l.push({ key, tono, titulo: cant === 1 ? uno : `${cant} ${varios}`, accion }); };
  add('agente_baja', 'rojo', n('agente_baja'), '1 equipo en manos de un agente de baja', 'equipos en manos de agentes de baja', 'Recuperar');
  add('reparacion_larga', 'rojo', n('reparacion_larga'), '1 equipo en reparación hace más de 2 semanas', 'equipos en reparación hace más de 2 semanas', 'Registrar resultado');
  add('reparacion', 'ambar', n('reparacion'), '1 equipo en reparación', 'equipos en reparación', 'Ver');
  add('sin_ficha', 'ambar', n('sin_ficha'), '1 equipo asignado a alguien sin ficha de agente', 'equipos asignados a alguien sin ficha de agente', 'Elegir agente');
  if (lista.length && !lista.some(e => cicloDe(e) === 'bodega')) l.push({ key: 'sin_disponibles', tono: 'ambar', titulo: 'No hay equipos disponibles en bodega', accion: 'Ver' });
  return l;
}

function coincide(e, f) {
  if (f.search) {
    const s = f.search.trim().toLowerCase();
    const campos = [e.id_activo, e.id_activo_anterior, e.numero_serie, e.marca_modelo, e.responsable, e.agente, e.codigo_agente, e.team, e.piso, e.agente_mesa];
    if (s && !campos.some(x => String(x || '').toLowerCase().includes(s))) return false;
  }
  if (f.piso && (e.piso || '') !== f.piso) return false;
  if (f.tipo && e.tipo !== f.tipo) return false;
  if (f.modelo && e.marca_modelo !== f.modelo) return false;
  if (f.ram && (/^\d+GB$/.test(f.ram) ? grupoRam(e.ram) !== f.ram : e.ram !== f.ram)) return false;
  if (f.accesorio && !['Si', 'Si 2'].includes(e[f.accesorio])) return false;
  if (f.estadoIn && !f.estadoIn.split(',').map(x => x.trim()).includes(e.estado)) return false;
  if (f.pendiente && PENDIENTES[f.pendiente] && !PENDIENTES[f.pendiente].es(e)) return false;
  return true;
}

// Asignados agrupados por piso › mesa › agente
function agrupar(lista) {
  const pisos = new Map();
  for (const e of lista) {
    const piso = e.persona_id ? (e.agente_piso || e.piso || SIN_PISO) : (e.piso || SIN_PISO);
    const mesa = e.persona_id ? (e.agente_mesa || 'Sin mesa') : 'Sin ficha de agente';
    const agente = e.persona_id ? `p${e.persona_id}` : `t${String(e.responsable || '').trim().toUpperCase() || '—'}`;
    if (!pisos.has(piso)) pisos.set(piso, new Map());
    const mesas = pisos.get(piso);
    if (!mesas.has(mesa)) mesas.set(mesa, new Map());
    const agentes = mesas.get(mesa);
    if (!agentes.has(agente)) agentes.set(agente, { persona_id: e.persona_id, nombre: e.agente || String(e.responsable || '').trim() || 'Sin agente', codigo: e.codigo_agente, estado: e.agente_estado, equipos: [] });
    agentes.get(agente).equipos.push(e);
  }
  return [...pisos.entries()].sort(([a], [b]) => (a === SIN_PISO) - (b === SIN_PISO) || ordenTexto(a, b))
    .map(([piso, mesas]) => ({ piso, mesas: [...mesas.entries()].sort(([a], [b]) => ordenTexto(a, b))
      .map(([mesa, ags]) => ({ mesa, agentes: [...ags.values()].sort((x, y) => ordenTexto(x.nombre, y.nombre)) })) }));
}

export default function Inventario({ refresh, rol, esGlobal, edificioSel, showToast, externalFilters }) {
  const esAdmin = rol === 'admin';
  const puedeExportar = rol === 'admin' || rol === 'observador';

  // Filtros externos: cada vez que llegan otros, mandan sobre lo elegido
  const extKey = JSON.stringify(externalFilters || null);
  const [extPrevio, setExtPrevio] = useState(extKey);
  const [estado, setEstado] = useState(() => desdeExterno(externalFilters));
  if (extKey !== extPrevio) { setExtPrevio(extKey); setEstado(desdeExterno(externalFilters)); }
  const { filtros, vista } = estado;
  const setVista = (v) => setEstado(s => ({ ...s, vista: v }));
  const setFiltro = (k, v) => setEstado(s => ({ ...s, filtros: { ...s.filtros, [k]: v } }));

  // Edificio de la lista: el que pidió quien nos trajo, o el que está en foco
  const edificio = esGlobal ? (externalFilters?.edificio ?? edificioSel ?? null) : null;
  const [recarga, setRecarga] = useState(0);
  const clave = [edificio, refresh, recarga].join('|');
  const [carga, setCarga] = useState({ clave: null, lista: null, bajasMes: null, error: '' });
  const vigente = carga.clave === clave;
  const lista = vigente ? carga.lista : null;
  const [papelera, setPapelera] = useState(false);
  const [estandar, setEstandar] = useState(false);
  const [exportando, setExportando] = useState(false);

  useEffect(() => {
    let vivo = true;
    const d = new Date();
    const mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    Promise.all([getInventario(edificio), getBajas({ mes, ...(edificio != null ? { edificio } : {}) }).catch(() => [])])
      .then(([l, b]) => vivo && setCarga({ clave, lista: l, bajasMes: b.reduce((s, x) => s + parseInt(x.cantidad), 0), error: '' }))
      .catch(e => vivo && setCarga({ clave, lista: null, bajasMes: null, error: e?.response?.data?.error || 'No se pudo cargar el inventario' }));
    return () => { vivo = false; };
  }, [clave, edificio]);

  const filtrados = useMemo(() => (lista || []).filter(e => coincide(e, filtros)), [lista, filtros]);
  const porCiclo = useMemo(() => {
    const c = { bodega: [], asignado: [], reparacion: [] };
    for (const e of filtrados) c[cicloDe(e)].push(e);
    c.reparacion.sort((a, b) => b.dias_estado - a.dias_estado);
    return c;
  }, [filtrados]);
  const opciones = useMemo(() => {
    const l = lista || [];
    const uniq = (f) => [...new Set(l.map(f).filter(Boolean))].sort(ordenTexto);
    return { pisos: uniq(e => e.piso), tipos: uniq(e => e.tipo), modelos: uniq(e => e.marca_modelo) };
  }, [lista]);

  if (carga.error && vigente) return <Pagina><Migas items={[{ label: 'Inventario' }]} /><div className="table-empty card"><p>{carga.error}</p></div></Pagina>;

  const nombreEdificio = edificio != null || !esGlobal ? lista?.find(e => e.edificio)?.edificio : null;
  const idEdificio = lista?.find(e => e.edificio_id)?.edificio_id;
  const migas = nombreEdificio ? migasDe({ edificio_id: idEdificio, edificio: nombreEdificio }, { label: 'Inventario' }) : [{ label: 'Inventario', icono: <Package size={13} /> }];
  const hayFiltros = Object.values(filtros).some(Boolean);
  const recargar = () => setRecarga(r => r + 1);

  const exportar = async () => {
    setExportando(true);
    try {
      const params = { ...(ESTADO_DE_VISTA[vista] ? { estado: ESTADO_DE_VISTA[vista] } : {}), ...(filtros.search ? { search: filtros.search } : {}),
        ...(filtros.piso ? { piso: filtros.piso } : {}), ...(filtros.modelo ? { modelo: filtros.modelo } : {}), ...(filtros.ram ? { ram: filtros.ram } : {}),
        ...(filtros.accesorio ? { accesorio: filtros.accesorio } : {}), ...(edificio != null ? { edificio } : {}) };
      const blob = await exportarExcel(params);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inventario_equipos_${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      showToast?.('Excel exportado correctamente');
    } catch { showToast?.('Error al exportar', 'error'); } finally { setExportando(false); }
  };

  const total = lista?.length ?? 0;
  const cuenta = (n) => (lista ? (hayFiltros ? `${n} de ${total}` : n) : '…');
  const tarjetas = [
    { key: 'todos', icono: Laptop, etiqueta: 'Todos los equipos', valor: lista ? (hayFiltros ? `${filtrados.length} de ${total}` : total) : '…', tono: vista === 'todos' ? 'info' : 'neutro', onClick: () => setVista('todos') },
    { key: 'disponibles', icono: PackageCheck, etiqueta: 'Disponibles (bodega)', valor: cuenta(porCiclo.bodega.length), tono: vista === 'disponibles' ? 'info' : porCiclo.bodega.length ? 'ok' : 'ambar', onClick: () => setVista('disponibles') },
    { key: 'asignados', icono: UserCheck, etiqueta: 'Asignados (en uso)', valor: cuenta(porCiclo.asignado.length), tono: vista === 'asignados' ? 'info' : 'neutro', onClick: () => setVista('asignados') },
    { key: 'reparacion', icono: Wrench, etiqueta: 'En reparación', valor: cuenta(porCiclo.reparacion.length), tono: vista === 'reparacion' ? 'info' : porCiclo.reparacion.length ? 'ambar' : 'neutro', onClick: () => setVista('reparacion') },
    { key: 'baja', icono: Ban, etiqueta: 'De baja este mes', valor: carga.bajasMes ?? '…', tono: vista === 'baja' ? 'info' : 'neutro', onClick: () => setVista('baja') },
    { key: 'stock', icono: Boxes, etiqueta: 'Stock de accesorios', valor: 'Ver', tono: vista === 'stock' ? 'info' : 'neutro', onClick: () => setVista('stock') },
  ];

  const elegirPendiente = (it) => {
    if (it.key === 'sin_disponibles') { setEstado(s => ({ ...s, vista: 'disponibles' })); return; }
    const p = PENDIENTES[it.key];
    setEstado(s => s.filtros.pendiente === it.key
      ? { ...s, filtros: { ...s.filtros, pendiente: '' } }
      : { vista: p.vista, filtros: { ...s.filtros, pendiente: it.key } });
  };

  const chips = [
    filtros.pendiente && ['pendiente', pendientesDe(lista || []).find(p => p.key === filtros.pendiente)?.titulo || 'Pendiente'],
    filtros.ram && ['ram', `RAM: ${filtros.ram}`],
    filtros.accesorio && ['accesorio', `Con ${ACCESORIO_LABEL[filtros.accesorio] || filtros.accesorio}`],
    filtros.estadoIn && ['estadoIn', `Estado: ${filtros.estadoIn.split(',').join(' / ')}`],
  ].filter(Boolean);

  const vacio = (txt) => <p className="ui-ayuda">{hayFiltros ? 'Nada coincide con la búsqueda o los filtros.' : txt}</p>;
  const listaPlana = (items, txt, opts) => !lista ? <div className="skeleton-bar" style={{ height: 160, borderRadius: 12 }} />
    : !items.length ? vacio(txt)
    : <div className="ui-lista">{items.map(e => <FilaEquipo key={e.id} eq={e} {...opts} />)}</div>;

  let contenido;
  if (vista === 'baja') contenido = <VistaBajas rol={rol} esGlobal={esGlobal} edificio={edificio} refresh={refresh} showToast={showToast} onCambio={recargar} />;
  else if (vista === 'stock') contenido = <VistaStock esGlobal={esGlobal} edificio={edificio} refresh={refresh} />;
  else if (vista === 'asignados') {
    const grupos = agrupar(porCiclo.asignado);
    contenido = (
      <Seccion icono={UserCheck} titulo="Asignados" contador={lista ? porCiclo.asignado.length : null} ayuda="Por piso, mesa y agente. Toca un equipo para devolverlo, reasignarlo o enviarlo a reparación desde su ficha.">
        {!lista ? <div className="skeleton-bar" style={{ height: 160, borderRadius: 12 }} /> : !grupos.length ? vacio('No hay equipos asignados.') : grupos.map(g => (
          <div key={g.piso} className="inv-grupo">
            <h4><Layers size={14} /> {g.piso}</h4>
            {g.mesas.map(m => (
              <div key={m.mesa} className="inv-subgrupo">
                <h5><Armchair size={12} /> {m.mesa}</h5>
                {m.agentes.map(a => (
                  <div key={`${a.persona_id}-${a.nombre}`} className="ui-lista">
                    <div className="inv-agente">
                      {a.persona_id ? <Link to={rutaAgente(a.persona_id)}>{a.nombre}</Link> : <span>{a.nombre}</span>}
                      {a.codigo && <span className="ui-codigo">{a.codigo}</span>}
                      {!a.persona_id && <Indicador tono="ambar">sin ficha de agente</Indicador>}
                      {['baja', 'no_tomado'].includes(a.estado) && <Indicador tono="rojo">de baja: recuperar</Indicador>}
                    </div>
                    {a.equipos.map(e => <FilaEquipo key={e.id} eq={e} mostrarAgente={false} mostrarUbicacion={esGlobal && edificio == null} />)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </Seccion>
    );
  } else if (vista === 'reparacion') {
    contenido = (
      <Seccion icono={Wrench} titulo="En reparación / revisión" contador={lista ? porCiclo.reparacion.length : null} ayuda="Los que llevan más tiempo, primero. Abre la ficha para registrar el resultado.">
        {!lista ? <div className="skeleton-bar" style={{ height: 160, borderRadius: 12 }} /> : !porCiclo.reparacion.length ? vacio('No hay equipos en reparación.') : (
          <div className="ui-lista">{porCiclo.reparacion.map(e => (
            <FilaEquipo key={e.id} eq={e}>{e.estado_nota && <Indicador tono={tonoDias(e.dias_estado)} title={`Desde ${textoDias(e.dias_estado)}`}>{e.estado_nota}</Indicador>}</FilaEquipo>
          ))}</div>
        )}
      </Seccion>
    );
  } else if (vista === 'disponibles') {
    contenido = (
      <Seccion icono={PackageCheck} titulo="Disponibles (bodega)" contador={lista ? porCiclo.bodega.length : null} ayuda="Listos para asignar: abre uno y elige al agente.">
        {listaPlana(porCiclo.bodega, 'No hay equipos disponibles.', { mostrarAgente: false })}
      </Seccion>
    );
  } else {
    contenido = (
      <Seccion icono={Laptop} titulo="Todos los equipos" contador={lista ? filtrados.length : null}>
        {listaPlana(filtrados, 'Todavía no hay equipos cargados.')}
      </Seccion>
    );
  }

  const conFiltros = !['baja', 'stock'].includes(vista);

  return (
    <Pagina>
      <Migas items={migas} />
      <CabeceraFicha icono={Package} titulo="Inventario" codigo={nombreEdificio || (esGlobal ? 'Todos los edificios' : null)}
        subtitulo={lista ? `${total} equipos activos · ${porCiclo.bodega.length} disponibles · ${porCiclo.asignado.length} asignados · ${porCiclo.reparacion.length} en reparación` : 'Cargando…'}
        acciones={<>
          {puedeExportar && conFiltros && <button className="btn btn-secondary btn-sm" onClick={exportar} disabled={exportando}><Download size={14} /> {exportando ? 'Exportando…' : 'Exportar Excel'}</button>}
          {esAdmin && <button className="btn btn-ghost btn-sm" onClick={() => setPapelera(true)} title="Equipos eliminados por error"><Trash size={14} /> Papelera</button>}
          {esAdmin && <button className="btn btn-ghost btn-sm" onClick={() => setEstandar(true)} title="IDs de activo: SIGLA-TIPO-NNNN"><Hash size={14} /> IDs estándar</button>}
        </>} />

      <SiguientePaso tono="info" etiqueta="¿Falta un equipo?" texto="Los equipos se registran al crear un agente en su piso (Edificios › piso › Nuevo agente)" />

      <Seccion titulo="Qué falta aquí">
        {lista ? <ListaPendientes items={pendientesDe(lista)} activo={filtros.pendiente} onElegir={elegirPendiente} vacio="Inventario en orden: nada pendiente." />
          : <div className="skeleton-bar" style={{ height: 40, borderRadius: 10 }} />}
      </Seccion>

      <TarjetasResumen items={tarjetas} />

      {conFiltros && <TableroInventario lista={lista} mostrarEdificio={esGlobal && edificio == null} />}

      {conFiltros && (
        <div className="card ui-seccion">
          <div className="inv-filtros">
            <label className="sa-buscar inv-buscar"><Search size={14} />
              <input className="form-input" value={filtros.search} onChange={e => setFiltro('search', e.target.value)} placeholder="ID de activo, serie, modelo, agente o AG-0000" aria-label="Buscar equipo" />
            </label>
            {opciones.pisos.length > 1 && (
              <select className="form-input" value={filtros.piso} onChange={e => setFiltro('piso', e.target.value)} aria-label="Piso">
                <option value="">Todos los pisos</option>
                {opciones.pisos.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            )}
            {opciones.tipos.length > 1 && (
              <select className="form-input" value={filtros.tipo} onChange={e => setFiltro('tipo', e.target.value)} aria-label="Tipo">
                <option value="">Todos los tipos</option>
                {opciones.tipos.map(t => <option key={t} value={t}>{TIPOS_EQUIPO[t] || t}</option>)}
              </select>
            )}
            {opciones.modelos.length > 1 && (
              <select className="form-input" value={filtros.modelo} onChange={e => setFiltro('modelo', e.target.value)} aria-label="Modelo">
                <option value="">Todos los modelos</option>
                {opciones.modelos.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            )}
            {hayFiltros && <button className="btn btn-ghost btn-sm" onClick={() => setEstado(s => ({ ...s, filtros: { ...FILTROS_VACIOS } }))}>Limpiar</button>}
          </div>
          {chips.length > 0 && (
            <div className="inv-chips">
              <span className="text-muted">Filtro activo:</span>
              {chips.map(([k, label]) => <button key={k} type="button" className="inv-chip" onClick={() => setFiltro(k, '')} title="Quitar filtro">{label} <X size={12} /></button>)}
            </div>
          )}
        </div>
      )}

      {contenido}

      {papelera && <PapeleraModal onClose={() => setPapelera(false)} onCambio={recargar} showToast={showToast} />}
      {estandar && <EstandarizarIds onClose={() => setEstandar(false)} onHecho={(n) => { setEstandar(false); showToast?.(`${n} equipos con su ID estándar`); recargar(); }} />}
    </Pagina>
  );
}
