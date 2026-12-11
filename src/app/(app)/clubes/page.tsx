import Link from '@/components/link'
import { exigirUsuario } from '@/lib/auth'
import { db } from '@/lib/db'
import { clubesAutomaticosLigados } from '@/lib/clubes'
import { centavosParaCampo, dataParaCampo, formatarData, formatarPontos, hoje } from '@/lib/formatos'
import { FORMAS_PAGAMENTO, rotulo } from '@/lib/rotulos'
import { mesesTrimestrais } from '@/lib/clubes-regras'
import { BotaoAcao, BotaoEnviar, Formulario } from '@/components/form'
import { Aviso, Cabecalho, Campo, Cartao, Dinheiro, Etiqueta, Tabela, Td, Th, Vazio } from '@/components/ui'
import {
  confirmarPrevistosAction,
  excluirClubeAction,
  ligarClubeAction,
  ligarClubesAction,
  salvarClubeAction,
} from './actions'

type Busca = { editar?: string }

export default async function Clubes({ searchParams }: { searchParams: Promise<Busca> }) {
  await exigirUsuario()
  const busca = await searchParams
  const [ligado, clubes, titulares, programas, cartoes, previstos] = await Promise.all([
    clubesAutomaticosLigados(),
    db.clube.findMany({
      include: { titular: true, programa: true, cartao: true },
      orderBy: [{ titular: { nome: 'asc' } }, { programa: { nome: 'asc' } }],
    }),
    db.titular.findMany({ where: { ativo: true }, orderBy: { nome: 'asc' } }),
    db.programa.findMany({ orderBy: { nome: 'asc' } }),
    db.cartao.findMany({ orderBy: { nome: 'asc' } }),
    db.entrada.groupBy({ by: ['titularId', 'programaId'], where: { previsto: true }, _count: true, _min: { data: true } }),
  ])
  const emEdicao = busca.editar ? clubes.find((c) => c.id === busca.editar) : undefined
  const previstosDe = (titularId: string, programaId: string) =>
    previstos.find((p) => p.titularId === titularId && p.programaId === programaId)
  const dataHoje = dataParaCampo(hoje())
  const proximoMes = dataParaCampo(new Date(Date.UTC(hoje().getUTCFullYear(), hoje().getUTCMonth() + 1, 1)))

  return (
    <>
      <Cabecalho
        titulo="Clubes"
        descricao="Assinaturas mensais dos programas. Todo mês, no dia do clube, o Trip lança sozinho os pontos e o bônus, marcados como previstos até o extrato confirmar."
      />

      <Cartao titulo="Lançamento automático">
        <Formulario action={ligarClubesAction} className="flex flex-wrap items-center gap-3">
          <Etiqueta tom={ligado ? 'verde' : 'cinza'}>{ligado ? 'Ligado' : 'Desligado'}</Etiqueta>
          <input type="hidden" name="ligado" value={ligado ? 'nao' : 'sim'} />
          <BotaoEnviar
            variante={ligado ? 'perigo' : 'primario'}
            confirmar={ligado ? 'Desligar o lançamento automático de todos os clubes?' : undefined}
          >
            {ligado ? 'Desligar todos' : 'Ligar'}
          </BotaoEnviar>
          <span className="text-sm text-slate-500">
            Desligado, nenhum clube é lançado. Para parar só um clube, use &quot;Desligar&quot; na linha dele.
          </span>
        </Formulario>
      </Cartao>

      <div className="mt-4">
        <Cartao titulo="Clubes cadastrados">
          {clubes.length === 0 ? (
            <Vazio texto="Nenhum clube cadastrado." />
          ) : (
            <Tabela>
              <thead>
                <tr>
                  <Th>Pessoa</Th>
                  <Th>Programa</Th>
                  <Th alinhar="direita">Dia</Th>
                  <Th alinhar="direita">Pontos</Th>
                  <Th alinhar="direita">Bônus mensal</Th>
                  <Th alinhar="direita">Bônus trimestral</Th>
                  <Th alinhar="direita">Mensalidade</Th>
                  <Th>Pagamento</Th>
                  <Th>Desde</Th>
                  <Th>Situação</Th>
                  <Th>A confirmar pelo extrato</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {clubes.map((c) => {
                  const p = previstosDe(c.titularId, c.programaId)
                  return (
                    <tr key={c.id} className="align-top hover:bg-slate-50">
                      <Td>{c.titular.nome}</Td>
                      <Td>
                        <Link href={`/extrato?titular=${c.titularId}&programa=${c.programaId}`} className="text-marca-700 hover:underline">
                          {c.programa.nome}
                        </Link>
                      </Td>
                      <Td alinhar="direita">{c.dia}</Td>
                      <Td alinhar="direita">{formatarPontos(c.pontos)}</Td>
                      <Td alinhar="direita">
                        {c.bonus ? formatarPontos(c.bonus) : '—'}
                        {c.bonus > 0 && c.bonusAte && (
                          <div className="text-xs text-slate-500">até {formatarData(c.bonusAte).slice(3)}</div>
                        )}
                      </Td>
                      <Td alinhar="direita">
                        {c.bonusTrimestral ? formatarPontos(c.bonusTrimestral) : '—'}
                        {c.bonusTrimestral > 0 && <div className="text-xs text-slate-500">{mesesTrimestrais(c.mesBonusTrimestral)}</div>}
                      </Td>
                      <Td alinhar="direita">
                        <Dinheiro centavos={c.valor} />
                      </Td>
                      <Td>
                        {rotulo(FORMAS_PAGAMENTO, c.formaPagamento)}
                        {c.cartao && <div className="text-xs text-slate-500">{c.cartao.nome}</div>}
                      </Td>
                      <Td>{formatarData(c.inicio)}</Td>
                      <Td>
                        <Etiqueta tom={c.ativo ? 'verde' : 'cinza'}>{c.ativo ? 'Ligado' : 'Desligado'}</Etiqueta>
                      </Td>
                      <Td>
                        {p ? (
                          <Formulario action={confirmarPrevistosAction} className="flex flex-wrap items-center gap-2">
                            <span className="text-sm">
                              {p._count} desde {p._min.data ? formatarData(p._min.data) : ''}
                            </span>
                            <input type="hidden" name="titularId" value={c.titularId} />
                            <input type="hidden" name="programaId" value={c.programaId} />
                            <input type="date" name="ate" defaultValue={dataHoje} max={dataHoje} required className="campo w-36" aria-label="Confirmar até" />
                            <BotaoEnviar variante="secundario">Confirmar</BotaoEnviar>
                          </Formulario>
                        ) : (
                          <span className="text-sm text-slate-400">nada</span>
                        )}
                      </Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          <Link href={`/clubes?editar=${c.id}#formulario`} className="text-sm text-marca-700 hover:underline">
                            Editar
                          </Link>
                          <form action={ligarClubeAction.bind(null, c.id, !c.ativo)}>
                            <BotaoAcao>{c.ativo ? 'Desligar' : 'Ligar'}</BotaoAcao>
                          </form>
                          <form action={excluirClubeAction.bind(null, c.id)}>
                            <BotaoAcao variante="perigo" confirmar="Excluir este clube? Os lançamentos já feitos continuam no Trip.">
                              Excluir
                            </BotaoAcao>
                          </form>
                        </div>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </Tabela>
          )}
        </Cartao>
      </div>

      <div className="mt-4" id="formulario">
        <Cartao titulo={emEdicao ? `Editar clube de ${emEdicao.titular.nome} · ${emEdicao.programa.nome}` : 'Novo clube'}>
          <Formulario
            key={emEdicao?.id ?? 'novo'}
            action={salvarClubeAction.bind(null, emEdicao?.id ?? null)}
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <Campo rotulo="Pessoa">
              <select name="titularId" defaultValue={emEdicao?.titularId ?? ''} required className="campo">
                <option value="">Escolha...</option>
                {titulares.map((t) => (
                  <option key={t.id} value={t.id}>{t.nome}</option>
                ))}
              </select>
            </Campo>
            <Campo rotulo="Programa">
              <select name="programaId" defaultValue={emEdicao?.programaId ?? ''} required className="campo">
                <option value="">Escolha...</option>
                {programas.map((p) => (
                  <option key={p.id} value={p.id}>{p.nome}</option>
                ))}
              </select>
            </Campo>
            <Campo rotulo="Dia do mês" dica="Dia em que os pontos caem (1 a 31).">
              <input type="number" name="dia" min={1} max={31} defaultValue={emEdicao?.dia ?? ''} required className="campo" />
            </Campo>
            <Campo rotulo="Lançar a partir de" dica="Meses anteriores não são lançados.">
              <input type="date" name="inicio" defaultValue={emEdicao ? dataParaCampo(emEdicao.inicio) : proximoMes} required className="campo" />
            </Campo>
            <Campo rotulo="Pontos do clube">
              <input type="text" inputMode="numeric" name="pontos" defaultValue={emEdicao ? formatarPontos(emEdicao.pontos) : ''} required className="campo" />
            </Campo>
            <Campo rotulo="Bônus mensal promocional" dica="Todo mês, enquanto durar a promoção. Vazio se não houver.">
              <input type="text" inputMode="numeric" name="bonus" defaultValue={emEdicao?.bonus ? formatarPontos(emEdicao.bonus) : ''} className="campo" />
            </Campo>
            <Campo rotulo="Bônus mensal até" dica="Último mês da promoção (normalmente 12 meses). Vazio = sem prazo.">
              <input type="month" name="bonusAte" defaultValue={emEdicao?.bonusAte ? dataParaCampo(emEdicao.bonusAte).slice(0, 7) : ''} className="campo" />
            </Campo>
            <Campo rotulo="Bônus trimestral" dica="Por tempo de assinatura, de 3 em 3 meses. Vazio se não houver.">
              <input type="text" inputMode="numeric" name="bonusTrimestral" defaultValue={emEdicao?.bonusTrimestral ? formatarPontos(emEdicao.bonusTrimestral) : ''} className="campo" />
            </Campo>
            <Campo rotulo="Bônus trimestral cai em" dica="Escolha um dos meses; repete a cada 3.">
              <select name="mesBonusTrimestral" defaultValue={emEdicao?.mesBonusTrimestral ? ((emEdicao.mesBonusTrimestral - 1) % 3) + 1 : ''} className="campo">
                <option value="">—</option>
                {[1, 2, 3].map((m) => (
                  <option key={m} value={m}>{mesesTrimestrais(m)}</option>
                ))}
              </select>
            </Campo>
            <Campo rotulo="Mensalidade (R$)">
              <input type="text" inputMode="decimal" name="valor" defaultValue={emEdicao ? centavosParaCampo(emEdicao.valor) : ''} className="campo" />
            </Campo>
            <Campo rotulo="Forma de pagamento">
              <select name="formaPagamento" defaultValue={emEdicao?.formaPagamento ?? 'CARTAO'} className="campo">
                {Object.entries(FORMAS_PAGAMENTO).map(([v, t]) => (
                  <option key={v} value={v}>{t}</option>
                ))}
              </select>
            </Campo>
            <Campo rotulo="Cartão" dica="Só para pagamento com cartão.">
              <select name="cartaoId" defaultValue={emEdicao?.cartaoId ?? ''} className="campo">
                <option value="">—</option>
                {cartoes.map((c) => (
                  <option key={c.id} value={c.id}>{c.nome}</option>
                ))}
              </select>
            </Campo>
            <Campo rotulo="Observação" className="sm:col-span-2 lg:col-span-3">
              <input type="text" name="observacao" defaultValue={emEdicao?.observacao ?? ''} className="campo" />
            </Campo>
            <div className="flex items-end gap-3 sm:col-span-2 lg:col-span-4">
              <BotaoEnviar>{emEdicao ? 'Salvar alterações' : 'Cadastrar clube'}</BotaoEnviar>
              {emEdicao && (
                <Link href="/clubes" className="text-sm text-slate-600 hover:underline">
                  Cancelar
                </Link>
              )}
            </div>
          </Formulario>
        </Cartao>
      </div>

      <div className="mt-4">
        <Aviso>
          <strong>Como funciona:</strong> os lançamentos automáticos entram como <em>previstos</em> e já contam no saldo. Quando chegar o
          extrato, confirme aqui (&quot;Confirmar&quot;) ou marque a conta em <Link href="/conferencias" className="underline">Conferência de saldos</Link>:
          se o saldo do app bater, os previstos até aquela data são confirmados sozinhos. Se o extrato mostrar algo diferente, corrija ou
          exclua o lançamento no Extrato. Previstos há mais de 10 dias aparecem em Pendências.
        </Aviso>
      </div>
    </>
  )
}
