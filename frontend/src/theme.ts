export const theme = {
  color: {
    surface: '#0C0C0F',
    surface2: '#1A1A21',
    surface3: '#272730',
    onSurface: '#FFFFFF',
    onSurfaceDim: '#E0E0E4',
    onSurfaceMuted: '#A1A1AA',
    brand: '#E63946',
    brandSoft: 'rgba(230,57,70,0.12)',
    brandGlow: 'rgba(230,57,70,0.35)',
    amber: '#F4A261',
    success: '#2A9D8F',
    warning: '#E9C46A',
    info: '#457B9D',
    border: '#272730',
    borderStrong: '#3F3F4A',
    divider: '#1F1F26',
    glass: 'rgba(255,255,255,0.06)',
    glassStrong: 'rgba(255,255,255,0.12)',
  },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 },
  radius: { sm: 6, md: 12, lg: 20, xl: 28, pill: 999 },
  font: {
    display: 'System',
    text: 'System',
  },
};

export type Theme = typeof theme;
