/** Only for trying the app in a browser during development. Forgotten when the tab closes. */
export const storage = {
  get: async (key: string): Promise<string | null> => sessionStorage.getItem(key),
  set: async (key: string, value: string): Promise<void> => sessionStorage.setItem(key, value),
  remove: async (key: string): Promise<void> => sessionStorage.removeItem(key),
};
