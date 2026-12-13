/**
 * Apaga os caches offline do app (páginas de preenchimento e assets).
 * Chamado no logout e ao abrir a tela de login, para que um usuário que
 * entre depois não veja páginas guardadas de quem estava logado antes.
 */
export async function clearOfflineCaches(): Promise<void> {
  try {
    if (typeof window === "undefined" || !("caches" in window)) return;
    for (const key of await caches.keys()) {
      if (key.startsWith("trilheo-")) await caches.delete(key);
    }
  } catch {
    // Sem Cache API (modo privado, bloqueio): nada a limpar.
  }
}
