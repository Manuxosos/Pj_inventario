import React from 'react';
import { NavigationContainer, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ActivityIndicator, View } from 'react-native';
import { useAuth } from '../auth/AuthContext';
import LoginScreen from '../screens/LoginScreen';
import HomeScreen from '../screens/HomeScreen';
import EquiposScreen from '../screens/EquiposScreen';
import EquipoDetalleScreen from '../screens/EquipoDetalleScreen';
import type { Equipo } from '../api/types';
import { colors } from '../theme';

export type RootStackParamList = {
  Login: undefined;
  Home: undefined;
  Equipos: undefined;
  EquipoDetalle: { equipo: Equipo };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const tema = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.fondo, card: colors.superficie, border: colors.borde, primary: colors.acento, text: colors.texto },
};

export default function RootNavigator() {
  const { cargando, servidor, usuario } = useAuth();

  if (cargando) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.fondo, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.acento} size="large" />
      </View>
    );
  }

  return (
    <NavigationContainer theme={tema}>
      {!servidor || !usuario ? (
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Login" component={LoginScreen} />
        </Stack.Navigator>
      ) : (
        <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: colors.superficie }, headerTintColor: colors.texto }}>
          <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'OfficeTech' }} />
          <Stack.Screen name="Equipos" component={EquiposScreen} options={{ title: 'Inventario' }} />
          <Stack.Screen name="EquipoDetalle" component={EquipoDetalleScreen} options={{ title: 'Equipo' }} />
        </Stack.Navigator>
      )}
    </NavigationContainer>
  );
}
