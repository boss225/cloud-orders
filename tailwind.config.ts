import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontSize: {
        'fluid-2xs': ['var(--text-fluid-2xs)', { lineHeight: '1.25' }],
        'fluid-note': ['var(--text-fluid-note)', { lineHeight: '1.25' }],
        'fluid-address': ['var(--text-fluid-address)', { lineHeight: '1.2' }],
        'fluid-xs': ['var(--text-fluid-xs)', { lineHeight: '1.35' }],
        'fluid-sm': ['var(--text-fluid-sm)', { lineHeight: '1.35' }],
        'fluid-base': ['var(--text-fluid-base)', { lineHeight: '1.4' }],
        'fluid-lg': ['var(--text-fluid-lg)', { lineHeight: '1.25' }],
        'fluid-xl': ['var(--text-fluid-xl)', { lineHeight: '1.25' }],
        'fluid-2xl': ['var(--text-fluid-2xl)', { lineHeight: '1.2' }],
      },
      colors: {
        notebook: {
          paper: '#fdfbf7',
          grid: '#d5e1df',
          line: '#9ec5c8',
          margin: '#e57373',
          inkBlue: '#1a365d',
          inkRed: '#c53030',
          highlightOrange: '#fed7aa',
          highlightYellow: '#fef08a',
          highlightGreen: '#bbf7d0',
        }
      },
      backgroundImage: {
        'grid-pattern': "linear-gradient(to right, #e2e8f0 1px, transparent 1px), linear-gradient(to bottom, #e2e8f0 1px, transparent 1px)",
        'notebook-grid': "linear-gradient(to right, rgba(148, 163, 184, 0.25) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.25) 1px, transparent 1px)",
      },
      backgroundSize: {
        'grid-pattern': '24px 24px',
        'notebook-grid': '20px 20px',
      }
    },
  },
  plugins: [],
};
export default config;
