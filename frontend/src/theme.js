import { createTheme } from '@mui/material/styles';

// Raw hex values. Use these only where a real colour is needed (MUI palette, SVG attributes).
export const goldHex = {
  900: '#4A3810',
  800: '#6B5218',
  700: '#8B6B1F',
  600: '#A8842E',
  500: '#C29B45',
  300: '#E3CC94',
  200: '#EFE2BF',
  100: '#F6EEDA',
  50: '#FBF7EE',
};
export const stoneHex = { 600: '#6F685C', 400: '#8A8274', 300: '#B8B0A2', 200: '#E6E0D4', 100: '#F1EDE4', 50: '#F6F4EF' };
export const ink = '#1E1A14';

// Dark-mode values of the same scales. Tints become translucent so they sit on any dark surface,
// and the dark gold used for text (800) turns into a light gold that is readable on black.
const goldDark = { ...goldHex, 800: '#E3CC94', 200: 'rgba(194,155,69,.32)', 100: 'rgba(194,155,69,.16)', 50: 'rgba(194,155,69,.10)' };
const stoneDark = { 600: '#A69C92', 400: '#8F857A', 300: '#6E655C', 200: 'rgba(255,255,255,.14)', 100: 'rgba(255,255,255,.08)', 50: 'rgba(255,255,255,.045)' };

const toVars = (name, scale) => Object.fromEntries(Object.entries(scale).map(([k, v]) => [`--${name}-${k}`, v]));
const asVars = (name, scale) => Object.fromEntries(Object.keys(scale).map((k) => [k, `var(--${name}-${k})`]));
const lightVars = { ...toVars('gold', goldHex), ...toVars('stone', stoneHex), '--dialog-bg': '#fff', '--dialog-shadow': 'rgba(30,26,20,.22)' };
const darkVars = { ...toVars('gold', goldDark), ...toVars('stone', stoneDark), '--dialog-bg': '#1C1715', '--dialog-shadow': 'rgba(0,0,0,.6)' };

// Theme-aware scales for sx / CSS: they follow light / dark mode automatically.
// Anything inside an element with class "force-light" keeps the light values (printed documents).
export const gold = asVars('gold', goldHex);
export const stone = asVars('stone', stoneHex);

// Dark surfaces: warm near-black, matching the sidebar (#181311).
export const night = {
  bg: '#0F0C0B',
  surface: '#171311',
  raised: '#201A17',
  line: 'rgba(255,255,255,.08)',
  text: '#F4EFE8',
  sub: '#A69C92',
};

// Builds the app theme for 'light' or 'dark'. Light keeps the original look.
export function buildTheme(mode = 'light') {
  const dark = mode === 'dark';
  const line = dark ? night.line : stoneHex[100];
  const border = dark ? 'rgba(255,255,255,.12)' : stoneHex[200];
  const text = dark ? night.text : ink;

  return createTheme({
    palette: {
      mode,
      primary: dark
        ? { main: goldHex[500], dark: goldHex[600], light: goldHex[300], contrastText: ink }
        : { main: goldHex[700], dark: goldHex[800], light: goldHex[500], contrastText: '#fff' },
      secondary: dark ? { main: night.text, contrastText: ink } : { main: ink, contrastText: '#fff' },
      background: dark ? { default: night.bg, paper: night.surface } : { default: '#fff', paper: '#fff' },
      text: dark ? { primary: night.text, secondary: night.sub } : { primary: ink, secondary: stoneHex[600] },
      divider: line,
    },
    shape: { borderRadius: 14 },
    typography: {
      fontFamily: '"Plus Jakarta Sans", "Segoe UI", Roboto, sans-serif',
      h1: { fontWeight: 600 },
      h2: { fontWeight: 600 },
      h3: { fontWeight: 600 },
      h4: { fontWeight: 600 },
      h5: { fontWeight: 600 },
      h6: { fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    components: {
      // Thin gold scrollbars everywhere (pages, popups, tables, menus).
      MuiCssBaseline: {
        styleOverrides: {
          ':root': dark ? darkVars : lightVars,
          '.force-light': lightVars,
          body: { transition: 'background-color .2s ease' },
          '*::-webkit-scrollbar': { width: 10, height: 10 },
          '*::-webkit-scrollbar-track': { background: 'transparent' },
          '*::-webkit-scrollbar-thumb': {
            backgroundColor: dark ? 'rgba(227,204,148,.25)' : goldHex[200],
            borderRadius: 999,
            border: '3px solid transparent', // inset the thumb so it looks slimmer
            backgroundClip: 'padding-box',
          },
          '*::-webkit-scrollbar-thumb:hover': { backgroundColor: goldHex[500] },
          '*::-webkit-scrollbar-thumb:active': { backgroundColor: goldHex[600] },
          '*::-webkit-scrollbar-corner': { background: 'transparent' },
          // Firefox has no ::-webkit-scrollbar; give it the same colours. (Kept out of Chrome,
          // where scrollbar-color would switch off the rounded thumb above.)
          '@supports not selector(::-webkit-scrollbar)': {
            '*': { scrollbarWidth: 'thin', scrollbarColor: `${dark ? goldHex[700] : goldHex[300]} transparent` },
          },
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 999, paddingInline: 20 },
          sizeLarge: { paddingBlock: 12 },
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: { root: { borderRadius: 28, border: `1px solid ${line}` } },
      },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 28 } } },
      MuiDialogTitle: { styleOverrides: { root: { fontWeight: 600, fontSize: 20, paddingTop: 24 } } },
      MuiMenu: {
        styleOverrides: {
          paper: {
            borderRadius: 16,
            boxShadow: dark ? '0 12px 32px rgba(0,0,0,.5)' : '0 12px 32px rgba(30,26,20,.12)',
            border: dark ? `1px solid ${line}` : 'none',
            marginTop: 6,
          },
        },
      },
      MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
      MuiOutlinedInput: {
        styleOverrides: {
          root: { borderRadius: 14, backgroundColor: dark ? night.raised : '#fff' },
          notchedOutline: { borderColor: border },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          root: { borderBottom: `1px solid ${line}`, paddingTop: 12, paddingBottom: 12 },
          head: { color: dark ? night.sub : stoneHex[400], fontWeight: 500, fontSize: 12.5, borderBottom: 'none' },
        },
      },
      MuiChip: { styleOverrides: { root: { fontWeight: 500, borderRadius: 999 } } },
      // Tabs look like the pill filter buttons ("All", "Sales Overview" …).
      MuiTabs: {
        styleOverrides: { root: { minHeight: 40 }, indicator: { display: 'none' }, flexContainer: { gap: 8 } },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 600,
            minHeight: 40,
            borderRadius: 999,
            border: `1px solid ${border}`,
            paddingInline: 20,
            color: text,
            '&.Mui-selected': dark
              ? { backgroundColor: night.text, color: ink, borderColor: night.text }
              : { backgroundColor: ink, color: '#fff', borderColor: ink },
          },
        },
      },
      MuiToggleButton: { styleOverrides: { root: { textTransform: 'none' } } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 14 } } },
      MuiLinearProgress: { styleOverrides: { root: { borderRadius: 4 } } },
    },
  });
}

export default buildTheme('light');
