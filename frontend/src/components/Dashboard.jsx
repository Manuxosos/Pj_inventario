// Reportes: lo mismo que el resto del sistema, armado con el kit común
// (migas, tarjetas de resumen, secciones y filas). Todo es para mirar: cada
// tarjeta o barra lleva al inventario filtrado; nada se edita aquí.
import { useState, useEffect, useMemo } from 'react';
import { getEquipos, getHistorial } from '../api';
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from 'recharts';
import { Laptop, Headphones, Monitor, Smartphone, ArrowRight, Layers, MemoryStick, BarChart3, History, Package, Settings } from 'lucide-react';
import PisoAgentesModal from './PisoAgentesModal';
import HistorialCompletoModal from './HistorialCompletoModal';
import AccesorioCard from './AccesorioCard';
import { AUDIFONO_TIPOS } from '../accesorioConfig';
import { CAMPO_LABEL } from '../campoLabel';
import { metaEstado, grupoRam, ordenRam, coloresRam, CAMPO_ICON } from '../semantica';
import { EstadoBadge } from './Etiquetas';
import { Pagina, Migas, TarjetasResumen, Seccion, FilaFicha } from './ui';
import './Dashboard.css';

// Gráficos de una sola serie (equipos por piso, por modelo) usan un solo
// color: el cian de la marca. Pintar cada barra distinto sugería categorías
// con significado propio y chocaba con los colores de estado.
const COLOR_DATO = '#00e5ff';
// Texto de los ejes: el mismo gris de --text-muted (contraste AA sobre la tarjeta)
const TEXTO_EJE = '#93b6cc';

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      {label && <p className="tooltip-label">{label}</p>}
      {payload.map((p, i) => (
        <p key={i}>
          <span className="legend-dot" style={{ background: p.payload?.fill || p.fill || p.color }} />
          {p.name}: <strong>{p.value}</strong>
        </p>
      ))}
    </div>
  );
};

const CustomLegend = ({ payload }) => (
  <ul className="custom-legend">
    {payload.map((entry, i) => (
      <li key={i} className="legend-item">
        <span className="legend-dot" style={{ background: entry.color }} />
        <span className="legend-text">{entry.value}</span>
      </li>
    ))}
  </ul>
);

export function fmtDate(iso) {
  return new Date(iso).toLocaleString('es-CL', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

// El stock de accesorios aquí es solo para ver: se repone desde el alta del
// agente o el inventario, nunca desde Reportes (lo cargado una vez se ve en todos lados)
export default function Dashboard({ onNavigate, onOpenEquipo, refresh, rol, esGlobal, edificioSel }) {
  const [todos,     setTodos]     = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [actividad, setActividad] = useState([]);
  const [pisoSeleccionado, setPisoSeleccionado] = useState(null);
  const [historialAbierto, setHistorialAbierto] = useState(false);

  useEffect(() => {
    let vivo = true;
    getEquipos().then(d => { if (vivo) { setTodos(d); setLoading(false); } });
    getHistorial(15).then(h => vivo && setActividad(h)).catch(() => {});
    return () => { vivo = false; };
  }, [refresh, edificioSel]);

  const agentesPiso = useMemo(() => {
    if (!pisoSeleccionado) return [];
    // normalizado (mayúsculas) -> nombre a mostrar (primera aparición), para no
    // duplicar al mismo agente por diferencias de mayúsculas/minúsculas
    const map = new Map();
    todos.forEach(e => {
      if (e.piso !== pisoSeleccionado) return;
      const raw = (e.responsable || '').trim();
      if (!raw) return;
      const key = raw.toUpperCase();
      if (!map.has(key)) map.set(key, raw);
    });
    return [...map.values()].sort((a, b) => a.localeCompare(b, 'es'));
  }, [pisoSeleccionado, todos]);

  const migas = (
    <Migas items={[
      { label: 'Activos y números', icono: <Settings size={13} /> },
      { label: 'Reportes' },
    ]} />
  );

  if (loading) {
    return (
      <Pagina>
        {migas}
        <div className="skeleton-bar" style={{ height: 90, borderRadius: 14 }} />
        <div className="skeleton-bar" style={{ height: 260, borderRadius: 14 }} />
      </Pagina>
    );
  }

  const count = fn => todos.filter(fn).length;
  const nav = onNavigate || (() => {});
  const tarjetaEstado = (estado, etiqueta, tono) => {
    const { Icon, desc } = metaEstado(estado);
    return { key: estado, icono: Icon, etiqueta, valor: count(e => e.estado === estado), tono, title: desc, onClick: () => nav({ estado }) };
  };

  // Pisos
  const byPiso = Object.entries(
    todos.reduce((acc, e) => {
      const k = e.piso || 'Sin piso';
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {})
  ).map(([piso, total]) => ({ piso, total }))
   .sort((a, b) => b.total - a.total);

  // Modelos — top 8
  const byModelo = Object.entries(
    todos.reduce((acc, e) => {
      if (!e.marca_modelo) return acc;
      acc[e.marca_modelo] = (acc[e.marca_modelo] || 0) + 1;
      return acc;
    }, {})
  ).map(([modelo, total]) => ({ modelo, total }))
   .sort((a, b) => b.total - a.total)
   .slice(0, 8);

  // RAM — agrupada por capacidad real y ordenada de menor a mayor. Es una
  // magnitud, así que usa una escala de un solo tono (más RAM = más brillo).
  const ramMap = {};
  for (const e of todos) {
    const k = grupoRam(e.ram);
    if (!k) continue;
    ramMap[k] = (ramMap[k] || 0) + 1;
  }
  const ramGrupos = Object.keys(ramMap).sort((a, b) => ordenRam(a) - ordenRam(b));
  const ramColor = coloresRam(ramGrupos);
  const byRam = ramGrupos.map(name => ({ name, value: ramMap[name], fill: ramColor[name] }));

  const eje = { fontSize: 12, fill: TEXTO_EJE };

  return (
    <Pagina>
      {migas}

      <TarjetasResumen items={[
        { key: 'total', icono: Laptop, etiqueta: 'Total de equipos', valor: todos.length, tono: 'info', onClick: () => nav({}) },
        tarjetaEstado('En uso', 'En uso', 'info'),
        tarjetaEstado('Disponible', 'Disponibles', 'ok'),
        tarjetaEstado('En revisión', 'En revisión', 'ambar'),
      ]} />

      <Seccion icono={Package} titulo="Stock de accesorios" ayuda="Solo para ver. Se entregan desde la ficha del agente y se reponen desde el inventario.">
        <div className="dash-accesorios">
          <AccesorioCard categoria="audifonos" titulo="Audífonos disponibles" Icono={Headphones} atributoOptions={AUDIFONO_TIPOS}
            soloLectura rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} refresh={refresh} />
          <AccesorioCard categoria="monitores" titulo="Monitores disponibles" Icono={Monitor}
            soloLectura rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} refresh={refresh} />
          <AccesorioCard categoria="celulares" titulo="Celulares disponibles" Icono={Smartphone}
            soloLectura rol={rol} esGlobal={esGlobal} edificioSel={edificioSel} refresh={refresh} />
        </div>
      </Seccion>

      <div className="dash-graficos">
        <Seccion icono={Layers} titulo="Equipos por piso" ayuda="Toca una barra para ver los agentes de ese piso.">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={byPiso} margin={{ top: 4, right: 10, left: -20, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,229,255,0.06)" vertical={false} />
              <XAxis dataKey="piso" tick={eje} axisLine={{ stroke: 'rgba(0,229,255,0.1)' }} tickLine={false} />
              <YAxis allowDecimals={false} tick={eje} axisLine={false} tickLine={false} />
              <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(0,229,255,0.08)' }} />
              <Bar dataKey="total" name="Equipos" radius={[4, 4, 0, 0]} maxBarSize={40} fill={COLOR_DATO} style={{ cursor: 'pointer' }}
                onClick={(data) => setPisoSeleccionado(data.piso)} />
            </BarChart>
          </ResponsiveContainer>
        </Seccion>

        <Seccion icono={MemoryStick} titulo="RAM" ayuda="De menor a mayor capacidad. Toca un segmento para ver esos equipos.">
          <ResponsiveContainer width="100%" height={220}>
            <PieChart>
              <Pie data={byRam} dataKey="value" nameKey="name"
                cx="50%" cy="45%" outerRadius={85} innerRadius={42} paddingAngle={3}
                onClick={(e) => e.name !== 'Otro' && nav({ ram: e.name })}
                style={{ cursor: 'pointer' }}>
                {byRam.map(r => (
                  <Cell key={r.name} fill={r.fill} stroke="var(--surface)" strokeWidth={2} />
                ))}
              </Pie>
              <Tooltip content={<CustomTooltip />} />
              {/* La leyenda sigue el orden de capacidad, no el alfabético de recharts */}
              <Legend content={() => <CustomLegend payload={byRam.map(r => ({ value: r.name, color: r.fill }))} />} />
            </PieChart>
          </ResponsiveContainer>
        </Seccion>

        <Seccion icono={BarChart3} titulo="Modelos de equipos" ayuda="Los 8 más comunes. Toca una barra para ver esos equipos en el inventario.">
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={byModelo} layout="vertical" margin={{ top: 4, right: 30, left: 10, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,229,255,0.06)" horizontal={false} />
              <XAxis type="number" allowDecimals={false} tick={eje} axisLine={false} tickLine={false} />
              <YAxis dataKey="modelo" type="category" width={155} tick={eje} axisLine={false} tickLine={false} />
              <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(0,229,255,0.04)' }} />
              <Bar dataKey="total" name="Equipos" radius={[0, 4, 4, 0]} maxBarSize={22} fill={COLOR_DATO} style={{ cursor: 'pointer' }}
                onClick={(data) => nav({ modelo: data.modelo })} />
            </BarChart>
          </ResponsiveContainer>
        </Seccion>

        <Seccion icono={History} titulo="Actividad reciente" contador={actividad.length || null} ayuda="Los últimos cambios en equipos. Toca uno para abrir su ficha."
          acciones={<button className="btn btn-ghost btn-sm" onClick={() => setHistorialAbierto(true)}>Ver historial completo</button>}>
          {actividad.length === 0
            ? <p className="ui-ayuda">Sin actividad registrada aún.</p>
            : (
              <div className="ui-lista dash-actividad">
                {actividad.map(h => {
                  const Icono = CAMPO_ICON[h.campo] || Laptop;
                  return (
                    <FilaFicha key={h.id} onClick={() => onOpenEquipo?.(h.equipo_id)} icono={<Icono size={16} />}
                      titulo={h.equipo_modelo || `Equipo #${h.equipo_id}`}
                      detalle={[fmtDate(h.created_at), h.equipo_piso, `por ${h.usuario_nombre}`, h.nota && `“${h.nota}”`].filter(Boolean).join(' · ')}>
                      <FeedCambio h={h} />
                    </FilaFicha>
                  );
                })}
              </div>
            )}
        </Seccion>
      </div>

      {pisoSeleccionado && (
        <PisoAgentesModal piso={pisoSeleccionado} agentes={agentesPiso} onClose={() => setPisoSeleccionado(null)} />
      )}
      {historialAbierto && (
        <HistorialCompletoModal onClose={() => setHistorialAbierto(false)} onOpenEquipo={onOpenEquipo} />
      )}
    </Pagina>
  );
}

const CAMPOS_EVENTO = { creacion: 'disponible', restauracion: 'disponible', eliminacion: 'baja' };

// Una línea del historial: campo + valor anterior (tachado) → valor nuevo.
// Los cambios de estado se muestran con su etiqueta de estado. Se exporta
// porque HistorialCompletoModal.jsx reusa el mismo formato.
export function FeedCambio({ h }) {
  if (CAMPOS_EVENTO[h.campo]) {
    return <span className="dash-feed-evento" style={{ '--c': `var(--estado-${CAMPOS_EVENTO[h.campo]})` }}>{h.valor_nuevo}</span>;
  }
  const esEstado = h.campo === 'estado';
  return (
    <span className="dash-feed-cambio">
      <span className="dash-feed-campo">{CAMPO_LABEL[h.campo] || h.campo}:</span>
      {esEstado && h.valor_ant ? <EstadoBadge estado={h.valor_ant} size={10} /> : <span className="dash-feed-ant">{h.valor_ant || '—'}</span>}
      <ArrowRight size={11} className="dash-feed-flecha" />
      {esEstado && h.valor_nuevo ? <EstadoBadge estado={h.valor_nuevo} size={10} /> : <span className="dash-feed-nuevo">{h.valor_nuevo || '—'}</span>}
    </span>
  );
}
