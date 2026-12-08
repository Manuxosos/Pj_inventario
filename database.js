const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
require('dotenv').config();
const seedSeguridad = require('./seed_seguridad_v2.json');
const seedSgsiRoles = require('./seed_sgsi_roles.json');
const seedSgsiDocs = require('./seed_sgsi_documentos.json');
const seedSgsiAreas = require('./seed_sgsi_areas.json');

const pool = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME     || 'inventario',
  user:     process.env.DB_USER     || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

// ── Migración de texto libre (v1) a catálogos/relaciones (v2) ──────────────
// Si la columna vieja ya no existe (instalación nueva, o ya migrada antes),
// no hace nada. Si existe, traspasa sus valores antes de borrarla, para no
// perder datos cargados a mano en producción entre la v1 y la v2.
async function columnaExiste(tabla, columna) {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
    [tabla, columna]
  );
  return rows.length > 0;
}

async function actorIdPorNombre(nombre) {
  const { rows } = await pool.query(
    `INSERT INTO seguridad_actores (tipo, nombre) VALUES ('area', $1)
     ON CONFLICT (tipo, nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id`,
    [nombre]
  );
  return rows[0].id;
}

// "RRHH + IT" / "Dirección / Legal" -> un actor de área por cada nombre.
async function migrarResponsableATabla(tabla, columnaId, tablaUnion, columnaUnionId) {
  if (!(await columnaExiste(tabla, 'responsable'))) return;
  const { rows } = await pool.query(`SELECT ${columnaId} AS id, responsable FROM ${tabla} WHERE responsable IS NOT NULL AND responsable <> ''`);
  for (const row of rows) {
    const nombres = row.responsable.split(/[+/]/).map(s => s.trim()).filter(Boolean);
    for (const nombre of nombres) {
      const actorId = await actorIdPorNombre(nombre);
      await pool.query(
        `INSERT INTO ${tablaUnion} (${columnaUnionId}, actor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [row.id, actorId]
      );
    }
  }
  await pool.query(`ALTER TABLE ${tabla} DROP COLUMN responsable`);
}

async function migrarCategoriaControles() {
  await pool.query(`ALTER TABLE seguridad_controles ADD COLUMN IF NOT EXISTS categoria_id TEXT REFERENCES seguridad_categorias(id)`);
  if (await columnaExiste('seguridad_controles', 'categoria')) {
    // El texto de "categoria" en la v1 ya era el mismo slug que el id del
    // catálogo (acceso, sesion, infraestructura...), así que el valor se
    // traspasa tal cual, sin transformarlo.
    await pool.query(`UPDATE seguridad_controles SET categoria_id = categoria WHERE categoria_id IS NULL`);
    await pool.query(`ALTER TABLE seguridad_controles DROP COLUMN categoria`);
  }
  await pool.query(`ALTER TABLE seguridad_controles ALTER COLUMN categoria_id SET NOT NULL`);
}

async function migrarDuenoActivos() {
  if (!(await columnaExiste('seguridad_activos', 'dueno'))) return;
  const { rows } = await pool.query(`SELECT id, dueno FROM seguridad_activos WHERE dueno IS NOT NULL AND dueno <> ''`);
  for (const row of rows) {
    // "IT (super_admin)" -> dueño "IT", nota "super_admin" (el paréntesis es
    // una aclaración, no parte del nombre del área).
    const m = row.dueno.match(/^(.*?)\s*\((.+)\)\s*$/);
    const nombre = m ? m[1].trim() : row.dueno.trim();
    const nota = m ? m[2].trim() : '';
    const actorId = await actorIdPorNombre(nombre);
    await pool.query(`UPDATE seguridad_activos SET dueno_actor_id = $2, dueno_nota = $3 WHERE id = $1`, [row.id, actorId, nota]);
  }
  await pool.query(`ALTER TABLE seguridad_activos DROP COLUMN dueno`);
}

async function migrarAccionesReferencia() {
  const tieneReferencia = await columnaExiste('seguridad_acciones', 'referencia');
  const tieneResponsable = await columnaExiste('seguridad_acciones', 'responsable');
  if (tieneReferencia) {
    const { rows } = await pool.query(`SELECT id, referencia FROM seguridad_acciones WHERE referencia IS NOT NULL AND referencia <> ''`);
    for (const row of rows) {
      const rIdsTodos = row.referencia.match(/R-\d+/g) || [];
      const cIdsTodos = row.referencia.match(/C-\d+/g) || [];
      const rIds = [];
      for (const rid of rIdsTodos) {
        const existe = await pool.query(`SELECT 1 FROM seguridad_riesgos WHERE id = $1`, [rid]);
        if (existe.rows.length) rIds.push(rid);
      }
      const cIds = [];
      for (const cid of cIdsTodos) {
        const existe = await pool.query(`SELECT 1 FROM seguridad_controles WHERE id = $1`, [cid]);
        if (existe.rows.length) cIds.push(cid);
      }
      for (const rid of rIds) {
        await pool.query(`INSERT INTO seguridad_acciones_riesgos (accion_id, riesgo_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [row.id, rid]);
      }
      for (const cid of cIds) {
        await pool.query(`INSERT INTO seguridad_acciones_controles (accion_id, control_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [row.id, cid]);
      }
      // Lo que no se pudo enlazar a un riesgo/control real (id inexistente, o
      // texto sin ese formato) se conserva como nota, en vez de perderse.
      const idsReconocidos = [...rIdsTodos, ...cIdsTodos];
      const noEnlazados = idsReconocidos.filter(id => !rIds.includes(id) && !cIds.includes(id));
      const notaReferencia = (!idsReconocidos.length)
        ? row.referencia.replace(/`/g, '').trim()
        : (noEnlazados.length ? `Referencia original (no encontrada): ${row.referencia}` : '');
      if (notaReferencia) await pool.query(`UPDATE seguridad_acciones SET nota_referencia = $2 WHERE id = $1`, [row.id, notaReferencia]);
    }
    await pool.query(`ALTER TABLE seguridad_acciones DROP COLUMN referencia`);
  }
  if (tieneResponsable) {
    await migrarResponsableATabla('seguridad_acciones', 'id', 'seguridad_acciones_actores', 'accion_id');
  }
}

async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS equipos (
      id               SERIAL PRIMARY KEY,
      id_activo        TEXT DEFAULT '',
      cargador         TEXT DEFAULT '',
      id_ex            TEXT DEFAULT '',
      team             TEXT DEFAULT '',
      marca_modelo     TEXT DEFAULT '',
      procesador       TEXT DEFAULT '',
      ram              TEXT DEFAULT '',
      disco_duro       TEXT DEFAULT '',
      so               TEXT DEFAULT '',
      numero_serie     TEXT UNIQUE,
      usuario          TEXT DEFAULT '',
      estado           TEXT DEFAULT '',
      observacion      TEXT DEFAULT '',
      responsable      TEXT DEFAULT '',
      audifonos        TEXT DEFAULT '',
      mouse            TEXT DEFAULT '',
      monitor          TEXT DEFAULT '',
      adaptador_tplink TEXT DEFAULT '',
      estuche          TEXT DEFAULT '',
      piso             TEXT DEFAULT '',
      eliminado_en     TIMESTAMPTZ,
      created_at       TIMESTAMPTZ DEFAULT NOW(),
      updated_at       TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Migracion: agregar eliminado_en si la tabla ya existia (borrado suave / papelera)
  await pool.query(`ALTER TABLE equipos ADD COLUMN IF NOT EXISTS eliminado_en TIMESTAMPTZ`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id            SERIAL PRIMARY KEY,
      nombre        TEXT NOT NULL,
      usuario       TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      rol           TEXT NOT NULL CHECK (rol IN ('admin', 'it', 'observador')),
      activo        BOOLEAN DEFAULT true,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Rol "credenciales": persona que solo carga los accesos de CRM, CROCO y
  // VOISO de los agentes nuevos (ver tickets.js, POST /:id/credenciales)
  await pool.query(`ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check`);
  await pool.query(`ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('admin', 'it', 'observador', 'credenciales'))`);

  // Bloqueo por cuenta tras varios intentos fallidos de login seguidos
  // (independiente del rate limiting por IP, que no frena un ataque
  // distribuido contra una sola cuenta).
  await pool.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS intentos_fallidos INTEGER NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS bloqueado_hasta TIMESTAMPTZ`);

  // Permisos de área (ver PERMISOS_AREA en auth.js): 'gerente_correos',
  // 'gestor_correos'… Los asigna un admin desde Usuarios y cada cambio queda
  // en usuarios_permisos_historial.
  await pool.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS permisos TEXT[] NOT NULL DEFAULT '{}'`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios_permisos_historial (
      id             SERIAL PRIMARY KEY,
      usuario_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      permiso        TEXT NOT NULL,
      accion         TEXT NOT NULL CHECK (accion IN ('otorgado','quitado')),
      por_id         INTEGER,
      por_nombre     TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Permiso puntual para "Botón Mágico" (wipe remoto vía Action1). No es un
  // rol nuevo: admin lo tiene siempre, y además se puede marcar a una cuenta
  // observadora puntual (ej. un gerente) sin dárselo a todos los observadores.
  await pool.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS puede_wipe BOOLEAN NOT NULL DEFAULT false`);

  await pool.query(`
    CREATE OR REPLACE FUNCTION fn_set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
    $$ LANGUAGE plpgsql
  `);

  await pool.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgname = 'trg_equipos_updated_at'
      ) THEN
        CREATE TRIGGER trg_equipos_updated_at
        BEFORE UPDATE ON equipos
        FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
      END IF;
    END $$
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS historial_equipos (
      id             SERIAL PRIMARY KEY,
      equipo_id      INTEGER REFERENCES equipos(id) ON DELETE CASCADE,
      equipo_label   TEXT DEFAULT '',
      usuario_id     INTEGER,
      usuario_nombre TEXT DEFAULT '',
      campo          TEXT NOT NULL,
      valor_ant      TEXT DEFAULT '',
      valor_nuevo    TEXT DEFAULT '',
      nota           TEXT DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tareas (
      id              SERIAL PRIMARY KEY,
      titulo          TEXT NOT NULL,
      descripcion     TEXT DEFAULT '',
      estado          TEXT NOT NULL DEFAULT 'Pendiente'
                      CHECK (estado IN ('Pendiente','En curso','Finalizado','Cancelado')),
      piso            TEXT DEFAULT '',
      fecha_limite    DATE,
      asignado_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      asignado_nombre TEXT DEFAULT '',
      creado_id       INTEGER,
      creado_nombre   TEXT DEFAULT '',
      created_at      TIMESTAMPTZ DEFAULT NOW(),
      updated_at      TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Migracion: agregar fecha_limite si la tabla ya existia de antes
  await pool.query(`ALTER TABLE tareas ADD COLUMN IF NOT EXISTS fecha_limite DATE`);

  await pool.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgname = 'trg_tareas_updated_at'
      ) THEN
        CREATE TRIGGER trg_tareas_updated_at
        BEFORE UPDATE ON tareas
        FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
      END IF;
    END $$
  `);

  // Asientos de agentes: en qué mesa (1 o 2) se ubica cada agente dentro de
  // su piso. El piso en sí NO se guarda acá — se deriva en vivo del piso de
  // los equipos de ese agente, para que quede sincronizado con Inventario.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS asientos_agentes (
      id            SERIAL PRIMARY KEY,
      agente_key    TEXT NOT NULL UNIQUE,
      agente_nombre TEXT NOT NULL,
      mesa          INTEGER NOT NULL DEFAULT 1,
      updated_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // ── Multi-edificio (Fase 2) ──────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS edificios (
      id         SERIAL PRIMARY KEY,
      nombre     TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  // Marca del proyecto del edificio: la que va en el CRM de sus agentes y el
  // nombre de su grupo de Telegram (son la misma)
  await pool.query(`ALTER TABLE edificios ADD COLUMN IF NOT EXISTS marca TEXT NOT NULL DEFAULT ''`);
  await pool.query(`UPDATE edificios SET marca = 'SEUL HG - M. Diaz' WHERE marca = '' AND lower(nombre) LIKE 'ulloa%'`);

  await pool.query(`ALTER TABLE equipos ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id)`);
  await pool.query(`ALTER TABLE tareas ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id)`);
  await pool.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id)`);
  await pool.query(`ALTER TABLE historial_equipos ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id)`);
  await pool.query(`ALTER TABLE asientos_agentes ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id)`);

  // Cuántos agentes entran por mesa antes de que el tablero de Agentes genere
  // una mesa nueva automáticamente. Configurable por edificio (cada uno tiene
  // su propia distribución física).
  await pool.query(`ALTER TABLE edificios ADD COLUMN IF NOT EXISTS capacidad_mesa INTEGER NOT NULL DEFAULT 7`);

  // Stock de accesorios disponibles para entregar, por edificio: audífonos,
  // monitores y celulares. Cada fila es un modelo distinto (un edificio
  // puede tener varios a la vez); la cantidad la actualizan a mano admin/IT
  // según reciben o entregan. "atributo" solo se usa en audífonos (tipo de
  // conexión); en monitores/celulares queda vacío.
  await pool.query(`ALTER TABLE edificios DROP COLUMN IF EXISTS audifonos_disponibles`);
  {
    // Si ya existía la tabla vieja (solo audífonos), la migramos preservando
    // los datos en vez de recrearla desde cero.
    const { rows: oldTable } = await pool.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'audifonos_stock'`
    );
    const { rows: newTable } = await pool.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'accesorios_stock'`
    );
    if (oldTable.length > 0 && newTable.length === 0) {
      await pool.query(`ALTER TABLE audifonos_stock RENAME TO accesorios_stock`);
      await pool.query(`ALTER TABLE accesorios_stock RENAME COLUMN tipo_conexion TO atributo`);
      await pool.query(`ALTER TABLE accesorios_stock ALTER COLUMN atributo DROP NOT NULL`);
      await pool.query(`ALTER TABLE accesorios_stock DROP CONSTRAINT IF EXISTS audifonos_stock_tipo_conexion_check`);
      await pool.query(`ALTER TABLE accesorios_stock ADD COLUMN IF NOT EXISTS categoria TEXT NOT NULL DEFAULT 'audifonos'`);
    }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS accesorios_stock (
      id            SERIAL PRIMARY KEY,
      edificio_id   INTEGER NOT NULL REFERENCES edificios(id) ON DELETE CASCADE,
      categoria     TEXT NOT NULL DEFAULT 'audifonos',
      modelo        TEXT NOT NULL,
      atributo      TEXT,
      cantidad      INTEGER NOT NULL DEFAULT 0 CHECK (cantidad >= 0),
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE accesorios_stock DROP CONSTRAINT IF EXISTS accesorios_stock_categoria_check`);
  await pool.query(`ALTER TABLE accesorios_stock ADD CONSTRAINT accesorios_stock_categoria_check CHECK (categoria IN ('audifonos','monitores','celulares'))`);

  // El nombre de un agente puede repetirse entre distintos edificios: el
  // identificador único pasa de ser solo agente_key a (agente_key, edificio_id).
  await pool.query(`
    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'asientos_agentes_agente_key_key'
      ) THEN
        ALTER TABLE asientos_agentes DROP CONSTRAINT asientos_agentes_agente_key_key;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'asientos_agentes_key_edificio_unique'
      ) THEN
        ALTER TABLE asientos_agentes ADD CONSTRAINT asientos_agentes_key_edificio_unique UNIQUE (agente_key, edificio_id);
      END IF;
    END $$
  `);

  // Sembrar el edificio original y asignar a él todo lo que ya existía sin
  // edificio_id (migración desde la Fase 1, de un solo edificio). Los
  // usuarios NO se tocan acá: admin y observador global deben quedar con
  // edificio_id NULL (alcance global); las cuentas IT nuevas se crean ya con
  // su edificio asignado explícitamente desde /api/usuarios.
  const { rows: japonRows } = await pool.query(
    "INSERT INTO edificios (nombre) VALUES ('Japón') ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id"
  );
  const japonId = japonRows[0].id;
  await pool.query('UPDATE equipos SET edificio_id = $1 WHERE edificio_id IS NULL', [japonId]);
  await pool.query('UPDATE tareas SET edificio_id = $1 WHERE edificio_id IS NULL', [japonId]);
  await pool.query('UPDATE historial_equipos SET edificio_id = $1 WHERE edificio_id IS NULL', [japonId]);
  await pool.query('UPDATE asientos_agentes SET edificio_id = $1 WHERE edificio_id IS NULL', [japonId]);

  // Bitácora de servicios realizados por IT (Tickets): registro de lo que
  // un IT ya hizo (no una cola de pendientes como Tareas). No se edita una
  // vez creado, solo se puede borrar un registro cargado por error.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tickets (
      id             SERIAL PRIMARY KEY,
      categoria      TEXT NOT NULL,
      descripcion    TEXT NOT NULL DEFAULT '',
      usuario_id     INTEGER,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      edificio_id    INTEGER REFERENCES edificios(id),
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_categoria_check`);
  await pool.query(`ALTER TABLE tickets ADD CONSTRAINT tickets_categoria_check CHECK (categoria IN ('accesorio','instalacion','reparacion','soporte','credenciales','revocacion','otro'))`);

  // Gastos mensuales de IT (compras, suscripciones). Reemplaza el control en
  // Excel de una hoja por mes: acá es una sola lista filtrable por mes, con
  // edificio real (FK) en vez de texto libre, y "cantidad" separado de
  // "proveedor" (en el Excel original a veces se mezclaban ambos).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gastos (
      id             SERIAL PRIMARY KEY,
      edificio_id    INTEGER NOT NULL REFERENCES edificios(id),
      fecha          DATE NOT NULL,
      concepto       TEXT NOT NULL,
      proveedor      TEXT NOT NULL DEFAULT '',
      cantidad       INTEGER,
      monto          NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (monto >= 0),
      periodicidad   TEXT NOT NULL DEFAULT 'unico',
      estado         TEXT NOT NULL DEFAULT 'activo',
      usuario_id     INTEGER,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE gastos DROP CONSTRAINT IF EXISTS gastos_periodicidad_check`);
  await pool.query(`ALTER TABLE gastos ADD CONSTRAINT gastos_periodicidad_check CHECK (periodicidad IN ('mensual','anual','unico','segun_necesidad'))`);
  await pool.query(`ALTER TABLE gastos DROP CONSTRAINT IF EXISTS gastos_estado_check`);
  await pool.query(`ALTER TABLE gastos ADD CONSTRAINT gastos_estado_check CHECK (estado IN ('activo','cancelado','pendiente'))`);
  await pool.query(`ALTER TABLE gastos ADD COLUMN IF NOT EXISTS categoria TEXT NOT NULL DEFAULT 'otro'`);
  await pool.query(`ALTER TABLE gastos DROP CONSTRAINT IF EXISTS gastos_categoria_check`);
  await pool.query(`ALTER TABLE gastos ADD CONSTRAINT gastos_categoria_check CHECK (categoria IN ('internet','software','hardware','accesorios','mantenimiento','otro'))`);

  // Bajas: equipos o accesorios dañados sin opción de reparación. Reemplaza
  // al viejo estado "De baja" de equipos (que ya no se puede elegir desde la
  // UI) — un equipo dado de baja queda registrado acá y se retira del
  // inventario activo (eliminado_en), separado de la Papelera (que es para
  // borrados por error, no para bajas definitivas). También sirve para
  // registrar algo encontrado dañado que nunca estuvo cargado en el sistema
  // (equipo_id queda NULL en ese caso).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bajas (
      id             SERIAL PRIMARY KEY,
      edificio_id    INTEGER NOT NULL REFERENCES edificios(id),
      fecha          DATE NOT NULL,
      categoria      TEXT NOT NULL DEFAULT 'otro',
      descripcion    TEXT NOT NULL,
      numero_serie   TEXT NOT NULL DEFAULT '',
      cantidad       INTEGER NOT NULL DEFAULT 1 CHECK (cantidad > 0),
      motivo         TEXT NOT NULL DEFAULT '',
      equipo_id      INTEGER REFERENCES equipos(id),
      usuario_id     INTEGER,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE bajas DROP CONSTRAINT IF EXISTS bajas_categoria_check`);
  await pool.query(`ALTER TABLE bajas ADD CONSTRAINT bajas_categoria_check CHECK (categoria IN ('laptop','audifonos','monitores','celulares','otro'))`);

  // Migración única: equipos que ya estaban en estado "De baja" pasan a ser
  // un registro de Bajas y se retiran del inventario activo. Es idempotente
  // porque una vez migrado el equipo queda con eliminado_en != NULL, así que
  // no vuelve a aparecer en este SELECT en el próximo arranque.
  const { rows: equiposDeBaja } = await pool.query(
    `SELECT id, edificio_id, marca_modelo, numero_serie, updated_at FROM equipos WHERE estado = 'De baja' AND eliminado_en IS NULL AND edificio_id IS NOT NULL`
  );
  for (const eq of equiposDeBaja) {
    await pool.query(
      `INSERT INTO bajas (edificio_id, fecha, categoria, descripcion, numero_serie, cantidad, motivo, equipo_id, usuario_nombre)
       VALUES ($1,$2,'laptop',$3,$4,1,'Migrado automáticamente desde el estado "De baja" de Inventario.',$5,'Sistema')`,
      [eq.edificio_id, (eq.updated_at || new Date()).toISOString().slice(0, 10), eq.marca_modelo || 'Equipo sin modelo', eq.numero_serie || '', eq.id]
    );
    await pool.query('UPDATE equipos SET eliminado_en = NOW() WHERE id = $1', [eq.id]);
  }
  if (equiposDeBaja.length > 0) console.log(`Migrados ${equiposDeBaja.length} equipo(s) desde el estado "De baja" a la sección Bajas.`);

  // ── Correos corporativos ──────────────────────────────────────────────
  // Una persona (con su área, equipo/mesa y jerarquía) puede tener varias
  // cuentas de correo, cada una de un servicio (dominio/proveedor) y una
  // oficina. Las oficinas son propias de este módulo: hay oficinas fuera de
  // los edificios del inventario; se pueden vincular a un edificio.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_oficinas (
      id          SERIAL PRIMARY KEY,
      nombre      TEXT NOT NULL UNIQUE,
      edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_servicios (
      id         SERIAL PRIMARY KEY,
      nombre     TEXT NOT NULL,
      dominio    TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_personas (
      id         SERIAL PRIMARY KEY,
      orden      INTEGER NOT NULL DEFAULT 0,
      nombre     TEXT NOT NULL,
      area       TEXT NOT NULL DEFAULT '',
      equipo     TEXT NOT NULL DEFAULT '',
      jerarquia  TEXT NOT NULL DEFAULT 'Agente',
      nota       TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE correo_personas DROP CONSTRAINT IF EXISTS correo_personas_jerarquia_check`);
  await pool.query(`ALTER TABLE correo_personas ADD CONSTRAINT correo_personas_jerarquia_check CHECK (jerarquia IN ('Head','Responsable de área','Team Leader','Agente'))`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_cuentas (
      id                SERIAL PRIMARY KEY,
      persona_id        INTEGER NOT NULL REFERENCES correo_personas(id) ON DELETE CASCADE,
      servicio_id       INTEGER REFERENCES correo_servicios(id) ON DELETE SET NULL,
      oficina_id        INTEGER REFERENCES correo_oficinas(id) ON DELETE SET NULL,
      direccion         TEXT,
      estado            TEXT NOT NULL DEFAULT 'Pendiente',
      rol_servicio      TEXT NOT NULL DEFAULT '',
      ultimo_acceso     TEXT NOT NULL DEFAULT '',
      clave_cifrada     TEXT,
      clave_actualizada TIMESTAMPTZ,
      created_at        TIMESTAMPTZ DEFAULT NOW(),
      updated_at        TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE correo_cuentas DROP CONSTRAINT IF EXISTS correo_cuentas_estado_check`);
  await pool.query(`ALTER TABLE correo_cuentas ADD CONSTRAINT correo_cuentas_estado_check CHECK (estado IN ('Pendiente','Solicitado','Creado','Activo','Suspendido','Dado de baja'))`);
  // Una dirección no puede repetirse (sin distinguir mayúsculas); vacía sí.
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS correo_cuentas_direccion_unique ON correo_cuentas (LOWER(direccion)) WHERE direccion IS NOT NULL AND direccion != ''`);
  // Historial: quién cambió qué. Ver una clave también queda registrado.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_historial (
      id             SERIAL PRIMARY KEY,
      persona_id     INTEGER REFERENCES correo_personas(id) ON DELETE SET NULL,
      cuenta_id      INTEGER,
      persona_nombre TEXT NOT NULL DEFAULT '',
      usuario_id     INTEGER,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      campo          TEXT NOT NULL,
      valor_ant      TEXT NOT NULL DEFAULT '',
      valor_nuevo    TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  // Fase 2 de Correos: la estructura es Oficina → Área → Equipo → Persona, así
  // que la oficina es de la persona (no de cada correo). Cada servicio es un
  // proveedor (Google Workspace, Zoho…) con dominio y país, y las reglas
  // dicen qué proveedor corresponde a cada jerarquía.
  await pool.query(`ALTER TABLE correo_oficinas ADD COLUMN IF NOT EXISTS pais TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_servicios ADD COLUMN IF NOT EXISTS pais TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_servicios ADD COLUMN IF NOT EXISTS proveedor TEXT NOT NULL DEFAULT 'Otro'`);
  await pool.query(`ALTER TABLE correo_servicios DROP CONSTRAINT IF EXISTS correo_servicios_proveedor_check`);
  await pool.query(`ALTER TABLE correo_servicios ADD CONSTRAINT correo_servicios_proveedor_check CHECK (proveedor IN ('Google Workspace','Zoho','Otro'))`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS oficina_id INTEGER REFERENCES correo_oficinas(id) ON DELETE SET NULL`);
  // Migración: la persona toma la oficina de su primer correo que tenga una
  await pool.query(`
    UPDATE correo_personas p SET oficina_id = c.oficina_id
    FROM (SELECT DISTINCT ON (persona_id) persona_id, oficina_id FROM correo_cuentas
          WHERE oficina_id IS NOT NULL ORDER BY persona_id, id) c
    WHERE p.id = c.persona_id AND p.oficina_id IS NULL
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_reglas (
      jerarquia   TEXT PRIMARY KEY,
      proveedores TEXT[] NOT NULL DEFAULT '{}'
    )
  `);

  // Fase 3 de Correos: integración del Gestor de Correos (antes una app
  // aparte). Cuentas de Zoho conectadas por API, equipos (oficina + área)
  // con su Slack y Telegram, qué dominios usa cada equipo, y buzones libres
  // (correos sin persona asignada).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_zoho_cuentas (
      id                SERIAL PRIMARY KEY,
      nombre            TEXT NOT NULL UNIQUE,
      dc                TEXT NOT NULL DEFAULT 'com',
      zoid              TEXT,
      client_id         TEXT,
      client_secret_enc TEXT,
      refresh_token_enc TEXT,
      ultimo_sync       TIMESTAMPTZ,
      notas             TEXT NOT NULL DEFAULT '',
      created_at        TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE correo_oficinas ADD COLUMN IF NOT EXISTS ubicacion TEXT NOT NULL DEFAULT ''`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_equipos (
      id         SERIAL PRIMARY KEY,
      oficina_id INTEGER NOT NULL REFERENCES correo_oficinas(id) ON DELETE CASCADE,
      area       TEXT NOT NULL,
      slack      TEXT NOT NULL DEFAULT '',
      telegram   TEXT NOT NULL DEFAULT '',
      notas      TEXT NOT NULL DEFAULT '',
      UNIQUE (oficina_id, area)
    )
  `);
  // Cuentas admin: además de Zoho, una cuenta admin de Google Workspace
  // (que también agrupa varios dominios). admin_email es el usuario admin.
  await pool.query(`ALTER TABLE correo_zoho_cuentas ADD COLUMN IF NOT EXISTS proveedor TEXT NOT NULL DEFAULT 'Zoho'`);
  await pool.query(`ALTER TABLE correo_zoho_cuentas ADD COLUMN IF NOT EXISTS admin_email TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_zoho_cuentas DROP CONSTRAINT IF EXISTS correo_zoho_cuentas_proveedor_check`);
  await pool.query(`ALTER TABLE correo_zoho_cuentas ADD CONSTRAINT correo_zoho_cuentas_proveedor_check CHECK (proveedor IN ('Zoho','Google Workspace'))`);
  await pool.query(`ALTER TABLE correo_servicios ADD COLUMN IF NOT EXISTS zoho_cuenta_id INTEGER REFERENCES correo_zoho_cuentas(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE correo_servicios ADD COLUMN IF NOT EXISTS verificado BOOLEAN`);
  await pool.query(`ALTER TABLE correo_servicios ADD COLUMN IF NOT EXISTS notas TEXT NOT NULL DEFAULT ''`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS correo_servicio_equipos (
      servicio_id INTEGER NOT NULL REFERENCES correo_servicios(id) ON DELETE CASCADE,
      equipo_id   INTEGER NOT NULL REFERENCES correo_equipos(id) ON DELETE CASCADE,
      PRIMARY KEY (servicio_id, equipo_id)
    )
  `);
  // Un buzón puede estar libre (sin persona). Los campos zuid/account_id lo
  // vinculan con su usuario en Zoho.
  await pool.query(`ALTER TABLE correo_cuentas ALTER COLUMN persona_id DROP NOT NULL`);
  // Eliminar a una persona deja sus buzones libres (el buzón sigue existiendo
  // en Zoho), en vez de borrarlos.
  await pool.query(`ALTER TABLE correo_cuentas DROP CONSTRAINT IF EXISTS correo_cuentas_persona_id_fkey`);
  await pool.query(`ALTER TABLE correo_cuentas ADD CONSTRAINT correo_cuentas_persona_id_fkey FOREIGN KEY (persona_id) REFERENCES correo_personas(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE correo_cuentas ADD COLUMN IF NOT EXISTS zuid TEXT`);
  await pool.query(`ALTER TABLE correo_cuentas ADD COLUMN IF NOT EXISTS account_id TEXT`);
  await pool.query(`ALTER TABLE correo_cuentas ADD COLUMN IF NOT EXISTS notas TEXT NOT NULL DEFAULT ''`);

  // Fase 4 de Correos: misma forma que Agentes. Cada oficina de Correos es un
  // edificio (los del sistema quedan vinculados; otros existen solo aquí), con
  // pisos. La persona y el equipo (área con Slack/Telegram) tienen su piso.
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS piso TEXT NOT NULL DEFAULT ''`);
  // Registro único de personas (ver personas.js): nombres internos de cada
  // persona, enlace equipo → persona y responsables que no son personas.
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS nombre_interno TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE equipos ADD COLUMN IF NOT EXISTS persona_id INTEGER REFERENCES correo_personas(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS equipos_persona_idx ON equipos (persona_id)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS responsables_ignorados (
      clave      TEXT PRIMARY KEY,
      texto      TEXT NOT NULL,
      motivo     TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE correo_equipos ADD COLUMN IF NOT EXISTS piso TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_equipos DROP CONSTRAINT IF EXISTS correo_equipos_oficina_id_area_key`);
  // Proyecto del equipo (ej: ScreenerMarket, EC Ete Group): dos proyectos pueden
  // compartir edificio y área. Debe existir antes del índice que la usa.
  await pool.query(`ALTER TABLE correo_equipos ADD COLUMN IF NOT EXISTS proyecto TEXT NOT NULL DEFAULT ''`);
  // Un edificio puede tener varios proyectos con las mismas áreas (p. ej. PY: Orbex y Aurum),
  // así que el proyecto también distingue al equipo.
  await pool.query(`DROP INDEX IF EXISTS correo_equipos_oficina_piso_area`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS correo_equipos_oficina_piso_area_proyecto ON correo_equipos (oficina_id, piso, area, proyecto)`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS correo_oficinas_edificio_unico ON correo_oficinas (edificio_id) WHERE edificio_id IS NOT NULL`);

  // Estructura de cuentas admin: una por proyecto, una para los dominios
  // generales y una por cada dominio real legal. La cuenta dice qué tipo es y
  // a qué proyecto o dominio corresponde; el dominio dice de qué clase es.
  // Vacío = sin clasificar (el Revisor lo avisa).
  await pool.query(`ALTER TABLE correo_zoho_cuentas ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_zoho_cuentas DROP CONSTRAINT IF EXISTS correo_zoho_cuentas_tipo_check`);
  await pool.query(`ALTER TABLE correo_zoho_cuentas ADD CONSTRAINT correo_zoho_cuentas_tipo_check CHECK (tipo IN ('','proyecto','general','legal'))`);
  await pool.query(`ALTER TABLE correo_zoho_cuentas ADD COLUMN IF NOT EXISTS proyecto TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_zoho_cuentas ADD COLUMN IF NOT EXISTS dominio_id INTEGER REFERENCES correo_servicios(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE correo_servicios ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_servicios DROP CONSTRAINT IF EXISTS correo_servicios_tipo_check`);
  await pool.query(`ALTER TABLE correo_servicios ADD CONSTRAINT correo_servicios_tipo_check CHECK (tipo IN ('','proyecto','general','legal'))`);

  // Módulo de Seguridad: riesgos, controles, activos, plan de acción y
  // procedimientos, gestionables desde la app (antes solo vivían como
  // .md/.yaml en el repo de documentación).
  //
  // Todo lo repetible (categoría, frecuencia, responsable) es un catálogo
  // seleccionable, no texto libre — el texto libre queda solo en
  // descripciones y notas. "edificio_id" es opcional: NULL significa que
  // aplica a toda la empresa; se usa solo cuando algo es propio de una sede.
  //
  // Los "actores" (quién ejecuta/responde por un riesgo, control o acción)
  // son de dos tipos: 'area' (un área de la empresa: IT, Dirección...) o
  // 'automatizacion' (un proceso automático; hoy son solo catálogo, sin
  // ejecución real — el modelo queda listo para conectarlos más adelante).
  // La relación es muchos-a-muchos porque un mismo ítem puede ser
  // responsabilidad conjunta de varias áreas (ej. "RRHH + IT").
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_categorias (
      id     TEXT PRIMARY KEY,
      nombre TEXT NOT NULL,
      orden  INTEGER NOT NULL DEFAULT 0
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_frecuencias (
      id     TEXT PRIMARY KEY,
      nombre TEXT NOT NULL,
      orden  INTEGER NOT NULL DEFAULT 0
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_actores (
      id          SERIAL PRIMARY KEY,
      tipo        TEXT NOT NULL CHECK (tipo IN ('area','automatizacion')),
      nombre      TEXT NOT NULL,
      descripcion TEXT NOT NULL DEFAULT '',
      UNIQUE (tipo, nombre)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_riesgos (
      id          TEXT PRIMARY KEY,
      titulo      TEXT NOT NULL,
      nivel       TEXT NOT NULL CHECK (nivel IN ('alto','medio','bajo')),
      accion      TEXT NOT NULL DEFAULT '',
      estado      TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','en_curso','resuelto')),
      edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
      updated_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE seguridad_riesgos ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_controles (
      id                 TEXT PRIMARY KEY,
      nombre             TEXT NOT NULL,
      categoria_id       TEXT NOT NULL REFERENCES seguridad_categorias(id),
      frecuencia_id      TEXT REFERENCES seguridad_frecuencias(id),
      estado             TEXT NOT NULL DEFAULT 'no_implementado' CHECK (estado IN ('implementado','parcial','no_implementado')),
      riesgo_relacionado TEXT REFERENCES seguridad_riesgos(id) ON DELETE SET NULL,
      edificio_id        INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
      updated_at         TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE seguridad_controles ADD COLUMN IF NOT EXISTS frecuencia_id TEXT REFERENCES seguridad_frecuencias(id)`);
  await pool.query(`ALTER TABLE seguridad_controles ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_activos (
      id             TEXT PRIMARY KEY,
      nombre         TEXT NOT NULL,
      tipo           TEXT NOT NULL,
      ubicacion      TEXT NOT NULL DEFAULT '',
      dueno_actor_id INTEGER REFERENCES seguridad_actores(id),
      dueno_nota     TEXT NOT NULL DEFAULT '',
      clasificacion  TEXT NOT NULL CHECK (clasificacion IN ('interna','confidencial','restringida')),
      edificio_id    INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
      updated_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE seguridad_activos ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE seguridad_activos ADD COLUMN IF NOT EXISTS dueno_actor_id INTEGER REFERENCES seguridad_actores(id)`);
  await pool.query(`ALTER TABLE seguridad_activos ADD COLUMN IF NOT EXISTS dueno_nota TEXT NOT NULL DEFAULT ''`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_acciones (
      id             SERIAL PRIMARY KEY,
      descripcion    TEXT NOT NULL,
      nota_referencia TEXT NOT NULL DEFAULT '',
      fase           TEXT NOT NULL CHECK (fase IN ('ahora','30_60','60_90')),
      completado     BOOLEAN NOT NULL DEFAULT false,
      orden          INTEGER NOT NULL DEFAULT 0,
      edificio_id    INTEGER REFERENCES edificios(id) ON DELETE SET NULL
    )
  `);
  await pool.query(`ALTER TABLE seguridad_acciones ADD COLUMN IF NOT EXISTS nota_referencia TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE seguridad_acciones ADD COLUMN IF NOT EXISTS edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_riesgos_actores (
      riesgo_id TEXT NOT NULL REFERENCES seguridad_riesgos(id) ON DELETE CASCADE,
      actor_id  INTEGER NOT NULL REFERENCES seguridad_actores(id) ON DELETE CASCADE,
      PRIMARY KEY (riesgo_id, actor_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_controles_actores (
      control_id TEXT NOT NULL REFERENCES seguridad_controles(id) ON DELETE CASCADE,
      actor_id   INTEGER NOT NULL REFERENCES seguridad_actores(id) ON DELETE CASCADE,
      PRIMARY KEY (control_id, actor_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_acciones_actores (
      accion_id INTEGER NOT NULL REFERENCES seguridad_acciones(id) ON DELETE CASCADE,
      actor_id  INTEGER NOT NULL REFERENCES seguridad_actores(id) ON DELETE CASCADE,
      PRIMARY KEY (accion_id, actor_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_acciones_riesgos (
      accion_id INTEGER NOT NULL REFERENCES seguridad_acciones(id) ON DELETE CASCADE,
      riesgo_id TEXT NOT NULL REFERENCES seguridad_riesgos(id) ON DELETE CASCADE,
      PRIMARY KEY (accion_id, riesgo_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_acciones_controles (
      accion_id  INTEGER NOT NULL REFERENCES seguridad_acciones(id) ON DELETE CASCADE,
      control_id TEXT NOT NULL REFERENCES seguridad_controles(id) ON DELETE CASCADE,
      PRIMARY KEY (accion_id, control_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS seguridad_procedimientos (
      id        SERIAL PRIMARY KEY,
      titulo    TEXT NOT NULL,
      contenido TEXT NOT NULL,
      orden     INTEGER NOT NULL DEFAULT 0
    )
  `);

  // Catálogos: se sincronizan siempre (no solo al sembrar), para que un
  // despliegue nuevo sume categorías/frecuencias/actores que se agreguen acá
  // sin pisar los que ya se crearon a mano desde la app.
  for (const c of seedSeguridad.categorias) {
    await pool.query(
      `INSERT INTO seguridad_categorias (id, nombre, orden) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET nombre = EXCLUDED.nombre, orden = EXCLUDED.orden`,
      [c.id, c.nombre, c.orden]
    );
  }
  for (const f of seedSeguridad.frecuencias) {
    await pool.query(
      `INSERT INTO seguridad_frecuencias (id, nombre, orden) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET nombre = EXCLUDED.nombre, orden = EXCLUDED.orden`,
      [f.id, f.nombre, f.orden]
    );
  }
  const actorIdMap = {}; // id del seed -> id real en la base (puede diferir si ya existía)
  for (const a of seedSeguridad.actores) {
    const { rows } = await pool.query(
      `INSERT INTO seguridad_actores (tipo, nombre, descripcion) VALUES ($1,$2,$3)
       ON CONFLICT (tipo, nombre) DO UPDATE SET descripcion = EXCLUDED.descripcion RETURNING id`,
      [a.tipo, a.nombre, a.descripcion]
    );
    actorIdMap[a.id] = rows[0].id;
  }

  // Migración de datos de la v1 (texto libre) a la v2 (catálogos y
  // relaciones), solo si las columnas viejas todavía existen — en una
  // instalación nueva no hacen nada. Va después de sincronizar catálogos
  // (categoria_id referencia seguridad_categorias) y antes de la semilla,
  // para no pisar datos reales que ya estuvieran cargados en producción.
  await migrarResponsableATabla('seguridad_riesgos', 'id', 'seguridad_riesgos_actores', 'riesgo_id');
  await migrarCategoriaControles();
  await migrarDuenoActivos();
  await migrarAccionesReferencia();

  // Semilla de riesgos/controles/activos/acciones/procedimientos, una sola
  // vez (si seguridad_riesgos está vacío). Viene de seed_seguridad_v2.json,
  // generado a partir del repo company-docs.
  const { rows: segCheck } = await pool.query('SELECT COUNT(*) n FROM seguridad_riesgos');
  if (parseInt(segCheck[0].n) === 0) {
    for (const r of seedSeguridad.riesgos) {
      await pool.query(
        `INSERT INTO seguridad_riesgos (id, titulo, nivel, accion, estado, edificio_id) VALUES ($1,$2,$3,$4,$5,$6)`,
        [r.id, r.titulo, r.nivel, r.accion, r.estado, r.edificio_id]
      );
    }
    for (const ra of seedSeguridad.riesgo_actores) {
      await pool.query(
        `INSERT INTO seguridad_riesgos_actores (riesgo_id, actor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [ra.riesgo_id, actorIdMap[ra.actor_id]]
      );
    }
    for (const c of seedSeguridad.controles) {
      await pool.query(
        `INSERT INTO seguridad_controles (id, nombre, categoria_id, estado, riesgo_relacionado, frecuencia_id, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [c.id, c.nombre, c.categoria_id, c.estado, c.riesgo_relacionado, c.frecuencia_id, c.edificio_id]
      );
    }
    for (const a of seedSeguridad.activos) {
      await pool.query(
        `INSERT INTO seguridad_activos (id, nombre, tipo, ubicacion, dueno_actor_id, dueno_nota, clasificacion, edificio_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [a.id, a.nombre, a.tipo, a.ubicacion, actorIdMap[a.dueno_actor_id], a.dueno_nota, a.clasificacion, a.edificio_id]
      );
    }
    for (const acc of seedSeguridad.acciones) {
      await pool.query(
        `INSERT INTO seguridad_acciones (id, descripcion, nota_referencia, fase, completado, orden, edificio_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [acc.id, acc.descripcion, acc.nota_referencia, acc.fase, acc.completado, acc.orden, acc.edificio_id ?? null]
      );
    }
    await pool.query(`SELECT setval(pg_get_serial_sequence('seguridad_acciones','id'), (SELECT MAX(id) FROM seguridad_acciones))`);
    for (const aa of seedSeguridad.acciones_actores) {
      await pool.query(
        `INSERT INTO seguridad_acciones_actores (accion_id, actor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [aa.accion_id, actorIdMap[aa.actor_id]]
      );
    }
    for (const ar of seedSeguridad.acciones_riesgos) {
      await pool.query(
        `INSERT INTO seguridad_acciones_riesgos (accion_id, riesgo_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [ar.accion_id, ar.riesgo_id]
      );
    }
    for (const ac of seedSeguridad.acciones_controles) {
      await pool.query(
        `INSERT INTO seguridad_acciones_controles (accion_id, control_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [ac.accion_id, ac.control_id]
      );
    }
    for (const p of seedSeguridad.procedimientos) {
      await pool.query(
        `INSERT INTO seguridad_procedimientos (titulo, contenido, orden) VALUES ($1,$2,$3)`,
        [p.titulo, p.contenido, p.orden]
      );
    }
    console.log('Semilla de Seguridad cargada.');
  }

  // ── SGSI: estructura funcional (roles) y documentos ──────────────────────
  // Los documentos son los mismos procedimientos de Seguridad, con un tipo
  // (política / proceso / procedimiento), estado de aprobación, versión y
  // responsable. Los que ya existían quedan como procedimientos aprobados.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sgsi_roles (
      id           SERIAL PRIMARY KEY,
      nombre       TEXT NOT NULL UNIQUE,
      mision       TEXT NOT NULL DEFAULT '',
      funciones    TEXT NOT NULL DEFAULT '',
      reporta_a    INTEGER[] NOT NULL DEFAULT '{}',
      informacion  TEXT NOT NULL DEFAULT '',
      accesos      TEXT NOT NULL DEFAULT '',
      sensibilidad TEXT NOT NULL DEFAULT '' CHECK (sensibilidad IN ('','critica','alta','media','baja')),
      nota         TEXT NOT NULL DEFAULT '',
      nuevo        BOOLEAN NOT NULL DEFAULT false,
      orden        INTEGER NOT NULL DEFAULT 0,
      updated_at   TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  // Área de cada rol (Dirección, Operaciones, Correos, CRM, Telefonía,
  // Infraestructura / IT, Seguridad) y quiénes lo ocupan hoy (nombres, coma).
  await pool.query(`ALTER TABLE sgsi_roles ADD COLUMN IF NOT EXISTS area TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE sgsi_roles ADD COLUMN IF NOT EXISTS titulares TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'procedimiento'`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS codigo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS estado TEXT NOT NULL DEFAULT 'aprobado'`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS version TEXT NOT NULL DEFAULT '1.0'`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS objetivo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS responsable_rol_id INTEGER REFERENCES sgsi_roles(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS padre_id INTEGER REFERENCES seguridad_procedimientos(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE seguridad_procedimientos ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`);

  const { rows: rolesCheck } = await pool.query('SELECT COUNT(*) n FROM sgsi_roles');
  if (parseInt(rolesCheck[0].n) === 0) {
    const ids = {};
    for (const r of seedSgsiRoles) {
      const { rows } = await pool.query(
        `INSERT INTO sgsi_roles (nombre, mision, funciones, informacion, accesos, sensibilidad, nota, nuevo, orden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [r.nombre, r.mision, r.funciones, r.informacion, r.accesos, r.sensibilidad, r.nota, r.nuevo, r.orden]
      );
      ids[r.nombre] = rows[0].id;
    }
    for (const r of seedSgsiRoles) {
      const sup = r.reporta_a.map(n => ids[n]).filter(Boolean);
      if (sup.length) await pool.query('UPDATE sgsi_roles SET reporta_a = $2 WHERE id = $1', [ids[r.nombre], sup]);
    }
    console.log('Estructura funcional del SGSI cargada.');
  }

  // Documentos del SGSI que vienen de los diagramas de la empresa: se agregan
  // una sola vez, si todavía no existe uno con el mismo título.
  for (const d of seedSgsiDocs) {
    const { rows: ya } = await pool.query('SELECT 1 FROM seguridad_procedimientos WHERE lower(titulo) = lower($1)', [d.titulo]);
    if (ya.length) continue;
    const { rows: rol } = await pool.query('SELECT id FROM sgsi_roles WHERE nombre = $1', [d.responsable]);
    await pool.query(
      `INSERT INTO seguridad_procedimientos (titulo, contenido, tipo, codigo, estado, version, objetivo, responsable_rol_id, orden)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, (SELECT COALESCE(MAX(orden),0)+1 FROM seguridad_procedimientos))`,
      [d.titulo, d.contenido, d.tipo, d.codigo, d.estado, d.version, d.objetivo, rol[0]?.id ?? null]
    );
    console.log(`SGSI: documento "${d.titulo}" agregado.`);
  }

  // Áreas, roles nuevos y políticas/procesos de seed_sgsi_areas.json. Cada
  // bloque se aplica una sola vez (queda anotado en migraciones_datos), así
  // que lo que el usuario edite o borre después no vuelve a aparecer.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS migraciones_datos (
      clave       TEXT PRIMARY KEY,
      aplicada_en TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  const aplicarUnaVez = async (clave, fn) => {
    const { rowCount } = await pool.query('SELECT 1 FROM migraciones_datos WHERE clave = $1', [clave]);
    if (rowCount) return;
    await fn();
    await pool.query('INSERT INTO migraciones_datos (clave) VALUES ($1) ON CONFLICT DO NOTHING', [clave]);
  };
  await aplicarUnaVez('sgsi_areas_v1', async () => {
    // Área de los roles que ya existían: solo si todavía no tienen una
    for (const [nombre, area] of Object.entries(seedSgsiAreas.areasRolesExistentes)) {
      await pool.query(`UPDATE sgsi_roles SET area = $2 WHERE nombre = $1 AND area = ''`, [nombre, area]);
    }
    // Roles nuevos: solo los que no existen por nombre
    for (const r of seedSgsiAreas.roles) {
      await pool.query(
        `INSERT INTO sgsi_roles (nombre, area, titulares, mision, funciones, informacion, accesos, sensibilidad, nota, nuevo, orden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, (SELECT COALESCE(MAX(orden),0)+1 FROM sgsi_roles))
         ON CONFLICT (nombre) DO NOTHING`,
        [r.nombre, r.area, r.titulares, r.mision, r.funciones, r.informacion, r.accesos, r.sensibilidad, r.nota, r.nuevo]);
    }
    const { rows: todos } = await pool.query('SELECT id, nombre, reporta_a FROM sgsi_roles');
    const idDe = new Map(todos.map(r => [r.nombre, r.id]));
    // A quién reportan los roles nuevos (solo si siguen sin superior)
    for (const r of seedSgsiAreas.roles) {
      const sup = r.reporta_a.map(n => idDe.get(n)).filter(Boolean);
      if (sup.length) await pool.query(`UPDATE sgsi_roles SET reporta_a = $2 WHERE nombre = $1 AND reporta_a = '{}'`, [r.nombre, sup]);
    }
    // Roles existentes que pasan a reportar a uno nuevo (ej. Jefe de IT →
    // Gerente de Infraestructura): solo si hoy no reportan a nadie
    for (const [nombre, superiores] of Object.entries(seedSgsiAreas.reportaExistentes)) {
      const sup = superiores.map(n => idDe.get(n)).filter(Boolean);
      if (sup.length) await pool.query(`UPDATE sgsi_roles SET reporta_a = $2 WHERE nombre = $1 AND reporta_a = '{}'`, [nombre, sup]);
    }
    console.log('SGSI: áreas y roles nuevos agregados.');
  });
  // Políticas y procesos: cada documento una sola vez, y solo si no hay otro
  // con el mismo título. "Depende de" se resuelve por código (POL-IT-03…).
  for (const d of seedSgsiAreas.documentos) {
    await aplicarUnaVez(`sgsi_doc:${d.codigo}:${d.version}`, async () => {
      const { rowCount } = await pool.query('SELECT 1 FROM seguridad_procedimientos WHERE lower(titulo) = lower($1)', [d.titulo]);
      if (rowCount) return;
      const { rows: rol } = await pool.query('SELECT id FROM sgsi_roles WHERE nombre = $1', [d.responsable]);
      const { rows: padre } = d.padre
        ? await pool.query('SELECT id FROM seguridad_procedimientos WHERE codigo = $1 ORDER BY id LIMIT 1', [d.padre])
        : { rows: [] };
      await pool.query(
        `INSERT INTO seguridad_procedimientos (titulo, contenido, tipo, codigo, estado, version, objetivo, responsable_rol_id, padre_id, orden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, (SELECT COALESCE(MAX(orden),0)+1 FROM seguridad_procedimientos))`,
        [d.titulo, d.contenido, d.tipo, d.codigo, d.estado, d.version, d.objetivo, rol[0]?.id ?? null, padre[0]?.id ?? null]);
      console.log(`SGSI: documento "${d.titulo}" agregado.`);
    });
  }

  // Botón Mágico: auditoría de wipes remotos disparados vía Action1. Cada
  // fila es un equipo puntual que se mandó a formatear (aunque se haya
  // disparado junto con otros del mismo edificio en un mismo lote, vía
  // "lote_id"). Nunca se borra ni se edita, es el registro permanente de
  // quién disparó qué y cuándo.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS wipes (
      id                  SERIAL PRIMARY KEY,
      edificio_id         INTEGER NOT NULL REFERENCES edificios(id),
      equipo_id           INTEGER REFERENCES equipos(id),
      numero_serie        TEXT NOT NULL DEFAULT '',
      endpoint_id         TEXT NOT NULL DEFAULT '',
      nombre_equipo       TEXT NOT NULL DEFAULT '',
      lote_id             TEXT,
      action1_instance_id TEXT,
      estado              TEXT NOT NULL DEFAULT 'disparado',
      detalle_error       TEXT,
      usuario_id          INTEGER,
      usuario_nombre      TEXT NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE wipes DROP CONSTRAINT IF EXISTS wipes_estado_check`);
  await pool.query(`ALTER TABLE wipes ADD CONSTRAINT wipes_estado_check CHECK (estado IN ('disparado','error'))`);

  // Crear admin por defecto si no hay usuarios
  const { rows } = await pool.query('SELECT COUNT(*) n FROM usuarios');
  if (parseInt(rows[0].n) === 0) {
    if (!process.env.APP_USER || !process.env.APP_PASSWORD) {
      throw new Error('APP_USER y APP_PASSWORD deben estar definidos en el .env para crear el admin inicial.');
    }
    const hash = bcrypt.hashSync(process.env.APP_PASSWORD, 10);
    await pool.query(
      "INSERT INTO usuarios (nombre, usuario, password_hash, rol) VALUES ($1, $2, $3, 'admin')",
      ['Administrador', process.env.APP_USER, hash]
    );
    console.log('Usuario admin creado por defecto.');
  }

  // ── Tickets estandarizados ─────────────────────────────────────────────
  // Catálogo de acciones de IT: el IT ya no escribe qué hizo, lo elige. Cada
  // acción puede estar enlazada a su procedimiento (sus pasos se marcan como
  // checklist) y, si es una entrega de accesorio, actualiza el equipo.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ticket_tipos (
      id               SERIAL PRIMARY KEY,
      categoria        TEXT NOT NULL,
      nombre           TEXT NOT NULL UNIQUE,
      procedimiento_id INTEGER REFERENCES seguridad_procedimientos(id) ON DELETE SET NULL,
      accesorio        TEXT,
      accion           TEXT NOT NULL DEFAULT '',
      pide_equipo      BOOLEAN NOT NULL DEFAULT FALSE,
      pide_nota        BOOLEAN NOT NULL DEFAULT FALSE,
      activo           BOOLEAN NOT NULL DEFAULT TRUE,
      orden            INTEGER NOT NULL DEFAULT 0
    )
  `);
  await pool.query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS tipo_id INTEGER REFERENCES ticket_tipos(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS persona_id INTEGER REFERENCES correo_personas(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS equipo_id INTEGER REFERENCES equipos(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resultado TEXT NOT NULL DEFAULT 'resuelto'`);
  await pool.query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS pasos JSONB NOT NULL DEFAULT '[]'`);
  await pool.query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS nota TEXT NOT NULL DEFAULT ''`);
  {
    const { rows: [{ n }] } = await pool.query('SELECT COUNT(*)::int AS n FROM ticket_tipos');
    if (n === 0) {
      const { rows: procs } = await pool.query('SELECT id, titulo FROM seguridad_procedimientos');
      const proc = (txt) => procs.find(p => p.titulo.toLowerCase().includes(txt))?.id ?? null;
      const tipos = [
        // categoria, nombre, procedimiento, accesorio, accion, pide_equipo, pide_nota
        ['accesorio', 'Entrega de audífonos', 'aprovisionamiento', 'audifonos', 'entrega', true, false],
        ['accesorio', 'Cambio de audífonos', 'incidencia de audio', 'audifonos', 'cambio', true, false],
        ['accesorio', 'Entrega de mouse', 'aprovisionamiento', 'mouse', 'entrega', true, false],
        ['accesorio', 'Cambio de mouse', null, 'mouse', 'cambio', true, false],
        ['accesorio', 'Entrega de cargador', 'aprovisionamiento', 'cargador', 'entrega', true, false],
        ['accesorio', 'Cambio de cargador', null, 'cargador', 'cambio', true, false],
        ['accesorio', 'Entrega de monitor', 'aprovisionamiento', 'monitor', 'entrega', true, false],
        ['accesorio', 'Entrega de adaptador TP-Link', 'aprovisionamiento', 'adaptador_tplink', 'entrega', true, false],
        ['instalacion', 'Entrega de laptop', 'aprovisionamiento', null, 'entrega', true, false],
        ['instalacion', 'Alta de nuevo agente', 'ingreso de nuevos agentes', null, '', true, false],
        ['instalacion', 'Instalación de aplicativos', 'despliegue', null, '', true, false],
        ['instalacion', 'Configuración de CRM', 'gestión crm', null, '', false, false],
        ['reparacion', 'Reparación de laptop', null, null, '', true, true],
        ['reparacion', 'Formateo y reinstalación', 'despliegue', null, '', true, false],
        ['soporte', 'Incidencia de audio', 'incidencia de audio', null, '', true, false],
        ['soporte', 'Incidencia de conectividad', 'conectividad', null, '', true, false],
        ['soporte', 'Soporte de CRM', 'gestión crm', null, '', false, false],
        ['soporte', 'Restablecer contraseña', null, null, '', false, false],
        ['soporte', 'Incidente de seguridad', 'incidentes de seguridad', null, '', false, true],
        ['otro', 'Otro', null, null, '', false, true],
      ];
      for (const [i, [cat, nombre, p, acc, accion, eq, nota]] of tipos.entries()) {
        await pool.query(
          `INSERT INTO ticket_tipos (categoria, nombre, procedimiento_id, accesorio, accion, pide_equipo, pide_nota, orden)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (nombre) DO NOTHING`,
          [cat, nombre, p ? proc(p) : null, acc, accion, eq, nota, i + 1]);
      }
      console.log('Catálogo de tickets cargado.');
    }
  }

  // ── ID de activo estándar (SIGLA-TIPO-NNNN, ver activos.js) ────────────
  await pool.query(`ALTER TABLE edificios ADD COLUMN IF NOT EXISTS sigla TEXT`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS edificios_sigla_uq ON edificios (sigla) WHERE sigla IS NOT NULL`);
  await pool.query(`ALTER TABLE equipos ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE equipos ADD COLUMN IF NOT EXISTS id_activo_anterior TEXT NOT NULL DEFAULT ''`);
  await pool.query(`CREATE TABLE IF NOT EXISTS activo_secuencias (prefijo TEXT PRIMARY KEY, ultimo INTEGER NOT NULL)`);
  // Un ID estándar no se repite entre equipos activos
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS equipos_id_activo_std_uq ON equipos (id_activo)
    WHERE eliminado_en IS NULL AND id_activo ~ '^[A-Z]{3}-[A-Z]{2,3}-[0-9]{4}$'`);
  {
    const activos = require('./activos');
    await activos.asegurarSiglas(pool);
    // El tipo de cada equipo se deduce de su modelo (se puede corregir después)
    const { rows } = await pool.query(`SELECT id, marca_modelo FROM equipos WHERE tipo = ''`);
    for (const r of rows) await pool.query('UPDATE equipos SET tipo = $1 WHERE id = $2', [activos.inferirTipo(r.marca_modelo), r.id]);
  }

  // ── Telegram (ver telegram.js y telegramAvisos.js) ─────────────────────
  // Destinos: a qué chat va cada tipo de aviso. tipo define el texto del
  // mensaje; eventos, a qué se suscribe; edificio_id limita los avisos a
  // ese edificio (NULL = todos).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS telegram_destinos (
      id          SERIAL PRIMARY KEY,
      nombre      TEXT NOT NULL,
      chat_id     TEXT NOT NULL,
      hilo_id     INTEGER,
      tipo        TEXT NOT NULL CHECK (tipo IN ('credenciales','equipos_it','it_edificio','correos','general')),
      edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
      eventos     TEXT[] NOT NULL DEFAULT '{}',
      activo      BOOLEAN NOT NULL DEFAULT TRUE,
      nota        TEXT NOT NULL DEFAULT '',
      creado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  // Registro de cada mensaje (enviado, simulado sin token, o con error).
  // message_id + persona_id permiten responder al pedido original.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS telegram_mensajes (
      id             SERIAL PRIMARY KEY,
      destino_id     INTEGER REFERENCES telegram_destinos(id) ON DELETE SET NULL,
      destino_nombre TEXT NOT NULL DEFAULT '',
      chat_id        TEXT,
      evento         TEXT NOT NULL,
      persona_id     INTEGER,
      texto          TEXT NOT NULL,
      estado         TEXT NOT NULL CHECK (estado IN ('enviado','simulado','error')),
      error          TEXT,
      message_id     BIGINT,
      responde_a     BIGINT,
      usuario        TEXT,
      creado_en      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS telegram_mensajes_fecha_idx ON telegram_mensajes (creado_en DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS telegram_mensajes_persona_idx ON telegram_mensajes (persona_id, destino_id) WHERE persona_id IS NOT NULL`);
  // Ajustes sueltos (hora del resumen diario, última fecha enviada…)
  await pool.query(`CREATE TABLE IF NOT EXISTS telegram_config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)`);
  // Una sola vez: los destinos que ya recibían el alta del agente reciben
  // también el aviso de credenciales listas (respuesta en el mismo hilo)
  const { rowCount: migCred } = await pool.query(
    `INSERT INTO telegram_config (clave, valor) VALUES ('mig_credenciales_listas', '1') ON CONFLICT (clave) DO NOTHING`);
  if (migCred) {
    await pool.query(
      `UPDATE telegram_destinos SET eventos = array_append(eventos, 'credenciales_listas')
        WHERE 'agente_tomado' = ANY(eventos) AND NOT ('credenciales_listas' = ANY(eventos))`);
  }
  // Una sola vez: los destinos que ya recibían bajas reciben también el
  // cierre de la baja y los avisos de "se demoró" (correo, credenciales, revocación)
  const { rowCount: migSeg } = await pool.query(
    `INSERT INTO telegram_config (clave, valor) VALUES ('mig_seguimiento', '1') ON CONFLICT (clave) DO NOTHING`);
  if (migSeg) {
    for (const ev of ['baja_cerrada', 'seguimiento_vencido']) {
      await pool.query(
        `UPDATE telegram_destinos SET eventos = array_append(eventos, $1::text)
          WHERE 'agente_baja' = ANY(eventos) AND NOT ($1::text = ANY(eventos))`, [ev]);
    }
  }
  // ── Catálogos de opciones (ver catalogos.js) ───────────────────────────
  // Toda entrada que sea una opción se elige de una lista. Único por tipo +
  // padre + valor sin distinguir mayúsculas ni espacios (la misma clave que
  // usa catalogos.js). `padre`: de qué depende el valor (piso → id del
  // edificio, modelo de accesorio → categoría); '' si no depende de nada.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS catalogos (
      id         SERIAL PRIMARY KEY,
      tipo       TEXT NOT NULL,
      valor      TEXT NOT NULL,
      padre      TEXT NOT NULL DEFAULT '',
      orden      INTEGER NOT NULL DEFAULT 0,
      activo     BOOLEAN NOT NULL DEFAULT TRUE,
      meta       JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS catalogos_tipo_padre_valor_uq
    ON catalogos (tipo, padre, lower(btrim(regexp_replace(valor, '\\s+', ' ', 'g'))))`);
  // Tipos ya sembrados desde los datos: no se vuelven a sembrar en cada
  // arranque (así un valor que el admin quitó no reaparece solo).
  await pool.query(`CREATE TABLE IF NOT EXISTS catalogos_sembrados (tipo TEXT PRIMARY KEY, sembrado_en TIMESTAMPTZ DEFAULT NOW())`);
  // Pedidos de valores nuevos: el IT no agrega valores, los pide al admin
  await pool.query(`
    CREATE TABLE IF NOT EXISTS catalogo_solicitudes (
      id             SERIAL PRIMARY KEY,
      tipo           TEXT NOT NULL,
      padre          TEXT NOT NULL DEFAULT '',
      valor          TEXT NOT NULL,
      nota           TEXT NOT NULL DEFAULT '',
      contexto       TEXT NOT NULL DEFAULT '',
      estado         TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobada','rechazada')),
      usuario_id     INTEGER,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      edificio_id    INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
      resuelto_por   TEXT NOT NULL DEFAULT '',
      resuelto_en    TIMESTAMPTZ,
      respuesta      TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  // Siembra idempotente desde los valores que ya hay en la base (no toca los registros)
  await require('./catalogos').sembrar(pool);
  // ── Ficha única del agente (ver fichaAgente.js) ─────────────────────────
  // Ciclo de vida: candidato → tomado → activo, o no_tomado, y baja. Las
  // personas que ya existían quedan como 'activo' (valor por defecto).
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS estado TEXT NOT NULL DEFAULT 'activo'`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS estado_fecha DATE`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS estado_motivo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS estado_nota TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS estado_usuario TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS nombre_real TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS doc_tipo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS doc_numero TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE correo_personas ADD COLUMN IF NOT EXISTS team_leader_id INTEGER REFERENCES correo_personas(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE correo_personas DROP CONSTRAINT IF EXISTS correo_personas_estado_check`);
  await pool.query(`ALTER TABLE correo_personas ADD CONSTRAINT correo_personas_estado_check CHECK (estado IN ('candidato','tomado','activo','no_tomado','baja'))`);
  // El número de documento (normalizado) no se repite entre personas
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS correo_personas_doc_unico ON correo_personas (doc_numero) WHERE doc_numero <> ''`);
  await pool.query(`CREATE INDEX IF NOT EXISTS correo_personas_estado_idx ON correo_personas (estado)`);
  // Línea de tiempo de RRHH de cada persona
  await pool.query(`
    CREATE TABLE IF NOT EXISTS persona_eventos (
      id             SERIAL PRIMARY KEY,
      persona_id     INTEGER NOT NULL REFERENCES correo_personas(id) ON DELETE CASCADE,
      tipo           TEXT NOT NULL,
      fecha          DATE NOT NULL DEFAULT CURRENT_DATE,
      titulo         TEXT NOT NULL DEFAULT '',
      valor_ant      TEXT NOT NULL DEFAULT '',
      valor_nuevo    TEXT NOT NULL DEFAULT '',
      nota           TEXT NOT NULL DEFAULT '',
      manual         BOOLEAN NOT NULL DEFAULT FALSE,
      usuario_id     INTEGER,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS persona_eventos_persona_idx ON persona_eventos (persona_id, fecha)`);
  // Checklist de ingreso (PRO-01) de cada persona tomada
  await pool.query(`
    CREATE TABLE IF NOT EXISTS persona_ingreso (
      persona_id     INTEGER NOT NULL REFERENCES correo_personas(id) ON DELETE CASCADE,
      paso           TEXT NOT NULL,
      estado         TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','hecho','no_aplica')),
      automatico     BOOLEAN NOT NULL DEFAULT FALSE,
      usuario_nombre TEXT NOT NULL DEFAULT '',
      hecho_en       TIMESTAMPTZ,
      nota           TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (persona_id, paso)
    )
  `);
  // Pertenencia a oficinas/edificios (historial; puede haber más de una a la vez)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS persona_pertenencias (
      id             SERIAL PRIMARY KEY,
      persona_id     INTEGER NOT NULL REFERENCES correo_personas(id) ON DELETE CASCADE,
      oficina_id     INTEGER REFERENCES correo_oficinas(id) ON DELETE SET NULL,
      desde          DATE NOT NULL DEFAULT CURRENT_DATE,
      hasta          DATE,
      jerarquia      TEXT NOT NULL DEFAULT '',
      nota           TEXT NOT NULL DEFAULT '',
      usuario_nombre TEXT NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS persona_pertenencias_persona_idx ON persona_pertenencias (persona_id)`);
  // Perfiles en sistemas (CRM, VOISO, CROCO, Telegram). Sin contraseñas.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS persona_perfiles (
      id          SERIAL PRIMARY KEY,
      persona_id  INTEGER NOT NULL REFERENCES correo_personas(id) ON DELETE CASCADE,
      sistema     TEXT NOT NULL,
      usuario     TEXT NOT NULL DEFAULT '',
      extension   TEXT NOT NULL DEFAULT '',
      marca       TEXT NOT NULL DEFAULT '',
      rol         TEXT NOT NULL DEFAULT '',
      estado      TEXT NOT NULL DEFAULT 'pedido' CHECK (estado IN ('pedido','activo','suspendido','revocado')),
      pedido_en   DATE,
      activo_en   DATE,
      revocado_en DATE,
      nota        TEXT NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ DEFAULT NOW(),
      updated_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS persona_perfiles_persona_idx ON persona_perfiles (persona_id)`);
  // Foto/escaneo del documento de identidad, CIFRADO (cifrado.js)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS persona_documentos (
      id             SERIAL PRIMARY KEY,
      persona_id     INTEGER NOT NULL REFERENCES correo_personas(id) ON DELETE CASCADE,
      lado           TEXT NOT NULL DEFAULT 'frente',
      nombre_archivo TEXT NOT NULL DEFAULT '',
      mime           TEXT NOT NULL,
      tamano         INTEGER NOT NULL DEFAULT 0,
      datos          BYTEA NOT NULL,
      subido_por     TEXT NOT NULL DEFAULT '',
      subido_en      TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS persona_documentos_persona_idx ON persona_documentos (persona_id)`);

  console.log('Schema listo.');
}

const initPromise = initSchema().catch(err => {
  console.error('Error inicializando schema PostgreSQL:', err.message);
  process.exit(1);
});

module.exports = { pool, initPromise };
