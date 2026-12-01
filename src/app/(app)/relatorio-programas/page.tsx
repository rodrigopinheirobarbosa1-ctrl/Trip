import { exigirUsuario } from '@/lib/auth'
import { carregarCarteira, carregarNomes } from '@/lib/dados'
import { chavePosicao } from '@/lib/carteira'
import { carregarConferencias } from '@/lib/conferencias'
import { formatarData, formatarPontos, hoje } from '@/lib/formatos'
import { BotaoImprimir } from '@/components/botao-imprimir'
import { Aviso, Cabecalho, Cartao, Tabela, Td, Th, Vazio } from '@/components/ui'

type Busca = Record<string, string | string[] | undefined>

const lista = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v])

/**
 * Relatório para enviar a terceiros: pontos disponíveis de cada pessoa
 * escolhida em cada programa escolhido (pessoas nas linhas, programas nas
 * colunas, total no rodapé). Contas nunca conferidas com o app contam como
 * zero (mesma regra do estoque).
 */
export default async function RelatorioProgramas({ searchParams }: { searchParams: Promise<Busca> }) {
  await exigirUsuario()
  const busca = await searchParams
  const [nomes, carteira, conferencias] = await Promise.all([carregarNomes(), carregarCarteira(), carregarConferencias()])

  const pessoasEscolhidas = nomes.titulares.filter((t) => lista(busca.pessoa).includes(t.id))
  const programasEscolhidos = nomes.programas.filter((p) => lista(busca.programa).includes(p.id))
  const pronto = pessoasEscolhidas.length > 0 && programasEscolhidos.length > 0

  let semConferencia = 0
  let conferidoAte: Date | null = null
  const disponivel = new Map<string, number>()
  for (const t of pessoasEscolhidas) {
    for (const pr of programasEscolhidos) {
      const k = chavePosicao(t.id, pr.id)
      const saldo = Math.max(carteira.posicoes.get(k)?.pontos ?? 0, 0)
      const c = conferencias.get(k)
      if (!c) {
        if (saldo > 0) semConferencia++
        continue
      }
      disponivel.set(k, saldo)
      if (saldo > 0 && (!conferidoAte || c.conferidoEm < conferidoAte)) conferidoAte = c.conferidoEm
    }
  }
  const pontosDe = (titularId: string, programaId: string) => disponivel.get(chavePosicao(titularId, programaId)) ?? 0
  const totalPrograma = (programaId: string) => pessoasEscolhidas.reduce((s, t) => s + pontosDe(t.id, programaId), 0)

  const formulario = (
    <form method="get" className="cartao mb-6 space-y-4 p-4 nao-imprimir">
      <fieldset>
        <legend className="rotulo mb-2">Programas</legend>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {nomes.programas.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="programa" value={p.id} defaultChecked={lista(busca.programa).includes(p.id)} />
              {p.nome}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="rotulo mb-2">Pessoas</legend>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {nomes.titulares.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="pessoa" value={t.id} defaultChecked={lista(busca.pessoa).includes(t.id)} />
              {t.nome}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-secundario">
          Gerar relatório
        </button>
        {pronto && <BotaoImprimir />}
      </div>
    </form>
  )

  return (
    <>
      <div className="nao-imprimir">
        <Cabecalho
          titulo="Relatório por programa"
          descricao="Pontos disponíveis de cada pessoa escolhida em cada programa escolhido, pronto para imprimir ou salvar em PDF."
        />
      </div>
      {formulario}
      {!pronto ? (
        <Cartao>
          <Vazio texto="Marque pelo menos um programa e uma pessoa e clique em Gerar relatório." />
        </Cartao>
      ) : (
        <Cartao>
          <h2 className="text-xl font-semibold text-slate-900">Pontos disponíveis por programa</h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">
            Emitido em {formatarData(hoje())}
            {conferidoAte && <> · saldos conferidos com os programas até {formatarData(conferidoAte)}</>}
          </p>
          <Tabela>
            <thead>
              <tr>
                <Th>Pessoa</Th>
                {programasEscolhidos.map((pr) => (
                  <Th key={pr.id} alinhar="direita">
                    {pr.nome}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pessoasEscolhidas.map((t) => (
                <tr key={t.id}>
                  <Td className="font-medium">{t.nome}</Td>
                  {programasEscolhidos.map((pr) => {
                    const pontos = pontosDe(t.id, pr.id)
                    return (
                      <Td key={pr.id} alinhar="direita" className={pontos === 0 ? 'text-slate-400' : ''}>
                        {formatarPontos(pontos)}
                      </Td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
            {pessoasEscolhidas.length > 1 && (
              <tfoot>
                <tr className="font-semibold">
                  <Td>Total</Td>
                  {programasEscolhidos.map((pr) => (
                    <Td key={pr.id} alinhar="direita">
                      {formatarPontos(totalPrograma(pr.id))}
                    </Td>
                  ))}
                </tr>
              </tfoot>
            )}
          </Tabela>
          {semConferencia > 0 && (
            <div className="mt-4 nao-imprimir">
              <Aviso tom="amarelo">
                {semConferencia} conta(s) com saldo nunca conferido aparecem como zero. Confira em Conferência de saldos.
              </Aviso>
            </div>
          )}
        </Cartao>
      )}
    </>
  )
}
