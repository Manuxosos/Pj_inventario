import React, { useState } from 'react';
import {
  View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import { useAuth } from '../auth/AuthContext';
import { colors, espaciado } from '../theme';

export default function LoginScreen() {
  const { servidor, conectar, login } = useAuth();
  const [servidorInput, setServidorInput] = useState(servidor ?? 'http://');
  const [usuario, setUsuarioInput] = useState('');
  const [password, setPassword] = useState('');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editandoServidor = !servidor;

  const onGuardarServidor = async () => {
    const limpio = servidorInput.trim();
    if (!/^https?:\/\/.+/.test(limpio)) {
      setError('La dirección del servidor debe empezar con http:// o https://');
      return;
    }
    setError(null);
    await conectar(limpio);
  };

  const onLogin = async () => {
    if (!usuario.trim() || !password) {
      setError('Ingresa usuario y contraseña');
      return;
    }
    setError(null);
    setCargando(true);
    try {
      await login(usuario.trim(), password);
    } catch (e: any) {
      const msg = e?.response?.data?.error || 'No se pudo conectar con el servidor. Revisa la dirección e intenta de nuevo.';
      setError(msg);
    } finally {
      setCargando(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.fondo} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.titulo}>OfficeTech</Text>
        <Text style={styles.subtitulo}>
          {editandoServidor ? 'Dirección del servidor' : 'Iniciar sesión'}
        </Text>

        {editandoServidor ? (
          <>
            <TextInput
              style={styles.input}
              placeholder="http://192.168.1.50:3001"
              placeholderTextColor={colors.textoMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              value={servidorInput}
              onChangeText={setServidorInput}
            />
            {error && <Text style={styles.error}>{error}</Text>}
            <Pressable style={styles.boton} onPress={onGuardarServidor}>
              <Text style={styles.botonTexto}>Continuar</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.servidorActual}>{servidor}</Text>
            <TextInput
              style={styles.input}
              placeholder="Usuario"
              placeholderTextColor={colors.textoMuted}
              autoCapitalize="none"
              autoCorrect={false}
              value={usuario}
              onChangeText={setUsuarioInput}
            />
            <TextInput
              style={styles.input}
              placeholder="Contraseña"
              placeholderTextColor={colors.textoMuted}
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />
            {error && <Text style={styles.error}>{error}</Text>}
            <Pressable style={styles.boton} onPress={onLogin} disabled={cargando}>
              {cargando ? <ActivityIndicator color={colors.fondo} /> : <Text style={styles.botonTexto}>Entrar</Text>}
            </Pressable>
            <Pressable onPress={() => conectar('')}>
              <Text style={styles.cambiarServidor}>Cambiar servidor</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: colors.fondo },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: espaciado.lg, gap: espaciado.sm },
  titulo: { color: colors.acento, fontSize: 32, fontWeight: '700', textAlign: 'center', marginBottom: espaciado.xs },
  subtitulo: { color: colors.texto, fontSize: 16, textAlign: 'center', marginBottom: espaciado.md },
  servidorActual: { color: colors.textoMuted, fontSize: 12, textAlign: 'center', marginBottom: espaciado.sm },
  input: {
    backgroundColor: colors.superficie, color: colors.texto, borderRadius: 10, borderWidth: 1, borderColor: colors.borde,
    paddingHorizontal: espaciado.md, paddingVertical: 12, fontSize: 15,
  },
  boton: {
    backgroundColor: colors.acento, borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: espaciado.xs,
  },
  botonTexto: { color: colors.fondo, fontWeight: '700', fontSize: 15 },
  error: { color: colors.peligro, fontSize: 13, textAlign: 'center' },
  cambiarServidor: { color: colors.textoMuted, textAlign: 'center', marginTop: espaciado.sm, fontSize: 13 },
});
