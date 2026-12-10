import React from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../auth/AuthContext';
import { colors, espaciado } from '../theme';
import type { RootStackParamList } from '../navigation/RootNavigator';

const NOMBRES_ROL: Record<string, string> = {
  admin: 'Administrador',
  it: 'IT',
  observador: 'Observador',
  credenciales: 'Encargado de credenciales',
};

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

export default function HomeScreen({ navigation }: Props) {
  const { usuario, logout } = useAuth();

  return (
    <ScrollView style={styles.fondo} contentContainerStyle={styles.contenido}>
      <View>
        <Text style={styles.saludo}>Hola, {usuario?.nombre || usuario?.usuario}</Text>
        <Text style={styles.rol}>{NOMBRES_ROL[usuario?.rol ?? ''] || usuario?.rol}</Text>
      </View>

      <View style={styles.tarjetas}>
        <Pressable style={styles.tarjeta} onPress={() => navigation.navigate('Equipos')}>
          <Text style={styles.tarjetaTitulo}>Inventario</Text>
          <Text style={styles.tarjetaTexto}>Ver equipos asignados</Text>
        </Pressable>
        <View style={[styles.tarjeta, styles.tarjetaProxima]}>
          <Text style={styles.tarjetaTitulo}>Correos</Text>
          <Text style={styles.tarjetaTexto}>Próximamente</Text>
        </View>
        <View style={[styles.tarjeta, styles.tarjetaProxima]}>
          <Text style={styles.tarjetaTitulo}>Tickets</Text>
          <Text style={styles.tarjetaTexto}>Próximamente</Text>
        </View>
        <View style={[styles.tarjeta, styles.tarjetaProxima]}>
          <Text style={styles.tarjetaTitulo}>Seguridad</Text>
          <Text style={styles.tarjetaTexto}>Próximamente</Text>
        </View>
      </View>

      <Pressable style={styles.salir} onPress={logout}>
        <Text style={styles.salirTexto}>Cerrar sesión</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: colors.fondo },
  contenido: { padding: espaciado.lg, gap: espaciado.lg },
  saludo: { color: colors.texto, fontSize: 22, fontWeight: '700' },
  rol: { color: colors.acento, fontSize: 13, marginTop: espaciado.xs },
  tarjetas: { gap: espaciado.sm },
  tarjeta: {
    backgroundColor: colors.superficie, borderRadius: 14, padding: espaciado.md, borderWidth: 1, borderColor: colors.borde,
  },
  tarjetaProxima: { opacity: 0.45 },
  tarjetaTitulo: { color: colors.texto, fontSize: 16, fontWeight: '600' },
  tarjetaTexto: { color: colors.textoMuted, fontSize: 13, marginTop: 2 },
  salir: { alignItems: 'center', paddingVertical: espaciado.sm },
  salirTexto: { color: colors.peligro, fontSize: 14 },
});
