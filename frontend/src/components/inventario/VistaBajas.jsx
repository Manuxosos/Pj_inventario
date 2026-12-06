// "De baja": lo que antes era el módulo Bajas. Equipos dados de baja (cada
// uno abre su ficha) y accesorios u otras cosas dañadas que nunca estuvieron
// en el inventario. Con exportación a Excel y, para admin, deshacer una baja.
import { useState, useEffect } from 'react';
import { Ban, Download, History, PlusCircle, Trash2, Package } from 'lucide-react';
import { Seccion, FilaFicha, Indicador } from '../ui';
import BajaModal, { BAJA_CATEGORIA_LABEL } from '../BajaModal';
import ConfirmModal from '../ConfirmModal';
import { getBajas, deleteBaja, exportarBajas, getEdificios } from '../../api';
import { rutaEquipo } from '../../recorrido';
import { fmtFecha, errorDe } from './equipo';

function mesActual() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function VistaBajas({ rol, esGlobal, edificio, refresh, showToast, onCambio }) {
  const puedeEditar = rol === 'admin' || rol === 'it';
  const puedeExportar = rol === 'admin' || rol === 'observador';
  const [mes, setMes] = useState(mesActual);
  const [todo, setTodo] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const clave = [mes, todo, edificio, refresh, recarga].join('|');
  const [carga, setCarga] = useState({ clave: null, bajas: null });
  const [modal, setModal] = useState(false);
  const [edificios, setEdificios] = useState([]);
  const [deshacer, setDeshacer] = useState(null);
  const [exportando, setExportando] = useState(false);
  const bajas = carga.clave === clave ? carga.bajas : null;

  const params = () => ({ ...(todo ? {} : { mes }), ...(edificio != null ? { edificio } : {}) });

  useEffect(() => {
    let vivo = true;
    getBajas({ ...(todo ? {} : { mes }), ...(edificio != null ? { edificio } : {}) })
      .then(b => vivo && setCarga({ clave, bajas: b }))
      .catch(() => vivo && setCarga({ clave, bajas: [] }));
    return () => { vivo = false; };
  }, [clave, mes, todo, edificio]);

  useEffect(() => {
    if (!esGlobal) return;
    let vivo = true;
    getEdificios().then(l => vivo && setEdificios(l)).catch(() => {});
    return () => { vivo = false; };
  }, [esGlobal]);

  const exportar = async () => {
    setExportando(true);
    try {
      const blob = await exportarBajas(params());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = todo ? 'bajas_historial.xlsx' : `bajas_${mes}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      showToast?.('Excel exportado correctamente');
    } catch {
      showToast?.('Error al exportar', 'error');
    } finally { setExportando(false); }
  };

  const confirmarDeshacer = async () => {
    try {
      const r = await deleteBaja(deshacer.id);
      setDeshacer(null);
      setRecarga(x => x + 1);
      onCambio?.();
      showToast?.(r.equipoRestaurado ? 'Baja deshecha: el equipo vuelve al inventario activo' : 'Registro de baja eliminado');
    } catch (e) { showToast?.(errorDe(e, 'No se pudo deshacer la baja'), 'error'); }
  };

  const total = (bajas || []).reduce((s, b) => s + parseInt(b.cantidad), 0);

  return (
    <Seccion icono={Ban} titulo={todo ? 'De baja (todo el historial)' : 'De baja este mes'} contador={bajas ? total : null}
      ayuda="Un equipo se da de baja desde su ficha (Dar de baja). Aquí también se registra un accesorio u otra cosa dañada que nunca estuvo en el inventario."
      acciones={<>
        <input type="month" className="form-input" value={mes} onChange={e => setMes(e.target.value)} disabled={todo} aria-label="Mes" />
        <button className={`btn btn-ghost btn-sm ${todo ? 'active' : ''}`} onClick={() => setTodo(t => !t)}><History size={14} /> {todo ? 'Ver solo el mes' : 'Todo el historial'}</button>
        {puedeExportar && <button className="btn btn-secondary btn-sm" onClick={exportar} disabled={exportando}><Download size={14} /> {exportando ? 'Exportando…' : 'Exportar Excel'}</button>}
        {puedeEditar && <button className="btn btn-secondary btn-sm" onClick={() => setModal(true)}><PlusCircle size={14} /> Registrar accesorio dañado</button>}
      </>}>
      {!bajas ? <div className="skeleton-bar" style={{ height: 120, borderRadius: 12 }} />
        : !bajas.length ? <p className="ui-ayuda">{todo ? 'No hay bajas registradas.' : 'No hay bajas registradas este mes.'}</p>
        : (
          <div className="ui-lista">
            {bajas.map(b => {
              const detalle = [fmtFecha(b.fecha), BAJA_CATEGORIA_LABEL[b.categoria] || b.categoria, b.numero_serie && `S/N ${b.numero_serie}`,
                b.motivo, b.usuario_nombre && `por ${b.usuario_nombre}`, esGlobal && edificio == null && b.edificio_nombre].filter(Boolean).join(' · ');
              const extra = (
                <>
                  {b.cantidad > 1 && <Indicador>{b.cantidad} unidades</Indicador>}
                  {rol === 'admin' && (
                    <button type="button" className="btn btn-ghost btn-sm danger-btn" title="Deshacer la baja"
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDeshacer(b); }}><Trash2 size={13} /></button>
                  )}
                </>
              );
              return b.equipo_id
                ? <FilaFicha key={b.id} to={rutaEquipo(b.equipo_id)} icono={<Ban size={16} />} titulo={b.descripcion} detalle={detalle}>{extra}</FilaFicha>
                : (
                  <div key={b.id} className="ui-fila inv-fila-quieta">
                    <span className="ui-fila-icono"><Package size={16} /></span>
                    <span className="ui-fila-txt"><b>{b.descripcion}</b><small>{detalle}</small></span>
                    <span className="ui-fila-extra">{extra}</span>
                  </div>
                );
            })}
          </div>
        )}

      {modal && (
        <BajaModal esGlobal={esGlobal} edificioSel={edificio} edificios={edificios} onClose={() => setModal(false)}
          onSaved={() => { setModal(false); setRecarga(x => x + 1); onCambio?.(); showToast?.('Baja registrada'); }} />
      )}
      {deshacer && (
        <ConfirmModal title="Deshacer la baja"
          message={`¿Eliminar este registro de baja? ${deshacer.equipo_id ? 'El equipo vuelve al inventario activo.' : ''}`}
          confirmLabel="Deshacer" onConfirm={confirmarDeshacer} onCancel={() => setDeshacer(null)} />
      )}
    </Seccion>
  );
}
