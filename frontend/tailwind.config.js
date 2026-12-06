/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Encre bleu-vert : texte et surfaces sombres
        ink: {
          DEFAULT: "#12303A",
          80: "#2C4852",
          60: "#546E78",
          40: "#8097A0",
          20: "#C5D0D4",
          10: "#E1E8EA",
          5: "#EEF2F3",
        },
        paper: "#F3F6F5",
        // Bleu-vert « port » : couleur d'action
        brand: {
          50: "#E6F3F5",
          100: "#C5E4E8",
          600: "#0B6E7F",
          700: "#09596A",
          800: "#074755",
        },
        // Couleurs de statut : une couleur = un état, partout dans l'interface
        status: {
          open: "#0B6E7F",
          progress: "#3B5BDB",
          waiting: "#B7791F",
          internal: "#7C55BE",
          resolved: "#2E7D4F",
          closed: "#5F727B",
          critical: "#C0392B",
        },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque Variable"', "system-ui", "sans-serif"],
        sans: ['"Atkinson Hyperlegible"', "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
      },
      borderRadius: {
        // Rayons différents selon le rôle de l'élément : contrôles, panneaux, bulles de conversation
        control: "6px",
        panel: "4px",
        bubble: "18px",
      },
    },
  },
  plugins: [],
};
