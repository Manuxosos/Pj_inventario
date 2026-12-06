// Administración: una sola entrada del menú con pestañas. Agrupa lo que no es
// el trabajo diario con agentes y equipos: gobernanza, usuarios, gastos,
// reportes y configuración del sistema. Cada pestaña es una dirección propia
// (se puede recargar o compartir) y todas comparten esta barra.
import { NavLink, useLocation } from 'react-router-dom';
import { PESTANAS_ADMIN, pestanaDe } from '../adminPestanas';
import './Administracion.css';

export default function Administracion({ esAdmin, children }) {
  const { pathname } = useLocation();
  const visibles = PESTANAS_ADMIN.filter(p => esAdmin || !p[3]);
  const actual = pestanaDe(pathname);
  const subs = actual?.[4];
  return (
    <div className="adm">
      <nav className="adm-tabs" aria-label="Administración">
        {visibles.map(([base, label, Icono]) => (
          <NavLink key={base} to={base} className={`adm-tab ${actual?.[0] === base ? 'activa' : ''}`} end>
            <Icono size={15} /> {label}
          </NavLink>
        ))}
      </nav>
      {subs && (
        <nav className="adm-subtabs" aria-label={actual[1]}>
          {subs.map(([ruta, label]) => (
            <NavLink key={ruta} to={ruta} end className={({ isActive }) => `adm-subtab ${isActive ? 'activa' : ''}`}>{label}</NavLink>
          ))}
        </nav>
      )}
      <div className="adm-contenido">{children}</div>
    </div>
  );
}
