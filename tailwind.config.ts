import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  safelist: ["dark"],
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        popover: { DEFAULT: "hsl(var(--popover))", foreground: "hsl(var(--popover-foreground))" },
        overlay: "hsl(var(--overlay))",
        success: { DEFAULT: "hsl(var(--success))", subtle: "hsl(var(--success-subtle))" },
        warning: { DEFAULT: "hsl(var(--warning))", subtle: "hsl(var(--warning-subtle))" },
        info: { DEFAULT: "hsl(var(--info))", subtle: "hsl(var(--info-subtle))" },
        "danger-subtle": "hsl(var(--danger-subtle))",
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      fontFamily: {
        sans: ["ui-sans-serif", "system-ui", "-apple-system", "BlinkMacSystemFont", '"Segoe UI"', "sans-serif"],
      },
      boxShadow: {
        sm: "var(--shadow-sm)",
        surface: "var(--shadow-surface)",
        raised: "var(--shadow-raised)",
        dialog: "var(--shadow-dialog)",
      },
      transitionDuration: { fast: "160ms" },
      keyframes: {
        "surface-in": { from: { opacity: "0" }, to: { opacity: "1" } },
      },
      animation: { "surface-in": "surface-in 160ms ease-out" },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [],
};

export default config;
