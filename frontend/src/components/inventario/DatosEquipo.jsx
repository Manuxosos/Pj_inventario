// Datos técnicos del equipo (los mismos campos que el antiguo EquipoModal).
// El estado y el agente no se editan aquí: cambian con los flujos del ciclo
// de vida (asignar, devolver, reparación, baja).
import { useState } from 'react';
import { Pencil, Cpu } from 'lucide-react';
import { Seccion } from '../ui';
import CampoCatalogo from '../CampoCatalogo';
import { updateEquipo } from '../../api';
import { TIPOS_EQUIPO, errorDe } from './equipo';

const SI_NO = ['Si', 'No'];
const CAMPOS_DATOS = [
  { key: 'tipo', label: 'Tipo de dispositivo', type: 'select', options: Object.keys(TIPOS_EQUIPO), labels: TIPOS_EQUIPO },
  { key: 'marca_modelo', label: 'Marca / Modelo', type: 'catalogo', tipo: 'marca_modelo' },
  { key: 'numero_serie', label: 'Nº de Serie' },
  { key: 'procesador', label: 'Procesador', type: 'catalogo', tipo: 'procesador' },
  { key: 'ram', label: 'RAM', type: 'catalogo', tipo: 'ram' },
  { key: 'disco_duro', label: 'Disco duro', type: 'catalogo', tipo: 'disco' },
  { key: 'so', label: 'Sistema operativo', type: 'catalogo', tipo: 'so' },
  { key: 'id_ex', label: 'ID EX' },
  { key: 'piso', label: 'Piso', type: 'catalogo', tipo: 'piso', porEdificio: true },
  { key: 'team', label: 'Responsable IT', type: 'catalogo', tipo: 'responsable_it' },
  { key: 'cargador', label: 'Cargador', type: 'select', options: SI_NO },
  { key: 'audifonos', label: 'Audífonos', type: 'select', options: SI_NO },
  { key: 'mouse', label: 'Mouse', type: 'select', options: ['Si', 'Si 2', 'No'] },
  { key: 'monitor', label: 'Monitor', type: 'select', options: SI_NO },
  { key: 'adaptador_tplink', label: 'Adaptador Tp-Link', type: 'select', options: SI_NO },
  { key: 'estuche', label: 'Estuche', type: 'select', options: SI_NO },
  { key: 'observacion', label: 'Observación', type: 'textarea' },
];

// Todos los campos que el PUT /api/equipos/:id reescribe: se mandan siempre
// completos para no borrar ninguno (persona_id no viaja: el agente no se toca)
const CAMPOS_PUT = ['id_activo', 'cargador', 'id_ex', 'team', 'marca_modelo', 'procesador', 'ram', 'disco_duro', 'so', 'numero_serie',
  'usuario', 'estado', 'observacion', 'responsable', 'audifonos', 'mouse', 'monitor', 'adaptador_tplink', 'estuche', 'piso', 'tipo'];

function Valor({ campo, valor }) {
  if (valor == null || valor === '') return <span className="text-muted">—</span>;
  return campo.labels ? (campo.labels[valor] || valor) : valor;
}

export default function DatosEquipo({ equipo, puedeEditar, onGuardado, showToast }) {
  const [form, setForm] = useState(null); // null = solo lectura
  const [guardando, setGuardando] = useState(false);
  const editando = form != null;
  const activo = !equipo.eliminado_en;

  const guardar = async (e) => {
    e.preventDefault();
    if (!String(form.numero_serie || '').trim()) { showToast?.('El Nº de Serie es obligatorio', 'error'); return; }
    setGuardando(true);
    try {
      const datos = Object.fromEntries(CAMPOS_PUT.map(k => [k, form[k] ?? '']));
      await updateEquipo(equipo.id, datos);
      setForm(null);
      onGuardado?.('Datos del equipo guardados');
    } catch (err) {
      showToast?.(errorDe(err), 'error');
    } finally { setGuardando(false); }
  };

  return (
    <Seccion id="eq-datos" icono={Cpu} titulo="Datos técnicos"
      acciones={puedeEditar && activo && !editando && <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...equipo })}><Pencil size={13} /> Editar</button>}>
      {!editando ? (
        <dl className="inv-datos">
          {CAMPOS_DATOS.map(c => (
            <div key={c.key} className={c.type === 'textarea' ? 'inv-dato-ancho' : ''}>
              <dt>{c.label}</dt><dd><Valor campo={c} valor={equipo[c.key]} /></dd>
            </div>
          ))}
          {equipo.id_activo_anterior && <div><dt>ID anterior</dt><dd>{equipo.id_activo_anterior}</dd></div>}
        </dl>
      ) : (
        <form onSubmit={guardar}>
          <div className="form-grid">
            {CAMPOS_DATOS.map(c => (
              <div key={c.key} className={`form-group ${c.type === 'textarea' ? 'full-width' : ''}`}>
                <label className="form-label">{c.label}</label>
                {c.type === 'catalogo' ? (
                  <CampoCatalogo tipo={c.tipo} value={form[c.key] || ''} ariaLabel={c.label} padre={c.porEdificio ? equipo.edificio_id : undefined}
                    contexto={`Equipo ${equipo.id_activo || equipo.numero_serie || ''}`} onChange={v => setForm(f => ({ ...f, [c.key]: v }))} />
                ) : c.type === 'select' ? (
                  <select className="form-input" value={form[c.key] || ''} onChange={e => setForm(f => ({ ...f, [c.key]: e.target.value }))}>
                    <option value="">—</option>
                    {c.options.map(o => <option key={o} value={o}>{c.labels ? c.labels[o] : o}</option>)}
                  </select>
                ) : c.type === 'textarea' ? (
                  <textarea className="form-input" rows={3} value={form[c.key] || ''} onChange={e => setForm(f => ({ ...f, [c.key]: e.target.value }))} />
                ) : (
                  <input className="form-input" value={form[c.key] || ''} onChange={e => setForm(f => ({ ...f, [c.key]: e.target.value }))} />
                )}
              </div>
            ))}
          </div>
          <p className="ui-ayuda">El ID de activo lo asigna el sistema (cambia solo si cambias el tipo). El estado y el agente se cambian con las acciones de arriba.</p>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={() => setForm(null)} disabled={guardando}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar cambios'}</button>
          </div>
        </form>
      )}
    </Seccion>
  );
}
