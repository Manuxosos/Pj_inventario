// Tablero del inventario (solo lectura): cómo está repartido lo que existe.
// Los equipos se registran y asignan al crear un agente en su piso; aquí se
// ve el resultado: por piso, por tipo y los últimos asignados a agentes.
import { Link } from 'react-router-dom';
import { Layers, Shapes, UserCheck } from 'lucide-react';
import { Seccion, Progreso, FilaFicha } from '../ui';
import { rutaEquipo, rutaAgente } from '../../recorrido';
import { IconoEquipo } from './FilaEquipo';
import { TIPOS_EQUIPO, cicloDe, tituloEquipo, textoDias } from './equipo';

const ORDEN_TIPOS = Object.keys(TIPOS_EQUIPO);
const ordenTexto = (a, b) => String(a).localeCompare(String(b), 'es', { numeric: true });
const esBodega = (piso) => String(piso || '').trim().toUpperCase() === 'BODEGA';
const ULTIMOS = 6;

// Piso donde está el equipo: el del agente si lo tiene, si no el del equipo
const pisoDe = (e) => (e.persona_id ? (e.agente_piso || e.piso) : e.piso) || 'Sin piso';

function contar(lista, claveDe) {
  const m = new Map();
  for (const e of lista) {
    const k = claveDe(e);
    if (!m.has(k)) m.set(k, { total: 0, asignados: 0 });
    const c = m.get(k);
    c.total += 1;
    if (cicloDe(e) === 'asignado') c.asignados += 1;
  }
  return m;
}

function Barras({ filas }) {
  return (
    <div className="inv-barras">
      {filas.map(f => (
        <div key={f.key} className="inv-barra">
          <span className="inv-barra-etq">{f.icono}{f.label}</span>
          <Progreso valor={f.asignados} total={f.total} etiqueta="asignados" compacto />
        </div>
      ))}
    </div>
  );
}

export default function TableroInventario({ lista, mostrarEdificio }) {
  if (!lista) return <div className="skeleton-bar" style={{ height: 180, borderRadius: 12 }} />;
  if (!lista.length) return null;

  // Por piso (la bodega va en la tarjeta "Disponibles", no como piso)
  const variosEdificios = mostrarEdificio && new Set(lista.map(e => e.edificio_id)).size > 1;
  const enPisos = lista.filter(e => !esBodega(pisoDe(e)));
  const pisos = [...contar(enPisos, e => (variosEdificios ? `${e.sigla || e.edificio || '—'} › ${pisoDe(e)}` : pisoDe(e))).entries()]
    .sort(([a], [b]) => a.endsWith('Sin piso') - b.endsWith('Sin piso') || ordenTexto(a, b))
    .map(([piso, c]) => ({ key: piso, label: piso, icono: <Layers size={13} />, ...c }));

  // Por tipo de equipo, en el orden del catálogo
  const tipos = [...contar(lista, e => e.tipo || 'OTR').entries()]
    .sort(([a], [b]) => ORDEN_TIPOS.indexOf(a) - ORDEN_TIPOS.indexOf(b))
    .map(([tipo, c]) => ({ key: tipo, label: TIPOS_EQUIPO[tipo] || tipo, icono: <IconoEquipo tipo={tipo} size={13} />, ...c }));

  // Últimos asignados a un agente con ficha (por fecha del último cambio de estado)
  const ultimos = lista.filter(e => cicloDe(e) === 'asignado' && e.persona_id && e.estado_desde)
    .sort((a, b) => new Date(b.estado_desde) - new Date(a.estado_desde))
    .slice(0, ULTIMOS);

  return (
    <div className="inv-tablero">
      <Seccion icono={Layers} titulo="Por piso" ayuda="Equipos asignados frente al total de cada piso.">
        {pisos.length ? <Barras filas={pisos} /> : <p className="ui-ayuda">Todavía no hay equipos en los pisos.</p>}
      </Seccion>

      <Seccion icono={Shapes} titulo="Por tipo de equipo" ayuda="Asignados frente al total de cada tipo.">
        <Barras filas={tipos} />
      </Seccion>

      <Seccion icono={UserCheck} titulo="Últimos asignados a agentes" contador={ultimos.length || null}>
        {!ultimos.length ? <p className="ui-ayuda">Todavía no hay equipos asignados a agentes.</p> : (
          <div className="ui-lista">
            {ultimos.map(e => (
              <div key={e.id} className="inv-ultimo">
                <FilaFicha to={rutaEquipo(e.id)} icono={<IconoEquipo tipo={e.tipo} />} titulo={tituloEquipo(e)} codigo={e.id_activo || 'Sin ID'}
                  detalle={[pisoDe(e), textoDias(e.dias_estado), variosEdificios && e.edificio].filter(Boolean).join(' · ')} />
                <Link to={rutaAgente(e.persona_id)} className="inv-ultimo-agente" title="Abrir la ficha del agente">
                  <UserCheck size={13} /> {e.agente || 'Agente'}
                </Link>
              </div>
            ))}
          </div>
        )}
      </Seccion>
    </div>
  );
}
