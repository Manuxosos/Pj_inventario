# Diseño de OfficeTech: espacios, recorrido y patrones

Regla de oro: **todo es la misma información asignada a un agente (identificado
por su cédula) en un lugar físico (edificio › piso › mesa)**. La interfaz no se
organiza por tablas de la base de datos sino por el trabajo que hace la gente.
Quien no conoce el sistema debe poder llegar a lo que necesita siguiendo un
camino, sin saber en qué "módulo" vive cada dato.

---

## 1. Tres espacios de trabajo

El menú lateral se divide en tres espacios. Cada usuario ve solo los que le
corresponden; el IT de un edificio solo ve Operación, limitada a su edificio.

| Espacio | Para quién | Qué contiene |
|---|---|---|
| **Operación** (administración de agentes) | IT, admin, gestores de correos, observador (lectura) | Inicio · Edificios (recorrido) · Ingresos y bajas · Inventario · Tickets · Correos · Reportes |
| **Gobernanza** | Admin, gerencia, seguridad | Organización (áreas y roles) · Políticas · Procesos · Riesgos y controles · Plan de acción · Accesos (usuarios y permisos) · Gastos |
| **Sistema** (desarrollo e integraciones) | Admin | Integraciones (Telegram, Zoho) · Catálogos · Estandarización e importación · Registro técnico |

Reglas:
- Un espacio nunca enlaza a pantallas de otro como paso de un flujo. Desde
  Operación se puede *consultar* un proceso (abre el visor), pero no se edita.
- Nada de Gobernanza o Sistema aparece en Operación salvo avisos que requieren
  acción del usuario (ej. "falta configurar Telegram", solo para admin).

## 2. El recorrido (columna vertebral de Operación)

```
Edificios → Edificio → Piso → Mesa / área → Agente
```

- Arriba de toda pantalla de Operación hay **migas**: `Japón › Piso 5 › Mesa 4 › Andrés Díaz`.
  Cada miga es un enlace; el recorrido siempre se puede subir.
- Cada nivel tiene la **misma estructura** (ver §4): cabecera, "qué falta aquí",
  resumen en tarjetas, y la lista del nivel siguiente.
- **Cualquier entrada lleva al mismo lugar**: la búsqueda (cédula, nombre,
  AG-0000, ID de activo, serie, correo, ticket), un clic en Inventario, Tickets
  o Correos. Siempre se abre la ficha del agente (o del equipo) **dentro** de su
  recorrido, con las migas completas.
- Un equipo sin agente vive en su edificio/piso como "sin asignar" o en
  "bodega" del edificio.

URLs:
- `/edificios` · `/edificios/:edificioId` · `/edificios/:edificioId/pisos/:piso`
  · `/edificios/:edificioId/pisos/:piso/mesas/:mesa`
- `/agentes/:id` (el agente; las migas se calculan de su ubicación)
- `/equipos/:id` (el equipo; migas = ubicación › agente si lo tiene)

## 3. Fichas: agente y equipo

### Ficha del agente (centro de todo)
1. **Cabecera**: iniciales, nombre, AG-0000, cédula (enmascarada para observador),
   estado (candidato / en ingreso / activo / no tomado / baja), puesto y TL.
2. **Siguiente paso** (banda destacada, solo si hay algo pendiente): el próximo
   paso del flujo en curso con su botón que lo resuelve **ahí mismo**
   (asignar equipo, pedir correo, marcar CRM activo, recuperar equipo…).
3. **Resumen**: 6 tarjetas — Identidad, Equipos, Correo, Sistemas (CRM / Voiso /
   CROCO / Telegram), Tickets, Historia. Cada tarjeta dice el estado en 2–4
   palabras y al tocarla abre su sección.
4. **Secciones** (una sola columna, en este orden): Identidad y puesto ·
   Equipos y accesorios · Correo · Sistemas · Tickets · Historia (línea de
   tiempo RRHH + equipos + correo + tickets) · Oficinas.
5. Acciones de ciclo de vida (Tomar, No tomar, Dar de baja, Reingreso) en la
   cabecera; cada una abre un **flujo guiado** (pasos numerados) y no un
   formulario suelto.

### Ficha del equipo
Cabecera (ID de activo, tipo, modelo, serie, estado) · Siguiente paso
(ej. "En reparación desde hace 9 días: registrar resultado") · Dónde está
(migas) y a quién está asignado · Ciclo: Bodega → Asignado → Reparación → Baja ·
Historial · Tickets del equipo.

## 4. Patrones de pantalla (obligatorios)

- **Una ficha por cosa**: agente, equipo, edificio, piso, mesa. Las listas solo
  sirven para llegar a una ficha; no se edita en la lista salvo acciones
  rápidas obvias.
- **"Qué falta aquí" primero**: cada nivel empieza por sus pendientes (agentes
  sin equipo, sin correo, tickets abiertos, equipos en reparación, datos por
  corregir), cada uno con su acción.
- **Flujos guiados** para todo lo que tiene más de un paso: Ingreso de agente,
  Baja de agente, Asignar equipo, Devolver equipo, Enviar a reparación, Dar de
  baja un equipo, Registrar ticket. Pasos numerados, un paso por pantalla,
  resumen final.
- **Nada sin salida**: todo número es un enlace a la lista filtrada; toda fila
  abre su ficha; todo aviso lleva a donde se corrige.
- **Selección, no escritura**: toda opción sale de un catálogo (ver
  `catalogos.js`); texto libre solo en notas.
- **Lenguaje del trabajo**: "Asignar equipo", "Pedir correo", no nombres de
  tablas ni de módulos.
- **Mismos componentes en todas partes** (`frontend/src/components/ui/`):
  `Migas`, `CabeceraFicha`, `SiguientePaso`, `TarjetasResumen`, `Seccion`,
  `ListaPendientes`, `FlujoGuiado`. Ninguna pantalla nueva arma los suyos.

## 5. Inventario (rediseño)

Deja de ser una tabla con pestañas por tipo. Es el inventario **del edificio en
foco** (o de todos), organizado por **ciclo de vida**:

- **Disponibles (bodega)** → listos para asignar.
- **Asignados** → agrupados por piso › mesa › agente.
- **En reparación / revisión** → con días transcurridos.
- **De baja** → (lo que hoy es el módulo Bajas).

Cada equipo abre su ficha. Las acciones son flujos: Asignar a un agente (elige
agente con el selector del registro), Devolver a bodega, Enviar a reparación,
Dar de baja. Los accesorios (audífonos, monitor, mouse, celular…) son parte del
**kit del puesto** del agente y se gestionan en su ficha; el stock de
accesorios queda como sección "Stock" del inventario.

## 6. Tickets (rediseño)

Un ticket siempre pertenece a un agente y/o a un equipo. Dos formas de entrar:
- **Registrar lo que ya hice** (rápido, por selección, queda resuelto).
- **Abrir un pedido** que queda en cola: Abierto → En curso → Esperando →
  Resuelto, con prioridad, IT asignado y tiempo transcurrido.

La pantalla Tickets es una **cola de trabajo** por estado (no una bitácora), y
cada ticket abre su ficha con el agente/equipo enlazado. En la ficha del
agente y del equipo se ven sus tickets y se abre uno nuevo ya enlazado.

## 7. Gobernanza (reordenada)

Hoy SGSI, Seguridad y Procesos se pisan. Se separan por lo que son:
- **Organización**: áreas, roles, titulares, a quién reporta (organigrama).
- **Políticas**: documentos tipo política, con estado (borrador, revisión, aprobado).
- **Procesos**: procesos y procedimientos (visor de flujo) con su rol responsable.
- **Riesgos y controles**: riesgos, controles, activos de información.
- **Plan de acción**: acciones con responsable y fecha.
- **Accesos**: usuarios, roles, permisos de área y su historial.
- **Gastos**.

## 8. Sistema

Integraciones (Telegram, cuentas Zoho), Catálogos, Estandarización de IDs e
importaciones, Registro técnico (mensajes de Telegram, eventos).
