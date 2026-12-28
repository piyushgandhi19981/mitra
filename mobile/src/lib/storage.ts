import * as SecureStore from "expo-secure-store";

/** Encrypted storage of the phone. It is not part of backups. */
export const storage = {
  get: (key: string): Promise<string | null> => SecureStore.getItemAsync(key).catch(() => null),
  set: (key: string, value: string): Promise<void> => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  remove: (key: string): Promise<void> => SecureStore.deleteItemAsync(key),
};
