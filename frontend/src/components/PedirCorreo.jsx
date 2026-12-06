// Pedir el correo de un agente desde su ficha, con las mismas reglas que
// Correos: dominio sugerido por país y jerarquía, dirección nombre.apellido.
import { useState, useEffect } from 'react';
import { getCorreos, crearCuentaCorreo } from '../api';
import { FlujoGuiado } from './ui';
import { sugerirCorreo, permitido, servicioSugerido, etiquetaServicio } from '../correoReglas';
import { errorDe } from '../fichaAgente';

export default function PedirCorreo({ persona, onCerrar, onHecho, showToast }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [servicioId, setServicioId] = useState('');
  const [direccion, setDireccion] = useState(null); // null = usar la sugerida

  useEffect(() => {
    getCorreos().then(setDatos).catch(e => setError(errorDe(e, 'No se pudieron cargar los dominios')));
  }, []);

  const oficina = datos?.oficinas.find(o => o.id === persona.oficina_id);
  const sugerido = datos ? servicioSugerido(datos, persona.jerarquia, oficina?.pais || '') : null;
  const servicio = datos?.servicios.find(s => String(s.id) === String(servicioId || sugerido?.id || ''));
  const dir = direccion ?? sugerirCorreo(persona.nombre, servicio?.dominio);
  const fuera = servicio && !permitido(datos.reglas, persona.jerarquia, servicio.proveedor);

  if (!datos) {
    return (
      <FlujoGuiado titulo={`Pedir correo para ${persona.nombre}`} onCerrar={onCerrar} onFinalizar={onCerrar}
        pasos={[{ titulo: 'Dominio', valido: false, render: () => <p className="fa-ayuda">{error || 'Cargando dominios…'}</p> }]} />
    );
  }

  return (
    <FlujoGuiado titulo={`Pedir correo para ${persona.nombre}`} onCerrar={onCerrar} textoFinal="Registrar pedido"
      pasos={[
        { titulo: 'Dominio', valido: !!servicio, render: () => (
          <>
            <p className="fa-ayuda">Sugerido según su edificio{oficina?.pais ? ` (${oficina.pais})` : ''} y su jerarquía ({persona.jerarquia || 'Agente'}).</p>
            <label className="form-group"><span className="form-label">Dominio</span>
              <select className="form-input" value={servicio?.id ?? ''} onChange={e => { setServicioId(e.target.value); setDireccion(null); }}>
                <option value="">Elegir…</option>
                {datos.servicios.map(s => (
                  <option key={s.id} value={s.id}>{etiquetaServicio(s)}{!permitido(datos.reglas, persona.jerarquia, s.proveedor) ? ' — no corresponde a su jerarquía' : ''}</option>
                ))}
              </select>
            </label>
            {fuera && <p className="fa-ayuda" style={{ color: 'var(--neon-amber)' }}>Este proveedor no corresponde a su jerarquía según las reglas de Correos.</p>}
          </>
        ) },
        { titulo: 'Dirección', valido: /^[^@\s]+@[^@\s]+$/.test(dir), render: () => (
          <label className="form-group"><span className="form-label">Dirección de correo</span>
            <input className="form-input" value={dir} onChange={e => setDireccion(e.target.value.trim())} autoFocus />
          </label>
        ) },
      ]}
      resumen={() => (
        <p>Se registra el pedido de <b>{dir}</b> ({servicio && etiquetaServicio(servicio)}) para <b>{persona.nombre}</b>.
          Queda <b>Pendiente</b> en Correos hasta que se cree en el proveedor.</p>
      )}
      onFinalizar={async () => {
        try {
          await crearCuentaCorreo({ persona_id: persona.id, servicio_id: servicio.id, direccion: dir, estado: 'Pendiente' });
          showToast?.(`Correo pedido: ${dir}`);
          onHecho?.();
        } catch (e) { showToast?.(errorDe(e, 'No se pudo registrar el pedido'), 'error'); }
      }} />
  );
}
