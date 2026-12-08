// Gobernanza › Organización: áreas, roles, quiénes los ocupan (titulares) y a
// quién reporta cada uno. Antes era la pestaña "Estructura funcional" de SGSI.
// La ficha del rol, el organigrama y el formulario son los de SGSI.
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Network, Users, UserX, ClipboardList, Sparkles, FileStack, Plus, Pencil, ListTree, Building, ArrowUp, ArrowDown, ListChecks } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador } from '../ui';
import { Organigrama, FichaRol, LeyendaSensibilidad } from '../SGSI';
import { Escenario3D, AtencionAhora } from '../ui/Vista3D';
import { getRolesSgsi, getAreasSgsi, getSeguridadProcedimientos, getPlanAcciones } from '../../api';
import { Filtros, Cargando } from './piezas';
import { RUTAS_GOB, SENSIBILIDAD, ESTADOS_DOC, completitudRol, TOTAL_CAMPOS_ROL, listaComas, iniciales, useFiltros, fmtFecha, rutaDoc } from './comun';

const FILTROS = {
  sin_titular: { label: 'Sin titular', prueba: r => !listaComas(r.titulares).length && !r.nuevo },
  incompletos: { label: 'Incompletos', prueba: r => completitudRol(r) < TOTAL_CAMPOS_ROL },
  nuevos: { label: 'Por crear', prueba: r => r.nuevo },
};

export default function Organizacion({ showToast }) {
  const toast = showToast || (() => {});
  const [roles, setRoles] = useState(null);
  const [areas, setAreas] = useState([]);
  const [docs, setDocs] = useState([]);
  const [acciones, setAcciones] = useState([]);
  const [error, setError] = useState('');
  const [ficha, setFicha] = useState(null); // rol abierto en el formulario de SGSI ({} = nuevo)
  const [f, poner] = useFiltros();
  const navigate = useNavigate();

  const cargar = useCallback(() => {
    getRolesSgsi().then(setRoles).catch(() => setError('No se pudo cargar la organización.'));
    getAreasSgsi().then(a => setAreas(a || [])).catch(() => {});
    getSeguridadProcedimientos().then(setDocs).catch(() => {});
    getPlanAcciones().then(setAcciones).catch(() => {});
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const porId = useMemo(() => new Map((roles || []).map(r => [r.id, r])), [roles]);
  if (!roles) return <Cargando error={error} />;

  const filtro = FILTROS[f.filtro];
  const visibles = roles.filter(r => (!f.area || (r.area || '__sin') === f.area) && (!filtro || filtro.prueba(r)));
  const listaAreas = [...areas, ...(roles.some(r => !r.area) ? [''] : [])];
  const cuenta = (k) => roles.filter(FILTROS[k].prueba).length;
  const sel = f.rol ? porId.get(Number(f.rol)) : null;
  const docsDe = (id) => docs.filter(d => d.responsable_rol_id === id);
  const accionesDe = (id) => acciones.filter(a => a.responsable_rol_id === id && !a.completado);

  const sinRol = docs.filter(d => d.tipo !== 'politica' && !d.responsable_rol_id).length;
  const sinTitular = roles.filter(FILTROS.sin_titular.prueba);
  const incompletos = roles.filter(r => FILTROS.incompletos.prueba(r) && !FILTROS.sin_titular.prueba(r));
  const pendientes = [
    ...sinTitular.slice(0, 4).map(r => ({ key: `t${r.id}`, tono: 'ambar', titulo: `Nombrar quién ocupa "${r.nombre}"`, accion: 'Abrir rol', rol: r })),
    ...(sinTitular.length > 4 ? [{ key: 'tmas', tono: 'ambar', titulo: `…y ${sinTitular.length - 4} roles más sin titular`, accion: 'Ver todos', filtro: 'sin_titular' }] : []),
    ...incompletos.slice(0, 3).map(r => ({ key: `c${r.id}`, tono: 'neutro', titulo: `Completar misión, funciones o accesos de "${r.nombre}"`, accion: 'Abrir rol', rol: r })),
    ...(incompletos.length > 3 ? [{ key: 'cmas', tono: 'neutro', titulo: `…y ${incompletos.length - 3} roles más incompletos`, accion: 'Ver todos', filtro: 'incompletos' }] : []),
  ];
  const elegirPendiente = (p) => (p.rol ? poner({ rol: p.rol.id }) : poner({ filtro: p.filtro, rol: null }));

  const filaRol = (r) => {
    const s = SENSIBILIDAD[r.sensibilidad || ''];
    const jefes = (r.reporta_a || []).map(id => porId.get(id)?.nombre).filter(Boolean);
    const titulares = listaComas(r.titulares);
    const nDocs = docsDe(r.id).length;
    return (
      <FilaFicha key={r.id} onClick={() => poner({ rol: r.id })} icono={iniciales(r.nombre)} titulo={r.nombre}
        detalle={[titulares.length ? titulares.join(', ') : (r.nuevo ? 'Rol por crear' : 'Sin titular'), jefes.length ? `reporta a ${jefes.join(', ')}` : 'no reporta a nadie'].join(' · ')}
        estado={<Indicador tono={s.tono} title="Sensibilidad de la información que maneja">{s.label}</Indicador>}>
        {nDocs > 0 && <span className="gob-nota">{nDocs} doc.</span>}
        {completitudRol(r) < TOTAL_CAMPOS_ROL && <Indicador tono="neutro">{completitudRol(r)}/{TOTAL_CAMPOS_ROL} datos</Indicador>}
      </FilaFicha>
    );
  };

  const organigrama = f.vista !== 'area';

  return (
    <Pagina>
      <CabeceraFicha icono={Network} titulo="Organización"
        subtitulo={<><span>Áreas de la empresa, sus roles, quién ocupa cada uno y a quién reporta.</span><span>Los procesos, políticas y acciones se asignan a estos roles.</span></>}
        acciones={<button className="btn btn-primary btn-sm" onClick={() => setFicha({ area: f.area && f.area !== '__sin' ? f.area : '' })}><Plus size={14} /> Nuevo rol</button>} />


      {/* Organigrama en primer plano (60%) con la ficha del rol al lado (40%) */}
      {organigrama && (
        <Escenario3D icono={Network} titulo="Jerarquías (organigrama)"
          filtros={[['', 'Todas las áreas'], ...listaAreas.map(a => [a || '__sin', a || 'Sin área', roles.filter(r => (r.area || '') === a).length])]}
          filtro={f.area || ''} onFiltro={v => poner({ area: v })}
          escena={<>
            <Filtros etiqueta="Mostrar" valor={f.filtro || ''} onCambiar={v => poner({ filtro: v })}
              opciones={[{ valor: '', label: 'Todos' }, ...Object.entries(FILTROS).map(([k, x]) => ({ valor: k, label: x.label, n: cuenta(k) }))]} />
            <LeyendaSensibilidad />
            {visibles.length === 0 ? <p className="gob-vacio">No hay roles con este filtro.</p>
              : <Organigrama roles={visibles} onAbrir={r => poner({ rol: r.id })} />}
          </>}
          panel={<>
            <Filtros opciones={[{ valor: '', label: 'Organigrama' }, { valor: 'area', label: 'Lista por área' }]} valor="" onCambiar={v => poner({ vista: v })} />
            {sel
              ? <FichaDelRol rol={sel} porId={porId} roles={roles} docs={docsDe(sel.id)} acciones={accionesDe(sel.id)}
                  onElegir={(id) => poner({ rol: id })} onCerrar={() => poner({ rol: null })} onEditar={() => setFicha(sel)} />
              : <>
                  <AtencionAhora items={pendientes} onElegir={elegirPendiente} />
                  <section className="card v3d-inspector"><p className="v3d-inspector-vacio">Toca un rol del organigrama para ver aquí su ficha: a quién reporta, quién le reporta, sus documentos y acciones.</p></section>
                </>}
          </>} />
      )}

      <TarjetasResumen items={[
        { key: 'roles', icono: Users, etiqueta: 'Roles', valor: roles.length, onClick: () => poner({ filtro: null, area: null }) },
        { key: 'areas', icono: Building, etiqueta: 'Áreas con roles', valor: new Set(roles.map(r => r.area).filter(Boolean)).size, onClick: () => poner({ filtro: null, area: null }) },
        { key: 'sin', icono: UserX, etiqueta: 'Sin titular', valor: cuenta('sin_titular'), tono: cuenta('sin_titular') ? 'ambar' : 'ok', onClick: () => poner({ filtro: 'sin_titular' }) },
        { key: 'inc', icono: ClipboardList, etiqueta: 'Incompletos', valor: cuenta('incompletos'), tono: cuenta('incompletos') ? 'ambar' : 'ok', onClick: () => poner({ filtro: 'incompletos' }) },
        { key: 'nue', icono: Sparkles, etiqueta: 'Roles por crear', valor: cuenta('nuevos'), tono: 'info', onClick: () => poner({ filtro: 'nuevos' }) },
        { key: 'docs', icono: FileStack, etiqueta: 'Procesos sin rol responsable', valor: sinRol, tono: sinRol ? 'ambar' : 'ok', onClick: () => navigate(`${RUTAS_GOB.procesos}?filtro=sin_rol`) },
      ]} />

      {!organigrama && sel && <FichaDelRol rol={sel} porId={porId} roles={roles} docs={docsDe(sel.id)} acciones={accionesDe(sel.id)}
        onElegir={(id) => poner({ rol: id })} onCerrar={() => poner({ rol: null })} onEditar={() => setFicha(sel)} />}

      {!organigrama && <Seccion icono={ListTree} titulo={organigrama ? 'Jerarquías (organigrama)' : 'Roles por área'} contador={visibles.length}
        acciones={
          <Filtros opciones={[{ valor: '', label: 'Organigrama' }, { valor: 'area', label: 'Lista por área' }]} valor={organigrama ? '' : 'area'} onCambiar={v => poner({ vista: v })} />
        }
        ayuda={organigrama ? 'Cada rol está debajo de quien lo dirige; las líneas van a quien reporta. Toca un rol para abrir su ficha.' : 'Toca un rol para ver qué documentos y acciones tiene a cargo.'}>
        <Filtros etiqueta="Área" valor={f.area || ''} onCambiar={v => poner({ area: v })}
          opciones={[{ valor: '', label: 'Todas', n: roles.length }, ...listaAreas.map(a => ({ valor: a || '__sin', label: a || 'Sin área', n: roles.filter(r => (r.area || '') === a).length }))]} />
        <Filtros etiqueta="Mostrar" valor={f.filtro || ''} onCambiar={v => poner({ filtro: v })}
          opciones={[{ valor: '', label: 'Todos' }, ...Object.entries(FILTROS).map(([k, x]) => ({ valor: k, label: x.label, n: cuenta(k) }))]} />
        {visibles.length === 0 && <p className="gob-vacio">No hay roles con este filtro.</p>}
        {listaAreas.filter(a => !f.area || (a || '__sin') === f.area).map(a => {
            const deArea = visibles.filter(r => (r.area || '') === a);
            if (!deArea.length) return null;
            return (
              <div key={a || '__sin'} className="gob-grupo">
                <div className="gob-grupo-titulo">{a || 'Sin área'} <span className="ui-contador">{deArea.length}</span></div>
                {deArea.map(filaRol)}
              </div>
            );
          })}
      </Seccion>}

      {!organigrama && (
        <Seccion icono={ClipboardList} titulo="Qué falta aquí" contador={pendientes.length || null}>
          <ListaPendientes items={pendientes} onElegir={elegirPendiente} vacio="Todos los roles tienen titular y están completos." />
        </Seccion>
      )}

      {ficha && (
        <FichaRol key={ficha.id || 'nuevo'} rol={ficha} roles={roles} areas={areas} toast={toast}
          onClose={() => setFicha(null)} onGuardado={() => { setFicha(null); cargar(); }} />
      )}
    </Pagina>
  );
}

// Lo que tiene a cargo un rol: documentos (políticas, procesos,
// procedimientos) y acciones del plan; a quién reporta y quién le reporta.
function FichaDelRol({ rol, porId, roles, docs, acciones, onElegir, onCerrar, onEditar }) {
  const s = SENSIBILIDAD[rol.sensibilidad || ''];
  const jefes = (rol.reporta_a || []).map(id => porId.get(id)).filter(Boolean);
  const equipo = roles.filter(r => r.reporta_a?.includes(rol.id));
  const titulares = listaComas(rol.titulares);
  return (
    <>
      <CabeceraFicha avatar={iniciales(rol.nombre)} tono={s.tono === 'info' ? undefined : s.tono} titulo={rol.nombre}
        chips={<Indicador tono={s.tono}>Sensibilidad {s.label}</Indicador>}
        subtitulo={<>
          <span>{rol.area || 'Sin área'} · {titulares.length ? titulares.join(', ') : (rol.nuevo ? 'Rol por crear' : 'Sin titular')}</span>
          {rol.mision && <span>{rol.mision}</span>}
        </>}
        acciones={<>
          <button className="btn btn-primary btn-sm" onClick={onEditar}><Pencil size={14} /> Ver ficha completa</button>
          <button className="btn btn-ghost btn-sm" onClick={onCerrar}>Cerrar</button>
        </>} />
      <Seccion icono={Network} titulo="Dónde está en la organización">
        <dl className="gob-doc-datos">
          <dt><ArrowUp size={13} /> Reporta a</dt>
          <dd>{jefes.length ? jefes.map(j => <button key={j.id} className="gob-enlace" onClick={() => onElegir(j.id)}>{j.nombre}</button>) : <span className="gob-nota">Nadie (o por definir)</span>}</dd>
          <dt><ArrowDown size={13} /> Le reportan</dt>
          <dd>{equipo.length ? equipo.map(j => <button key={j.id} className="gob-enlace" onClick={() => onElegir(j.id)}>{j.nombre}</button>) : <span className="gob-nota">Nadie</span>}</dd>
        </dl>
      </Seccion>
      <Seccion icono={FileStack} titulo="Documentos a cargo" contador={docs.length}>
        {docs.length === 0 ? <p className="gob-vacio">No es responsable de ninguna política, proceso ni procedimiento.</p> : (
          <div className="ui-lista">
            {docs.map(d => {
              const e = ESTADOS_DOC[d.estado] || ESTADOS_DOC.borrador;
              return <FilaFicha key={d.id} to={rutaDoc(d)} icono={<FileStack size={16} />} titulo={d.titulo} codigo={d.codigo}
                detalle={`${{ politica: 'Política', proceso: 'Proceso', procedimiento: 'Procedimiento' }[d.tipo] || 'Documento'} · v${d.version}`}
                estado={<Indicador tono={e.tono}>{e.label}</Indicador>} />;
            })}
          </div>
        )}
      </Seccion>
      <Seccion icono={ListChecks} titulo="Acciones pendientes a cargo" contador={acciones.length}
        acciones={<Link className="btn btn-ghost btn-sm" to={`${RUTAS_GOB.plan}?rol=${rol.id}`}>Ver en el plan</Link>}>
        {acciones.length === 0 ? <p className="gob-vacio">No tiene acciones pendientes en el plan.</p> : (
          <div className="ui-lista">
            {acciones.map(a => (
              <FilaFicha key={a.id} to={`${RUTAS_GOB.plan}?accion=${a.id}`} icono={<ListChecks size={16} />} titulo={a.descripcion}
                detalle={a.fecha_limite ? `Para el ${fmtFecha(a.fecha_limite)}` : 'Sin fecha'}
                estado={a.dias != null && a.dias < 0 ? <Indicador tono="rojo">Vencida</Indicador> : null} />
            ))}
          </div>
        )}
      </Seccion>
    </>
  );
}
