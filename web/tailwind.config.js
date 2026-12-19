/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          50: '#f3f6fb',
          100: '#e4ebf6',
          200: '#c4d4ea',
          300: '#97b4da',
          400: '#628cc6',
          500: '#3f6db0',
          600: '#2f5698',
          700: '#294580',
          800: '#27396a',
          900: '#243358',
          950: '#0e1a33'
        },
        surface: '#f4f6fa',
        status: {
          green: '#16a34a',
          yellow: '#eab308',
          orange: '#f97316',
          red: '#dc2626',
          slate: '#64748b'
        }
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'PingFang SC', 'Microsoft YaHei', 'sans-serif']
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 16px rgba(15, 23, 42, 0.06)',
        panel: '0 8px 30px rgba(9, 20, 40, 0.25)'
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        }
      },
      animation: {
        fadeUp: 'fadeUp .25s ease-out'
      }
    }
  },
  plugins: []
}
