declare module 'react' {
  export function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T;
  export function useMemo<T>(fn: () => T, deps: readonly unknown[]): T;
  export type ReactNode = unknown;
  export interface FunctionComponent<P = Record<string, unknown>> {
    (props: P): ReactNode;
  }
  export type FC<P = Record<string, unknown>> = FunctionComponent<P>;
}

declare module 'react/jsx-runtime' {
  export const Fragment: unknown;
  export function jsx(type: unknown, props: Record<string, unknown>, key?: unknown): unknown;
  export function jsxs(type: unknown, props: Record<string, unknown>, key?: unknown): unknown;
}

declare module 'react-native' {
  import type { FC, ReactNode } from 'react';
  export type TextStyle = Record<string, unknown>;
  export type ViewStyle = Record<string, unknown>;
  type AnyComponent = FC<{ children?: ReactNode; [key: string]: unknown }>;
  export const StyleSheet: {
    create<T extends Record<string, ViewStyle | TextStyle>>(styles: T): T;
  };
  export const SafeAreaView: AnyComponent;
  export const View: AnyComponent;
  export const Text: AnyComponent;
  export const TextInput: AnyComponent;
  export const TouchableOpacity: AnyComponent;
  export const ScrollView: AnyComponent;
  export const FlatList: AnyComponent;
  export const ActivityIndicator: AnyComponent;
  export const RefreshControl: AnyComponent;
}

declare module 'expo-auth-session' {
  export function makeRedirectUri(options?: { scheme?: string; path?: string }): string;
}

declare module 'expo-crypto' {
  export enum CryptoDigestAlgorithm {
    SHA256 = 'SHA-256',
  }
  export enum CryptoEncoding {
    BASE64 = 'base64',
    HEX = 'hex',
  }
  export function digestStringAsync(
    algorithm: CryptoDigestAlgorithm,
    data: string,
    options?: { encoding?: CryptoEncoding },
  ): Promise<string>;
  export function getRandomBytesAsync(byteCount: number): Promise<Uint8Array>;
}

declare module 'expo-secure-store' {
  export function getItemAsync(key: string): Promise<string | null>;
  export function setItemAsync(key: string, value: string): Promise<void>;
  export function deleteItemAsync(key: string): Promise<void>;
}

declare module 'expo-web-browser' {
  export function maybeCompleteAuthSession(): void;
  export function openAuthSessionAsync(url: string, redirectUrl: string): Promise<{ type: string; url?: string }>;
}

declare module '@react-native-async-storage/async-storage' {
  const AsyncStorage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
  };
  export default AsyncStorage;
}
