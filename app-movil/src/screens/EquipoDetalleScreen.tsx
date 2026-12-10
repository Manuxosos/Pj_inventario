import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { colors, espaciado } from '../theme';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'EquipoDetalle'>;

const ETIQUETAS: Record<string, string> = {
  tipo: 'Tipo', marca: 'Marca', modelo: 'Modelo', serie: 'N° de serie',
  responsable: 'Responsable', piso: 'Piso', estado: 'Estado', edificio: 'Edificio',
};

export default function EquipoDetalleScreen({ route }: Props) {
  const { equipo } = route.params;
  const campos = Object.keys(ETIQUETAS).filter((k) => equipo[k] != null && equipo[k] !== '');

  return (
    <ScrollView style={styles.fondo} contentContainerStyle={styles.contenido}>
      {campos.map((k) => (
        <View key={k} style={styles.fila}>
          <Text style={styles.etiqueta}>{ETIQUETAS[k]}</Text>
          <Text style={styles.valor}>{String(equipo[k])}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: colors.fondo },
  contenido: { padding: espaciado.lg, gap: espaciado.md },
  fila: { borderBottomWidth: 1, borderBottomColor: colors.borde, paddingBottom: espaciado.sm },
  etiqueta: { color: colors.textoMuted, fontSize: 12 },
  valor: { color: colors.texto, fontSize: 16, marginTop: 2 },
});
