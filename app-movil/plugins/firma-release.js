// Firma de release con el keystore propio (no el de prueba de Expo).
// android/ lo regenera `expo prebuild`, así que la firma se inyecta aquí.
// El keystore y sus contraseñas NUNCA van en el repo: se leen de variables
// de entorno al compilar:
//   OFFICETECH_KEYSTORE_PATH, OFFICETECH_KEYSTORE_PASSWORD,
//   OFFICETECH_KEY_ALIAS, OFFICETECH_KEY_PASSWORD
// Sin esas variables, el release se firma con la llave de prueba (como antes).
const { withAppBuildGradle } = require('expo/config-plugins');

const MARCA = '// officetech-firma-release';

const BLOQUE = `
        ${MARCA}
        if (System.getenv('OFFICETECH_KEYSTORE_PATH')) {
            officetech {
                storeFile file(System.getenv('OFFICETECH_KEYSTORE_PATH'))
                storePassword System.getenv('OFFICETECH_KEYSTORE_PASSWORD')
                keyAlias System.getenv('OFFICETECH_KEY_ALIAS')
                keyPassword System.getenv('OFFICETECH_KEY_PASSWORD')
            }
        }`;

module.exports = function firmaRelease(config) {
  return withAppBuildGradle(config, (cfg) => {
    let g = cfg.modResults.contents;
    if (g.includes(MARCA)) return cfg;
    // 1) Agregar la configuración "officetech" dentro de signingConfigs { ... }
    if (!/signingConfigs\s*\{/.test(g)) throw new Error('firma-release: no encontré signingConfigs en build.gradle');
    g = g.replace(/signingConfigs\s*\{/, (m) => `${m}${BLOQUE}`);
    // 2) El buildType release usa esa firma cuando hay keystore
    const rel = g.search(/buildTypes\s*\{[\s\S]*?release\s*\{/);
    if (rel < 0) throw new Error('firma-release: no encontré buildTypes.release en build.gradle');
    const inicio = g.indexOf('release', g.indexOf('buildTypes', rel));
    const llave = g.indexOf('{', inicio);
    const resto = g.slice(llave + 1);
    const cambiado = resto.replace(/signingConfig\s+signingConfigs\.debug/,
      "signingConfig System.getenv('OFFICETECH_KEYSTORE_PATH') ? signingConfigs.officetech : signingConfigs.debug");
    if (cambiado === resto) throw new Error('firma-release: no encontré signingConfig en release');
    g = g.slice(0, llave + 1) + cambiado;
    cfg.modResults.contents = g;
    return cfg;
  });
};
