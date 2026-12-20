/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#04050a',
          900: '#070910',
          800: '#0c101b',
          700: '#141a2a',
          600: '#1e2639',
        },
        primary: {
          dark: '#2440a8',
          main: '#4f7dff',
          light: '#8fb0ff',
          glow: '#c9d8ff',
        },
        accent: {
          dark: '#7a5512',
          main: '#f2c14e',
          light: '#ffdd8a',
        },
        brand: {
          red: '#ff3b5c',
          gold: '#f2c14e',
        },
        text: {
          main: '#eef1f8',
          muted: '#9aa4bb',
          dim: '#6b7590',
          white: '#ffffff',
        },
      },
      fontFamily: {
        title: ['"Bebas Neue"', 'Impact', 'sans-serif'],
        display: ['"Bebas Neue"', 'Impact', 'sans-serif'],
        body: ['"Sora"', 'system-ui', 'sans-serif'],
      },
      animation: {
        'float': 'float 6s ease-in-out infinite',
        'glow-pulse': 'glow-pulse 3s ease-in-out infinite',
        'shimmer': 'shimmer 1.8s linear infinite',
        'fade-up': 'fade-up 0.6s ease-out forwards',
      },
      keyframes: {
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-14px)' },
        },
        'glow-pulse': {
          '0%, 100%': { opacity: '0.45' },
          '50%': { opacity: '1' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(24px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
      },
    },
  },
  plugins: [],
}
