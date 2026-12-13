/** Botão de download de CSV. Usa link comum: o navegador baixa o arquivo gerado pelo servidor. */
export function CsvExportLink({ href, label = "Exportar CSV" }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      download
      className="inline-flex items-center gap-1.5 rounded-md border border-input bg-card px-3 py-2 text-sm font-medium shadow-sm transition-colors duration-fast hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {label}
    </a>
  );
}
