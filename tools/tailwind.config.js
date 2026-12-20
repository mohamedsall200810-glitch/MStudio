/** @type {import('tailwindcss').Config} */
module.exports = {
  // Tous les fichiers où des classes Tailwind sont écrites (HTML + gabarits dans le JS).
  content: ['../index.html', '../assets/js/**/*.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
