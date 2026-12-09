import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, Pressable, StyleSheet, ActivityIndicator, TextInput, RefreshControl } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { api } from '../api/client';
import type { Equipo } from '../api/types';
import { colors, espaciado } from '../theme';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'Equipos'>;

export default function EquiposScreen({ navigation }: Props) {
  const [equipos, setEquipos] = useState<Equipo[]>([]);
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const { data } = await api.get('/equipos');
      setEquipos(Array.isArray(data) ? data : data.equipos ?? []);
    } catch {
      setError('No se pudieron cargar los equipos.');
    }
  }, []);

  useEffect(() => {
    (async () => {
      setCargando(true);
      await cargar();
      setCargando(false);
    })();
  }, [cargar]);

  const onRefrescar = async () => {
    setRefrescando(true);
    await cargar();
    setRefrescando(false);
  };

  const filtrados = equipos.filter((e) => {
    if (!busqueda.trim()) return true;
    const q = busqueda.toLowerCase();
    return [e.tipo, e.marca, e.modelo, e.serie, e.responsable].some((v) => String(v ?? '').toLowerCase().includes(q));
  });

  if (cargando) {
    return (
      <View style={styles.centro}>
        <ActivityIndicator color={colors.acento} size="large" />
      </View>
    );
  }

  return (
    <View style={styles.fondo}>
      <TextInput
        style={styles.buscador}
        placeholder="Buscar por tipo, marca, serie o responsable..."
        placeholderTextColor={colors.textoMuted}
        value={busqueda}
        onChangeText={setBusqueda}
      />
      {error && <Text style={styles.error}>{error}</Text>}
      <FlatList
        data={filtrados}
        keyExtractor={(e) => String(e.id)}
        contentContainerStyle={styles.lista}
        refreshControl={<RefreshControl refreshing={refrescando} onRefresh={onRefrescar} tintColor={colors.acento} />}
        ListEmptyComponent={<Text style={styles.vacio}>No hay equipos para mostrar.</Text>}
        renderItem={({ item }) => (
          <Pressable style={styles.fila} onPress={() => navigation.navigate('EquipoDetalle', { equipo: item })}>
            <View style={{ flex: 1 }}>
              <Text style={styles.filaTitulo}>{item.tipo} {item.marca ? `· ${item.marca}` : ''} {item.modelo || ''}</Text>
              <Text style={styles.filaSub}>{item.responsable || 'Sin responsable'} {item.piso ? `· ${item.piso}` : ''}</Text>
            </View>
            <Text style={styles.estado}>{item.estado}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: colors.fondo },
  centro: { flex: 1, backgroundColor: colors.fondo, alignItems: 'center', justifyContent: 'center' },
  buscador: {
    margin: espaciado.md, backgroundColor: colors.superficie, color: colors.texto, borderRadius: 10,
    borderWidth: 1, borderColor: colors.borde, paddingHorizontal: espaciado.md, paddingVertical: 10, fontSize: 14,
  },
  error: { color: colors.peligro, textAlign: 'center', marginBottom: espaciado.sm },
  lista: { paddingHorizontal: espaciado.md, paddingBottom: espaciado.lg, gap: espaciado.xs },
  vacio: { color: colors.textoMuted, textAlign: 'center', marginTop: espaciado.lg },
  fila: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.superficie, borderRadius: 12,
    padding: espaciado.md, borderWidth: 1, borderColor: colors.borde, gap: espaciado.sm,
  },
  filaTitulo: { color: colors.texto, fontSize: 15, fontWeight: '600' },
  filaSub: { color: colors.textoMuted, fontSize: 12.5, marginTop: 2 },
  estado: { color: colors.acento, fontSize: 11.5, fontWeight: '600', textTransform: 'uppercase' },
});
