// Gobernanza › Riesgos y controles: qué puede salir mal (riesgos), qué lo
// evita (controles, con su evidencia) y qué información hay que proteger
// (activos de información). Antes era la página Seguridad; el plan de acción
// y los procedimientos pasaron a sus propias secciones.
import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, AlertTriangle, CircleCheck, FileCheck2, Layers, Workflow, Building2, ClipboardList, X } from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, ListaPendientes, FilaFicha, Indicador } from '../ui';
import { RiesgosTab, ControlesTab, ActivosTab, FlujoView, EdificiosView } from '../Seguridad';
import {
  getSeguridadCatalogos, getSeguridadRiesgos, getSeguridadControles, getSeguridadActivos,
  getPlanAcciones, getEvidenciaControles, guardarEvidenciaControl,
} from '../../api';
import { Filtros, Cargando } from './piezas';
import { RUTAS_GOB, useFiltros, errorDe, fmtFecha, hoyISO } from './comun';

const VISTAS = [
  { valor: 'riesgos', label: 'Riesgos', Icono: AlertTriangle },
  { valor: 'controles', label: 'Controles', Icono: CircleCheck },
  { valor: 'evidencia', label: 'Evidencia', Icono: FileCheck2 },
  { valor: 'activos', label: 'Activos de información', Icono: Layers },
  { valor: 'relacion', label: 'Riesgo → control → acción', Icono: Workflow },
  { valor: 'edificios', label: 'Por edificio', Icono: Building2 },
];
const FILTROS_RIESGO = {
  altos: { label: 'Altos abiertos', prueba: r => r.nivel === 'alto' && r.estado !== 'resuelto' },
  abiertos: { label: 'Abiertos', prueba: r => r.estado !== 'resuelto' },
  sin_control: { label: 'Sin control', prueba: (r, ctrls) => !ctrls.some(c => c.riesgo_relacionado === r.id) },
};
const FILTROS_CONTROL = {
  sin_evidencia: { label: 'Sin evidencia', prueba: c => c.estado !== 'no_implementado' && !String(c.evidencia || '').trim() },
  no_implementado: { label: 'No implementados', prueba: c => c.estado === 'no_implementado' },
  parcial: { label: 'Parciales', prueba: c => c.estado === 'parcial' },
};
const EST_CTRL = { implementado: ['Implementado', 'ok'], parcial: ['Parcial', 'ambar'], no_implementado: ['No implementado', 'rojo'] };

export default function RiesgosControles({ showToast }) {
  const toast = showToast || (() => {});
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [evidencia, setEvidencia] = useState(null); // control al que se le registra evidencia
  const [f, poner] = useFiltros();

  const cargar = useCallback(() => Promise.all([
    getSeguridadCatalogos(), getSeguridadRiesgos(), getSeguridadControles(), getSeguridadActivos(),
    getPlanAcciones(), getEvidenciaControles(),
  ]).then(([cat, riesgos, controles, activos, acciones, ev]) => {
    const porId = new Map(ev.map(x => [x.id, x]));
    setD({ cat, riesgos, activos, acciones, controles: controles.map(c => ({ ...c, ...porId.get(c.id) })) });
  }).catch(() => setError('No se pudieron cargar los riesgos y controles.')), []);
  useEffect(() => { cargar(); }, [cargar]);

  if (!d) return <Cargando error={error} />;
  const { cat, riesgos, controles, activos, acciones } = d;
  const ver = VISTAS.some(v => v.valor === f.ver) ? f.ver : 'riesgos';

  const nR = (k) => riesgos.filter(r => FILTROS_RIESGO[k].prueba(r, controles)).length;
  const nC = (k) => controles.filter(FILTROS_CONTROL[k].prueba).length;
  const pctImpl = controles.length ? Math.round(100 * controles.filter(c => c.estado === 'implementado').length / controles.length) : 0;
  const sinDueno = activos.filter(a => !a.dueno_actor).length;

  const altosSinControl = riesgos.filter(r => FILTROS_RIESGO.altos.prueba(r) && FILTROS_RIESGO.sin_control.prueba(r, controles));
  const sinEv = controles.filter(FILTROS_CONTROL.sin_evidencia.prueba);
  const pendientes = [
    ...altosSinControl.map(r => ({ key: `r${r.id}`, tono: 'rojo', titulo: `Riesgo alto sin control: ${r.id} · ${r.titulo}`, accion: 'Ver riesgos', ir: { ver: 'riesgos', filtro: 'sin_control' } })),
    ...(sinEv.length ? [{ key: 'ev', tono: 'ambar', titulo: `${sinEv.length} controles dicen estar implementados (o parciales) pero no tienen evidencia`, accion: 'Registrar evidencia', ir: { ver: 'evidencia', filtro: 'sin_evidencia' } }] : []),
    ...(sinDueno ? [{ key: 'ad', tono: 'ambar', titulo: `${sinDueno} activos de información sin dueño`, accion: 'Ver activos', ir: { ver: 'activos', filtro: null } }] : []),
  ];

  const filtroR = FILTROS_RIESGO[f.filtro];
  const filtroC = FILTROS_CONTROL[f.filtro];
  const riesgosVis = filtroR ? riesgos.filter(r => filtroR.prueba(r, controles)) : riesgos;
  const controlesVis = filtroC ? controles.filter(filtroC.prueba) : controles;
  const evidenciaVis = (filtroC ? controles.filter(filtroC.prueba) : controles.filter(c => c.estado !== 'no_implementado'));
  const recargar = () => cargar();

  return (
    <Pagina>
      <CabeceraFicha icono={ShieldCheck} titulo="Riesgos y controles"
        subtitulo={<><span>Qué puede salir mal, qué lo evita y qué información hay que proteger.</span>
          <span>Las tareas para cerrar riesgos están en el <Link className="gob-enlace" to={RUTAS_GOB.plan}>Plan de acción</Link>.</span></>} />

      <TarjetasResumen items={[
        { key: 'alt', icono: AlertTriangle, etiqueta: 'Riesgos altos abiertos', valor: nR('altos'), tono: nR('altos') ? 'rojo' : 'ok', onClick: () => poner({ ver: 'riesgos', filtro: 'altos' }) },
        { key: 'abi', icono: AlertTriangle, etiqueta: 'Riesgos abiertos', valor: `${nR('abiertos')} de ${riesgos.length}`, tono: nR('abiertos') ? 'ambar' : 'ok', onClick: () => poner({ ver: 'riesgos', filtro: 'abiertos' }) },
        { key: 'imp', icono: CircleCheck, etiqueta: 'Controles implementados', valor: `${pctImpl}%`, tono: pctImpl >= 80 ? 'ok' : pctImpl >= 40 ? 'ambar' : 'rojo', onClick: () => poner({ ver: 'controles', filtro: null }) },
        { key: 'ev', icono: FileCheck2, etiqueta: 'Controles sin evidencia', valor: nC('sin_evidencia'), tono: nC('sin_evidencia') ? 'ambar' : 'ok', onClick: () => poner({ ver: 'evidencia', filtro: 'sin_evidencia' }) },
        { key: 'act', icono: Layers, etiqueta: 'Activos de información', valor: activos.length, tono: sinDueno ? 'ambar' : 'neutro', onClick: () => poner({ ver: 'activos', filtro: null }) },
      ]} />

      <Seccion icono={ClipboardList} titulo="Qué falta aquí" contador={pendientes.length || null}>
        <ListaPendientes items={pendientes} onElegir={p => poner(p.ir)} vacio="Todos los riesgos altos tienen control y los controles tienen evidencia." />
      </Seccion>

      <Filtros valor={ver} onCambiar={v => poner({ ver: v, filtro: null })} opciones={VISTAS.map(v => ({ valor: v.valor, label: v.label }))} />

      {ver === 'riesgos' && (
        <Seccion icono={AlertTriangle} titulo="Riesgos" contador={riesgosVis.length} ayuda="Cada riesgo con su nivel, estado, edificio y responsables. La columna Controles cuenta los controles que lo cubren.">
          <Filtros etiqueta="Mostrar" valor={f.filtro && filtroR ? f.filtro : ''} onCambiar={v => poner({ filtro: v })}
            opciones={[{ valor: '', label: 'Todos', n: riesgos.length }, ...Object.entries(FILTROS_RIESGO).map(([k, x]) => ({ valor: k, label: x.label, n: nR(k) }))]} />
          <RiesgosTab cat={cat} riesgos={riesgosVis} controles={controles} recargar={recargar} showToast={toast} />
        </Seccion>
      )}

      {ver === 'controles' && (
        <Seccion icono={CircleCheck} titulo="Controles" contador={controlesVis.length} ayuda="Agrupados por categoría. La evidencia de cada uno se registra en la pestaña Evidencia.">
          <Filtros etiqueta="Mostrar" valor={f.filtro && filtroC ? f.filtro : ''} onCambiar={v => poner({ filtro: v })}
            opciones={[{ valor: '', label: 'Todos', n: controles.length }, ...Object.entries(FILTROS_CONTROL).map(([k, x]) => ({ valor: k, label: x.label, n: nC(k) }))]} />
          <ControlesTab cat={cat} riesgos={riesgos} controles={controlesVis} recargar={recargar} showToast={toast} />
        </Seccion>
      )}

      {ver === 'evidencia' && (
        <Seccion icono={FileCheck2} titulo="Evidencia de los controles" contador={evidenciaVis.length}
          ayuda="Qué demuestra que cada control funciona (un registro, un informe, una captura, dónde está guardado) y cuándo se revisó por última vez.">
          <Filtros etiqueta="Mostrar" valor={f.filtro === 'sin_evidencia' ? 'sin_evidencia' : ''} onCambiar={v => poner({ filtro: v })}
            opciones={[{ valor: '', label: 'Implementados y parciales' }, { valor: 'sin_evidencia', label: 'Sin evidencia', n: nC('sin_evidencia') }]} />
          {evidenciaVis.length === 0 ? <p className="gob-vacio">No hay controles con este filtro.</p> : (
            <div className="ui-lista">
              {evidenciaVis.map(c => {
                const [lbl, tono] = EST_CTRL[c.estado] || ['—', 'neutro'];
                const tiene = String(c.evidencia || '').trim();
                return (
                  <FilaFicha key={c.id} onClick={() => setEvidencia(c)} icono={<span className="gob-mono">{c.id}</span>} titulo={c.nombre}
                    detalle={tiene ? `${c.evidencia} · revisado ${fmtFecha(c.evidencia_fecha)}` : `${c.categoria_nombre || ''}${c.frecuencia_nombre ? ` · ${c.frecuencia_nombre}` : ''}`}
                    estado={tiene ? <Indicador tono="ok">Con evidencia</Indicador> : <Indicador tono="ambar">Sin evidencia</Indicador>}>
                    <Indicador tono={tono}>{lbl}</Indicador>
                  </FilaFicha>
                );
              })}
            </div>
          )}
        </Seccion>
      )}

      {ver === 'activos' && (
        <Seccion icono={Layers} titulo="Activos de información" contador={activos.length} ayuda="La información y las aplicaciones que hay que proteger, con su clasificación y su dueño.">
          <ActivosTab cat={cat} activos={activos} recargar={recargar} showToast={toast} />
        </Seccion>
      )}

      {ver === 'relacion' && (
        <Seccion icono={Workflow} titulo="Riesgo → control → acción" ayuda="Para cada riesgo, los controles que lo cubren y las acciones del plan que lo atacan.">
          <FlujoView riesgos={riesgos} controles={controles} acciones={acciones} />
        </Seccion>
      )}

      {ver === 'edificios' && (
        <Seccion icono={Building2} titulo="Por edificio" ayuda="Nivel de seguridad de cada edificio según sus riesgos abiertos y controles implementados.">
          <EdificiosView cat={cat} riesgos={riesgos} controles={controles} />
        </Seccion>
      )}

      {evidencia && (
        <ModalEvidencia control={evidencia} onCerrar={() => setEvidencia(null)}
          onGuardar={async (datos) => {
            try { await guardarEvidenciaControl(evidencia.id, datos); toast('Evidencia guardada'); setEvidencia(null); cargar(); }
            catch (e) { toast(errorDe(e, 'No se pudo guardar la evidencia'), 'error'); }
          }} />
      )}
    </Pagina>
  );
}

function ModalEvidencia({ control, onCerrar, onGuardar }) {
  const [texto, setTexto] = useState(control.evidencia || '');
  const [fecha, setFecha] = useState(control.evidencia_fecha || hoyISO());
  const [guardando, setGuardando] = useState(false);
  const guardar = async (e) => {
    e.preventDefault();
    setGuardando(true);
    try { await onGuardar({ evidencia: texto, evidencia_fecha: texto.trim() ? fecha : null }); } finally { setGuardando(false); }
  };
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onCerrar()}>
      <form className="modal-box" style={{ width: 'min(560px, 94vw)' }} onSubmit={guardar} role="dialog" aria-label="Evidencia del control">
        <div className="modal-header">
          <h2>Evidencia · {control.id}</h2>
          <button type="button" className="modal-close" onClick={onCerrar} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="modal-body gob-form">
          <p className="gob-nota"><b>{control.nombre}</b>{control.frecuencia_nombre ? ` · se revisa ${control.frecuencia_nombre.toLowerCase()}` : ''}</p>
          <label>Qué demuestra que funciona
            <textarea className="form-input" rows={4} value={texto} onChange={e => setTexto(e.target.value)}
              placeholder="Ej.: Informe mensual de backups en la carpeta Seguridad/Backups; última restauración probada OK." />
          </label>
          <label>Última revisión
            <input type="date" className="form-input" value={fecha} max={hoyISO()} onChange={e => setFecha(e.target.value)} disabled={!texto.trim()} />
          </label>
          <p className="gob-nota">Deja el texto vacío para quitar la evidencia.</p>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onCerrar}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </div>
  );
}
