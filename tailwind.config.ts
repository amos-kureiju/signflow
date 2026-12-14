import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)', 'Inter', 'system-ui', 'sans-serif'],
        signature: ['var(--font-signature)', 'Caveat', 'Georgia', 'cursive'],
      },
      colors: {
        documenso: {
          DEFAULT: '#A2E771',
          dark: '#1B3807',
          50: '#F4FCEEEF',
          100: '#E8F9DA',
          500: '#A2E771',
          600: '#7ACC43',
          700: '#58A326',
        },
      },
    },
  },
  plugins: [],
};

export default config;
