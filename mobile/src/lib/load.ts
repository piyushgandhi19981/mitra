import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { api } from "./api";

/** Last answers, so that a list is there at once when the user comes back to it. */
const cache = new Map<string, unknown>();
export const clearCache = (): void => cache.clear();

export interface Loaded<T> {
  data: T | null;
  error: unknown;
  refreshing: boolean;
  /** Loads again, visibly when the user pulled down. */
  reload(visible?: boolean): Promise<void>;
  change(next: (data: T) => T): void;
}

/** Loads something now, when the screen is shown again and when the app comes back to the front. */
export function useLoad<T>(path: string | null): Loaded<T> {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: unknown }>({ path, data: path ? ((cache.get(path) as T | undefined) ?? null) : null, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(path);
  useEffect(() => void (latest.current = path), [path]);

  const reload = useCallback(async (visible = false) => {
    if (!path) return;
    if (visible) setRefreshing(true);
    try {
      const data = await api<T>(path);
      cache.set(path, data);
      if (latest.current === path) setState({ path, data, error: null });
    } catch (error) {
      // What is already on the screen stays there.
      if (latest.current === path) setState({ path, data: (cache.get(path) as T | undefined) ?? null, error });
    } finally {
      if (visible) setRefreshing(false);
    }
  }, [path]);

  const change = useCallback((next: (data: T) => T) => {
    setState((current) => {
      if (!current.data || current.path !== path) return current;
      const data = next(current.data);
      if (path) cache.set(path, data);
      return { ...current, data };
    });
  }, [path]);

  useFocusEffect(useCallback(() => {
    void reload();
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "active") void reload();
    });
    return () => watch.remove();
  }, [reload]));

  const current = state.path === path ? state : { data: path ? ((cache.get(path) as T | undefined) ?? null) : null, error: null };
  return { data: current.data, error: current.error, refreshing, reload, change };
}
