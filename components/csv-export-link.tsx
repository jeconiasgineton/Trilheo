/** Botão de download de CSV. Usa link comum: o navegador baixa o arquivo gerado pelo servidor. */
export function CsvExportLink({ href, label = "Exportar CSV" }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      download
      className="inline-flex items-center rounded-md border border-input bg-background px-3 py-1.5 text-sm hover:bg-muted"
    >
      {label}
    </a>
  );
}
