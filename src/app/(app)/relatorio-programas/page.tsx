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
 * Relatório para enviar a terceiros: total de pontos disponíveis em cada
 * programa escolhido, somando só as pessoas escolhidas, sem o saldo de cada uma.
 * Contas nunca conferidas com o app contam como zero (mesma regra do estoque).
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
  const linhas = programasEscolhidos.map((pr) => {
    let pontos = 0
    for (const t of pessoasEscolhidas) {
      const k = chavePosicao(t.id, pr.id)
      const saldo = carteira.posicoes.get(k)?.pontos ?? 0
      const c = conferencias.get(k)
      if (!c) {
        if (saldo > 0) semConferencia++
        continue
      }
      if (saldo > 0) pontos += saldo
      if (saldo > 0 && (!conferidoAte || c.conferidoEm < conferidoAte)) conferidoAte = c.conferidoEm
    }
    return { programa: pr.nome, pontos }
  })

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
          descricao="Total de pontos disponíveis em cada programa, somando só as pessoas escolhidas (sem o saldo de cada uma)."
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
          <p className="mt-1 text-sm text-slate-600">
            Emitido em {formatarData(hoje())}
            {conferidoAte && <> · saldos conferidos com os programas até {formatarData(conferidoAte)}</>}
          </p>
          <p className="mt-1 mb-4 text-sm text-slate-600">Pessoas incluídas: {pessoasEscolhidas.map((t) => t.nome).join(', ')}</p>
          <Tabela>
            <thead>
              <tr>
                <Th>Programa</Th>
                <Th alinhar="direita">Pontos disponíveis</Th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.programa}>
                  <Td className="font-medium">{l.programa}</Td>
                  <Td alinhar="direita" className="font-semibold">
                    {formatarPontos(l.pontos)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Tabela>
          {semConferencia > 0 && (
            <div className="mt-4 nao-imprimir">
              <Aviso tom="amarelo">
                {semConferencia} conta(s) com saldo nunca conferido ficaram fora do total. Confira em Conferência de saldos.
              </Aviso>
            </div>
          )}
        </Cartao>
      )}
    </>
  )
}
