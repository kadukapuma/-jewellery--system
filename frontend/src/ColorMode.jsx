import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Box, CssBaseline, ThemeProvider } from '@mui/material';
import { buildTheme } from './theme';

const STORAGE_KEY = 'jewellery_color_mode';
const ColorModeContext = createContext({ mode: 'light', toggle: () => {} });

function readMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage blocked */ }
  return 'light';
}

// Light / dark mode for the whole app, remembered per browser.
export function ColorModeProvider({ children }) {
  const [mode, setMode] = useState(readMode);
  const toggle = useCallback(() => {
    setMode((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(STORAGE_KEY, next); } catch { /* storage blocked */ }
      return next;
    });
  }, []);
  const theme = useMemo(() => buildTheme(mode), [mode]);
  const value = useMemo(() => ({ mode, toggle }), [mode, toggle]);

  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}

export const useColorMode = () => useContext(ColorModeContext);

const lightTheme = buildTheme('light');

// Keeps its contents in light mode even when the app is dark: printed documents (invoice, slips)
// and self-branded widgets. Renders a Box (pass any Box props), or just the theme with `bare`.
export function ForceLight({ bare = false, className, children, ...props }) {
  return (
    <ThemeProvider theme={lightTheme}>
      {bare ? children : <Box className={['force-light', className].filter(Boolean).join(' ')} {...props}>{children}</Box>}
    </ThemeProvider>
  );
}
