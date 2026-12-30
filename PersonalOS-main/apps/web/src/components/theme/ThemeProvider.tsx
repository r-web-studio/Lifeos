"use client";

import { useEffect, useState, useCallback, createContext, useContext } from "react";
import type { ThemeConfig, Theme } from "@/lib/theme";
import {
  DEFAULT_THEME,
  getStoredTheme,
  persistTheme,
  applyThemeToDocument,
  resolveTheme,
} from "@/lib/theme";

const ThemeContext = createContext<{
  config: ThemeConfig;
  setTheme: (theme: Theme) => void;
  setAccent: (accent: string) => void;
  resolved: "light" | "dark";
  toggleTheme: () => void;
} | null>(null);

export function ThemeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  // Always render children (including during SSR) with the default theme so
  // pages have real HTML immediately and never flash blank while hydrating.
  // The stored theme is applied in an effect after mount.
  const [config, setConfig] = useState<ThemeConfig>(DEFAULT_THEME);
  const [resolved, setResolved] = useState<"light" | "dark">("dark");

  useEffect(() => {
    const stored = getStoredTheme();
    setConfig((prev) =>
      prev.theme === stored.theme && prev.accent === stored.accent ? prev : stored,
    );
  }, []);

  useEffect(() => {
    setResolved(resolveTheme(config.theme));
    applyThemeToDocument(config);

    if (config.theme !== "system" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const handler = () => {
      setResolved(resolveTheme("system"));
      applyThemeToDocument(config);
    };
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, [config]);

  const setTheme = useCallback((theme: Theme) => {
    setConfig((prev) => {
      const next: ThemeConfig = { ...prev, theme };
      persistTheme(next);
      return next;
    });
  }, []);

  const setAccent = useCallback((accent: string) => {
    setConfig((prev) => {
      const next: ThemeConfig = { ...prev, accent: accent as ThemeConfig["accent"] };
      persistTheme(next);
      return next;
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(config.theme === "light" ? "dark" : config.theme === "dark" ? "light" : "dark");
  }, [config.theme, setTheme]);

  return (
    <ThemeContext.Provider
      value={{ config, setTheme, setAccent, resolved, toggleTheme }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
