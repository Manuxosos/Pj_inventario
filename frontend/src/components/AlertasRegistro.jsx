// Datos por corregir del registro (responsables del inventario sin ficha,
// personas sin enlazar…). Se ve con el mismo "Qué falta aquí" del kit.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { getAlertasRegistro } from '../api';
import { itemsAlertas } from '../alertasRegistro';
import { Seccion, ListaPendientes } from './ui';

export default function AlertasRegistro({ esSuperAdmin, refresh }) {
  const [a, setA] = useState(null);
  const navigate = useNavigate();
  useEffect(() => { getAlertasRegistro().then(setA).catch(() => setA(null)); }, [refresh]);
  const items = itemsAlertas(a);
  if (!items.length) return null;
  return (
    <Seccion icono={AlertTriangle} titulo="Datos por corregir" contador={items.length}
      ayuda={esSuperAdmin ? null : 'Lo corrige el IT del edificio o el equipo de Correos (gerente o gestores).'}>
      <ListaPendientes
        items={items.map(x => ({ key: x.key, tono: x.tono === 'rojo' ? 'rojo' : 'ambar', titulo: x.titulo, detalle: x.detalle, accion: esSuperAdmin ? 'Corregir' : null, sec: x.sec }))}
        onElegir={(it) => esSuperAdmin && navigate(`/correos?revisor=${it.sec}`)} />
    </Seccion>
  );
}
