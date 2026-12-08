// Portada del espacio Gobernanza (docs/DISENO_UX.md §7): lo que está
// pendiente en políticas, procesos, riesgos, controles y plan de acción, y
// el camino a cada sección. Todo número lleva a la lista ya filtrada.
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Scale, Landmark, Workflow, AlertTriangle, FileCheck2, AlarmClock, UserX, Network, ShieldCheck, ListChecks, Users, Wallet, Compass, Layers,
} from 'lucide-react';
import { Pagina, CabeceraFicha, TarjetasResumen, Seccion, FilaFicha, Indicador } from '../ui';
import { Escenario3D, AtencionAhora } from '../ui/Vista3D';
import { getGobernanzaResumen } from '../../api';
import { Cargando } from './piezas';
import { RUTAS_GOB } from './comun';
import { Piramide } from '../SGSI';

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

export default function InicioGobernanza() {
  const navigate = useNavigate();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [capaVista, setCapaVista] = useState(null);
  useEffect(() => { getGobernanzaResumen().then(setR).catch(() => setError('No se pudo cargar el resumen de Gobernanza.')); }, []);
  if (!r) return <Cargando error={error} />;

  const ir = (ruta) => () => navigate(ruta);
  const porAprobar = r.politicas.total - r.politicas.aprobado;
  const pendientes = [
    r.acciones.vencidas && { key: 'ven', tono: 'rojo', titulo: `${plural(r.acciones.vencidas, 'acción vencida', 'acciones vencidas')} en el plan`, accion: 'Ver', ruta: `${RUTAS_GOB.plan}?filtro=vencidas` },
    r.riesgos.altos_sin_control && { key: 'rsc', tono: 'rojo', titulo: `${plural(r.riesgos.altos_sin_control, 'riesgo alto', 'riesgos altos')} sin ningún control`, accion: 'Ver riesgos', ruta: `${RUTAS_GOB.riesgos}?ver=riesgos&filtro=sin_control` },
    r.politicas.revision && { key: 'pol', tono: 'ambar', titulo: `${plural(r.politicas.revision, 'política espera', 'políticas esperan')} aprobación`, accion: 'Revisar', ruta: `${RUTAS_GOB.politicas}?estado=revision` },
    r.controles.sin_evidencia && { key: 'ev', tono: 'ambar', titulo: `${plural(r.controles.sin_evidencia, 'control', 'controles')} sin evidencia de que funcionan`, accion: 'Registrar evidencia', ruta: `${RUTAS_GOB.riesgos}?ver=evidencia&filtro=sin_evidencia` },
    r.procesos.sin_rol && { key: 'pr', tono: 'ambar', titulo: `${plural(r.procesos.sin_rol, 'proceso o procedimiento', 'procesos y procedimientos')} sin rol responsable`, accion: 'Asignar', ruta: `${RUTAS_GOB.procesos}?filtro=sin_rol` },
    r.acciones.sin_responsable && { key: 'asr', tono: 'ambar', titulo: `${plural(r.acciones.sin_responsable, 'acción', 'acciones')} del plan sin responsable`, accion: 'Asignar', ruta: `${RUTAS_GOB.plan}?filtro=sin_responsable` },
    r.acciones.sin_fecha && { key: 'asf', tono: 'neutro', titulo: `${plural(r.acciones.sin_fecha, 'acción', 'acciones')} del plan sin fecha límite`, accion: 'Poner fecha', ruta: `${RUTAS_GOB.plan}?filtro=sin_fecha` },
    r.roles.sin_titular && { key: 'rst', tono: 'neutro', titulo: `${plural(r.roles.sin_titular, 'rol', 'roles')} sin titular`, accion: 'Nombrar', ruta: `${RUTAS_GOB.organizacion}?filtro=sin_titular` },
    r.activos.sin_dueno && { key: 'ad', tono: 'neutro', titulo: `${plural(r.activos.sin_dueno, 'activo de información', 'activos de información')} sin dueño`, accion: 'Ver', ruta: `${RUTAS_GOB.riesgos}?ver=activos` },
    r.gastos.pendientes && { key: 'gas', tono: 'neutro', titulo: `${plural(r.gastos.pendientes, 'gasto pendiente', 'gastos pendientes')}`, accion: 'Ver gastos', ruta: RUTAS_GOB.gastos },
  ].filter(Boolean);

  // Pirámide del SGSI (de abajo hacia arriba): quién lo hace → cómo → con qué
  // controles → qué se exige. Cada capa lleva a su sección.
  const docsProc = r.procesos.procesos + r.procesos.procedimientos;
  const capas = [
    { key: RUTAS_GOB.organizacion, nombre: 'Roles y jerarquías', n: plural(r.roles.total, 'rol', 'roles'), ok: `${r.roles.total - r.roles.sin_titular} con titular`, color: 'var(--neon-amber)' },
    { key: RUTAS_GOB.procesos, nombre: 'Procesos y procedimientos', n: `${docsProc}`, ok: `${docsProc - r.procesos.por_aprobar} aprobados`, color: 'var(--neon-green)' },
    { key: RUTAS_GOB.riesgos, nombre: 'Riesgos y controles', n: plural(r.controles.total, 'control', 'controles'), ok: `${r.controles.implementados} implementados`, color: 'var(--neon-cyan)' },
    { key: RUTAS_GOB.politicas, nombre: 'Políticas', n: `${r.politicas.total}`, ok: `${r.politicas.aprobado} aprobadas`, color: 'var(--neon-purple)' },
  ];

  const secciones = [
    { ruta: RUTAS_GOB.organizacion, Icono: Network, titulo: 'Organización', detalle: `${plural(r.roles.total, 'rol', 'roles')} en ${plural(r.roles.areas, 'área', 'áreas')} · ${r.roles.sin_titular} sin titular` },
    { ruta: RUTAS_GOB.politicas, Icono: Landmark, titulo: 'Políticas', detalle: `${r.politicas.aprobado} de ${r.politicas.total} aprobadas` },
    { ruta: RUTAS_GOB.procesos, Icono: Workflow, titulo: 'Procesos', detalle: `${plural(r.procesos.procesos, 'proceso', 'procesos')} y ${plural(r.procesos.procedimientos, 'procedimiento', 'procedimientos')}` },
    { ruta: RUTAS_GOB.riesgos, Icono: ShieldCheck, titulo: 'Riesgos y controles', detalle: `${r.riesgos.abiertos} riesgos abiertos · ${r.controles.implementados} de ${r.controles.total} controles implementados` },
    { ruta: RUTAS_GOB.plan, Icono: ListChecks, titulo: 'Plan de acción', detalle: `${r.acciones.pendientes} pendientes · ${r.acciones.completadas} hechas` },
    { ruta: RUTAS_GOB.accesos, Icono: Users, titulo: 'Accesos', detalle: `${plural(r.accesos.activos, 'usuario activo', 'usuarios activos')} · ${r.accesos.admins} admin${r.accesos.bloqueados ? ` · ${r.accesos.bloqueados} bloqueados` : ''} · ${r.accesos.cambios_30d} cambios de permisos en 30 días` },
    { ruta: RUTAS_GOB.gastos, Icono: Wallet, titulo: 'Gastos', detalle: r.gastos.pendientes ? `${r.gastos.pendientes} pendientes` : 'Gastos de cada edificio' },
  ];

  return (
    <Pagina>
      <CabeceraFicha icono={Scale} titulo="Gobernanza"
        subtitulo={<><span>Cómo se organiza la empresa y cómo se protege: quién hace qué, qué reglas hay, qué riesgos se corren y qué se está haciendo al respecto.</span></>} />

      {/* SGSI en 3D (60%) + panel: qué falta y el detalle de la capa que se mira */}
      <Escenario3D icono={Layers} titulo="SGSI en 3D"
        leyenda={[['info', 'Abajo: quién lo hace'], ['info', 'Arriba: lo que se exige']]}
        escena={<Piramide capas={capas} onElegir={ruta => navigate(ruta)} onVer={setCapaVista} activo={capaVista} />}
        panel={<>
          <button className="btn btn-primary" onClick={() => navigate(RUTAS_GOB.plan)}><ListChecks size={15} /> Ir al plan de acción</button>
          <AtencionAhora items={pendientes} onElegir={p => navigate(p.ruta)} />
          {(() => {
            const c = capas.find(x => x.key === capaVista);
            if (!c) return <section className="card v3d-inspector"><p className="v3d-inspector-vacio">Pasa el cursor (o usa Tab) sobre una capa de la pirámide para ver qué falta ahí antes de entrar.</p></section>;
            const suyos = pendientes.filter(p => p.ruta.startsWith(c.key));
            return (
              <section className="card v3d-inspector" aria-live="polite">
                <h4>{c.nombre}</h4>
                <span className="gob-nota">{c.n} · {c.ok}</span>
                {suyos.length === 0 ? <Indicador tono="ok">Nada pendiente en esta capa</Indicador>
                  : suyos.map(p => <Indicador key={p.key} tono={p.tono}>{p.titulo}</Indicador>)}
                <button className="btn btn-secondary btn-sm" onClick={() => navigate(c.key)}>Entrar a {c.nombre}</button>
              </section>
            );
          })()}
        </>} />

      <TarjetasResumen items={[
        { key: 'pol', icono: Landmark, etiqueta: 'Políticas por aprobar', valor: porAprobar, tono: porAprobar ? 'ambar' : 'ok', onClick: ir(`${RUTAS_GOB.politicas}?estado=pendientes`) },
        { key: 'ra', icono: AlertTriangle, etiqueta: 'Riesgos altos abiertos', valor: r.riesgos.altos_abiertos, tono: r.riesgos.altos_abiertos ? 'rojo' : 'ok', onClick: ir(`${RUTAS_GOB.riesgos}?ver=riesgos&filtro=altos`) },
        { key: 'av', icono: AlarmClock, etiqueta: 'Acciones vencidas', valor: r.acciones.vencidas, tono: r.acciones.vencidas ? 'rojo' : 'ok', onClick: ir(`${RUTAS_GOB.plan}?filtro=vencidas`) },
        { key: 'ev', icono: FileCheck2, etiqueta: 'Controles sin evidencia', valor: r.controles.sin_evidencia, tono: r.controles.sin_evidencia ? 'ambar' : 'ok', onClick: ir(`${RUTAS_GOB.riesgos}?ver=evidencia&filtro=sin_evidencia`) },
        { key: 'pr', icono: Workflow, etiqueta: 'Procesos sin responsable', valor: r.procesos.sin_rol, tono: r.procesos.sin_rol ? 'ambar' : 'ok', onClick: ir(`${RUTAS_GOB.procesos}?filtro=sin_rol`) },
        { key: 'rt', icono: UserX, etiqueta: 'Roles sin titular', valor: r.roles.sin_titular, tono: r.roles.sin_titular ? 'ambar' : 'ok', onClick: ir(`${RUTAS_GOB.organizacion}?filtro=sin_titular`) },
      ]} />

      <Seccion icono={Compass} titulo="Secciones">
        <div className="ui-lista">
          {secciones.map(s => <FilaFicha key={s.ruta} to={s.ruta} icono={<s.Icono size={16} />} titulo={s.titulo} detalle={s.detalle} />)}
        </div>
      </Seccion>
    </Pagina>
  );
}
