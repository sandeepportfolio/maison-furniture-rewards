import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral';

/** The library's own look on Astryx: its typeface, its ink, and quiet surfaces, so the pieces bring all the color. */
export const colorModes = ['light'];
export const studioTheme = defineTheme({
  name: 'studio-assets',
  extends: neutralTheme,
  typography: {
    scale: {base: 15, ratio: 1.2},
    body: {family: 'Schibsted Grotesk', fallbacks: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"},
    heading: {family: 'Schibsted Grotesk', fallbacks: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif", weight: '600'},
  },
  radius: {base: 5, multiplier: 1},
  tokens: {
    '--color-accent': '#17171C',
    '--color-on-accent': '#FFFFFF',
    '--color-text-primary': '#17171C',
    '--color-text-secondary': '#5F5F68',
    '--color-background-body': '#FFFFFF',
    '--color-background-surface': '#FFFFFF',
    '--color-background-muted': '#F1F1F3',
    '--color-border': '#E7E7EB',
  },
});
