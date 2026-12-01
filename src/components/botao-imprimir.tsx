'use client'

/** Abre a janela de impressão do navegador (onde dá para salvar em PDF). */
export function BotaoImprimir({ children = 'Imprimir / salvar em PDF' }: { children?: string }) {
  return (
    <button type="button" className="btn-primario nao-imprimir" onClick={() => window.print()}>
      {children}
    </button>
  )
}
