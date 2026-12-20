import 'server-only'
/**
 * Ferramentas da ligação com o Claude (protocolo MCP, servidor em
 * app/api/mcp/[chave]/route.ts).
 *
 * Leitura: cadastros, saldos, lançamentos, lotes, pendências e histórico.
 * Edição: criar, alterar e excluir entradas, saídas e transferências, sempre
 * pelas mesmas regras das telas (lib/lancamentos.ts) e registradas no
 * histórico como "Claude (assistente)".
 *
 * Valores em REAIS (número, ex.: 3080.5) e datas no formato AAAA-MM-DD. Pessoa,
 * programa e cartão podem ser informados pelo nome ou pelo id.
 */
import { revalidatePath } from 'next/cache'
import { db } from './db'
import { carregarCarteira, carregarNomes } from './dados'
import { listarPendencias } from './pendencias'
import { chavePosicao, rotuloTrimestre, type CustoMovimento } from './carteira'
import { centavosParaCampo, formatarReais, hoje, lerData } from './formatos'
import { auditar } from './audit'
import { ErroFormulario } from './form-dados'
import { mesesTrimestrais } from './clubes-regras'
import { CATEGORIAS_ENTRADA, FORMAS_PAGAMENTO, TIPOS_SAIDA } from './rotulos'
import { gravarEntrada, gravarSaida, gravarTransferencia, removerEntrada, removerSaida, removerTransferencia } from './lancamentos'
import { USUARIO_CLAUDE } from './ligacao-claude'
import { carregarConferencias, marcarConferida, situacaoConferencia, type Conferencia } from './conferencias'
import { clubesAutomaticosLigados, confirmarPrevistos, definirClubesAutomaticos, lancarClubesVencidos } from './clubes'

type Args = Record<string, unknown>
type Ferramenta = {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  edicao?: boolean
  executar: (args: Args) => Promise<unknown>
}

// ---------------------------------------------------------------- auxiliares

const reais = (centavos: number | null | undefined) => (centavos == null ? null : Math.round(centavos) / 100)
const dia = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)

function dadosConferencia(c: Conferencia | undefined, pontos: number) {
  return {
    conferidoEm: dia(c?.conferidoEm),
    saldoConferido: c?.saldoConferido ?? null,
    lancamentosDepoisDaConferencia: c?.lancamentosDepois ?? null,
    situacaoConferencia: situacaoConferencia(c, pontos),
  }
}
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const texto = (v: unknown) => (v === undefined || v === null ? undefined : String(v))

class ErroFerramenta extends Error {}

/** Acha um cadastro pelo id ou pelo nome (sem diferenciar maiúsculas e acentos). */
function achar<T extends { id: string; nome: string }>(lista: T[], valor: unknown, oQue: string): T {
  const v = String(valor ?? '').trim()
  const achado = lista.find((x) => x.id === v) ?? lista.find((x) => semAcento(x.nome) === semAcento(v))
  if (!achado) throw new ErroFerramenta(`${oQue} "${v}" não encontrado. Opções: ${lista.map((x) => x.nome).join(', ')}.`)
  return achado
}

/** Monta o FormData das telas a partir dos campos (os não informados ficam como estão). */
function formulario(campos: Record<string, string | null | undefined>): FormData {
  const f = new FormData()
  for (const [k, v] of Object.entries(campos)) if (v !== undefined && v !== null) f.set(k, v)
  return f
}

const campoReais = (v: unknown) => (v === undefined ? undefined : v === null ? '' : centavosParaCampo(Math.round(Number(v) * 100)))
const campoInteiro = (v: unknown) => (v === undefined ? undefined : v === null ? '' : String(Math.round(Number(v))))
const campoTexto = (v: unknown) => (v === undefined ? undefined : v === null ? '' : String(v))

function custoMovimento(c: CustoMovimento | undefined) {
  if (!c) return null
  return {
    custo: reais(c.custo),
    cmpMilheiro: reais(c.cmp),
    provisorio: c.provisorio,
    pontosSemLote: c.semLote,
    lotes: c.lotes.map((l) => ({
      loteDe: dia(l.data), trimestre: l.naMedia ? rotuloTrimestre(l.trimestre) : 'fora da média', pontos: l.pontos,
      cmpMilheiro: reais(l.cmp), custo: reais(l.custo),
    })),
  }
}

// ---------------------------------------------------------------- leitura

async function verLancamento(tipo: string, id: string) {
  const carteira = await carregarCarteira()
  if (tipo === 'entrada') {
    const e = await db.entrada.findUnique({ where: { id }, include: { titular: true, programa: true, cartao: true } })
    if (!e) throw new ErroFerramenta('Entrada não encontrada.')
    return {
      tipo, id: e.id, data: dia(e.data), pessoa: e.titular.nome, programa: e.programa.nome, categoria: e.categoria,
      pontos: e.pontos, valor: reais(e.valor), formaPagamento: e.formaPagamento, parcelas: e.parcelas,
      cartao: e.cartao?.nome ?? null, observacao: e.observacao, previsto: e.previsto, lancadoPor: e.criadoPor, lancadoEm: e.criadoEm,
      custoNoLote: reais(carteira.lotes.get(chavePosicao(e.titularId, e.programaId))?.find((l) => l.id === e.id)?.custo),
    }
  }
  if (tipo === 'saida') {
    const s = await db.saida.findUnique({ where: { id }, include: { titular: true, programa: true } })
    if (!s) throw new ErroFerramenta('Saída não encontrada.')
    const c = carteira.custoSaidas.get(s.id)
    return {
      tipo, id: s.id, data: dia(s.data), pessoa: s.titular.nome, programa: s.programa.nome, tipoSaida: s.tipo, pontos: s.pontos,
      valorVenda: reais(s.valorVenda), taxaEmbarque: reais(s.taxaEmbarque), formaRecebimento: s.formaRecebimento,
      parcelas: s.parcelas, dataRecebimento: dia(s.dataRecebimento), cliente: s.cliente, fornecedor: s.fornecedor,
      localizador: s.localizador, origem: s.origem, destino: s.destino, dataIda: dia(s.dataIda), dataVolta: dia(s.dataVolta),
      passageiros: s.passageiros, observacao: s.observacao, lancadoPor: s.criadoPor, lancadoEm: s.criadoEm,
      custoDosPontos: custoMovimento(c),
      lucro: s.tipo === 'VENDA' ? reais(s.valorVenda - s.taxaEmbarque - (c?.custo ?? 0)) : null,
    }
  }
  if (tipo === 'transferencia') {
    const t = await db.transferencia.findUnique({
      where: { id },
      include: { titular: true, titularDestino: true, origem: true, destino: true },
    })
    if (!t) throw new ErroFerramenta('Transferência não encontrada.')
    return {
      tipo, id: t.id, data: dia(t.data), pessoa: t.titular.nome, pessoaDestino: t.titularDestino?.nome ?? t.titular.nome,
      origem: t.origem.nome, destino: t.destino.nome,
      pontos: t.pontos, bonusPercentual: t.bonusPercentual, pontosDestino: t.pontosDestino, imediata: !!t.compraId,
      compraId: t.compraId, observacao: t.observacao, lancadoPor: t.criadoPor, lancadoEm: t.criadoEm,
      custoLevado: custoMovimento(carteira.custoTransferencias.get(t.id)),
    }
  }
  throw new ErroFerramenta('tipo deve ser "entrada", "saida" ou "transferencia".')
}

async function listarLancamentos(args: Args) {
  const [nomes, carteira, entradas, saidas, transferencias] = await Promise.all([
    carregarNomes(),
    carregarCarteira(),
    db.entrada.findMany({ include: { cartao: true } }),
    db.saida.findMany(),
    db.transferencia.findMany(),
  ])
  const pessoa = args.pessoa ? achar(nomes.titulares, args.pessoa, 'Pessoa') : null
  const programa = args.programa ? achar(nomes.programas, args.programa, 'Programa') : null
  const desde = texto(args.desde)
  const ate = texto(args.ate)
  const tipo = texto(args.tipo)
  const busca = args.busca ? semAcento(String(args.busca)) : null
  const limite = Math.min(Math.max(Number(args.limite) || 300, 1), 2000)
  const ent = new Map(entradas.map((e) => [e.id, e]))
  const sai = new Map(saidas.map((s) => [s.id, s]))
  const tra = new Map(transferencias.map((t) => [t.id, t]))

  const linhas: Record<string, unknown>[] = []
  for (const [chave, extrato] of carteira.extratos) {
    const [titularId, programaId] = chave.split('|')
    if ((pessoa && pessoa.id !== titularId) || (programa && programa.id !== programaId)) continue
    for (const l of extrato) {
      const data = dia(l.data)!
      if ((desde && data < desde) || (ate && data > ate)) continue
      const base = {
        id: l.id, data, pessoa: nomes.titular.get(titularId)?.nome, programa: nomes.programa.get(programaId)?.nome,
        pontos: l.pontos, custo: reais(l.custo), saldoDepois: l.saldo, cmpDepois: reais(l.cmp),
      }
      let linha: Record<string, unknown>
      if (l.tipo === 'ENTRADA') {
        if (tipo && tipo !== 'entrada') continue
        const e = ent.get(l.id)
        linha = {
          ...base, tipo: 'entrada', categoria: e?.categoria, valor: reais(e?.valor), formaPagamento: e?.formaPagamento,
          parcelas: e?.parcelas, cartao: e?.cartao?.nome ?? null, observacao: e?.observacao, previsto: e?.previsto || undefined, lancadoPor: e?.criadoPor,
        }
      } else if (l.tipo === 'SAIDA') {
        if (tipo && tipo !== 'saida') continue
        const s = sai.get(l.id)
        const c = carteira.custoSaidas.get(l.id)
        linha = {
          ...base, tipo: 'saida', tipoSaida: s?.tipo, valorVenda: reais(s?.valorVenda), taxaEmbarque: reais(s?.taxaEmbarque),
          cliente: s?.cliente, localizador: s?.localizador, observacao: s?.observacao, lancadoPor: s?.criadoPor,
          provisorio: c?.provisorio ?? false, pontosSemLote: c?.semLote || undefined,
        }
      } else {
        if (tipo && tipo !== 'transferencia') continue
        const t = tra.get(l.id)
        const enviada = l.tipo === 'TRANSFERENCIA_ENVIADA'
        linha = {
          ...base, tipo: enviada ? 'transferencia_enviada' : 'transferencia_recebida',
          outroPrograma: nomes.programa.get((enviada ? t?.destinoId : t?.origemId) ?? '')?.nome,
          bonusPercentual: t?.bonusPercentual, imediata: !!t?.compraId, observacao: t?.observacao, lancadoPor: t?.criadoPor,
          pontosSemLote: enviada ? carteira.custoTransferencias.get(l.id)?.semLote || undefined : undefined,
        }
      }
      if (busca && !semAcento(JSON.stringify(linha)).includes(busca)) continue
      linhas.push(linha)
    }
  }
  return {
    total: linhas.length,
    mostrando: Math.min(linhas.length, limite),
    aviso: linhas.length > limite ? `Mostrando só os ${limite} primeiros: use filtros ou aumente "limite".` : undefined,
    lancamentos: linhas.slice(0, limite),
  }
}

// ---------------------------------------------------------------- edição

async function salvarEntrada(args: Args) {
  const nomes = await carregarNomes()
  const id = texto(args.id) ?? null
  const atual = id ? await db.entrada.findUnique({ where: { id }, include: { cartao: true } }) : null
  if (id && !atual) throw new ErroFerramenta('Entrada não encontrada.')
  const cartoes = await db.cartao.findMany()
  const dados = formulario({
    data: texto(args.data) ?? dia(atual?.data),
    titularId: args.pessoa !== undefined ? achar(nomes.titulares, args.pessoa, 'Pessoa').id : atual?.titularId,
    programaId: args.programa !== undefined ? achar(nomes.programas, args.programa, 'Programa').id : atual?.programaId,
    categoria: texto(args.categoria) ?? atual?.categoria,
    pontos: campoInteiro(args.pontos) ?? (atual ? String(atual.pontos) : undefined),
    valor: campoReais(args.valor) ?? (atual ? centavosParaCampo(atual.valor) : undefined),
    formaPagamento: texto(args.formaPagamento) ?? atual?.formaPagamento ?? 'SEM_DESEMBOLSO',
    parcelas: campoInteiro(args.parcelas) ?? (atual ? String(atual.parcelas) : undefined),
    cartaoId: args.cartao !== undefined ? (args.cartao ? achar(cartoes, args.cartao, 'Cartão').id : '') : atual?.cartaoId,
    observacao: campoTexto(args.observacao) ?? atual?.observacao,
  })
  const r = await gravarEntrada(USUARIO_CLAUDE, id, dados)
  if ('erro' in r) throw new ErroFerramenta(r.erro)
  return verLancamento('entrada', r.id)
}

async function salvarSaida(args: Args) {
  const nomes = await carregarNomes()
  const id = texto(args.id) ?? null
  const atual = id ? await db.saida.findUnique({ where: { id } }) : null
  if (id && !atual) throw new ErroFerramenta('Saída não encontrada.')
  const dados = formulario({
    data: texto(args.data) ?? dia(atual?.data),
    titularId: args.pessoa !== undefined ? achar(nomes.titulares, args.pessoa, 'Pessoa').id : atual?.titularId,
    programaId: args.programa !== undefined ? achar(nomes.programas, args.programa, 'Programa').id : atual?.programaId,
    tipo: texto(args.tipo) ?? atual?.tipo,
    pontos: campoInteiro(args.pontos) ?? (atual ? String(atual.pontos) : undefined),
    valorVenda: campoReais(args.valorVenda) ?? (atual ? centavosParaCampo(atual.valorVenda) : undefined),
    taxaEmbarque: campoReais(args.taxaEmbarque) ?? (atual ? centavosParaCampo(atual.taxaEmbarque) : undefined),
    formaRecebimento: texto(args.formaRecebimento) ?? atual?.formaRecebimento ?? 'PIX',
    parcelas: campoInteiro(args.parcelas) ?? (atual ? String(atual.parcelas) : undefined),
    dataRecebimento: args.dataRecebimento !== undefined ? campoTexto(args.dataRecebimento) : dia(atual?.dataRecebimento),
    cliente: campoTexto(args.cliente) ?? atual?.cliente,
    fornecedor: campoTexto(args.fornecedor) ?? atual?.fornecedor,
    localizador: campoTexto(args.localizador) ?? atual?.localizador,
    origem: campoTexto(args.origem) ?? atual?.origem,
    destino: campoTexto(args.destino) ?? atual?.destino,
    dataIda: args.dataIda !== undefined ? campoTexto(args.dataIda) : dia(atual?.dataIda),
    dataVolta: args.dataVolta !== undefined ? campoTexto(args.dataVolta) : dia(atual?.dataVolta),
    passageiros: campoInteiro(args.passageiros) ?? (atual?.passageiros ? String(atual.passageiros) : undefined),
    observacao: campoTexto(args.observacao) ?? atual?.observacao,
  })
  const r = await gravarSaida(USUARIO_CLAUDE, id, dados)
  if ('erro' in r) throw new ErroFerramenta(r.erro)
  return verLancamento('saida', r.id)
}

async function salvarTransferencia(args: Args) {
  const nomes = await carregarNomes()
  const id = texto(args.id) ?? null
  const atual = id ? await db.transferencia.findUnique({ where: { id } }) : null
  if (id && !atual) throw new ErroFerramenta('Transferência não encontrada.')
  // Ao mudar pontos ou bônus sem informar o que chegou, o sistema recalcula a chegada.
  const recalcular = args.pontosDestino === undefined && (args.pontos !== undefined || args.bonusPercentual !== undefined)
  const dados = formulario({
    data: texto(args.data) ?? dia(atual?.data),
    titularId: args.pessoa !== undefined ? achar(nomes.titulares, args.pessoa, 'Pessoa').id : atual?.titularId,
    titularDestinoId:
      args.pessoaDestino !== undefined
        ? args.pessoaDestino ? achar(nomes.titulares, args.pessoaDestino, 'Pessoa que recebe').id : undefined
        : atual?.titularDestinoId ?? undefined,
    origemId: args.origem !== undefined ? achar(nomes.programas, args.origem, 'Programa de origem').id : atual?.origemId,
    destinoId: args.destino !== undefined ? achar(nomes.programas, args.destino, 'Programa de destino').id : atual?.destinoId,
    pontos: campoInteiro(args.pontos) ?? (atual ? String(atual.pontos) : undefined),
    bonusPercentual:
      args.bonusPercentual !== undefined ? String(args.bonusPercentual).replace('.', ',') : atual ? String(atual.bonusPercentual).replace('.', ',') : undefined,
    pontosDestino: campoInteiro(args.pontosDestino) ?? (atual && !recalcular ? String(atual.pontosDestino) : undefined),
    imediata: (args.imediata !== undefined ? !!args.imediata : !!atual?.compraId) ? 'sim' : undefined,
    observacao: campoTexto(args.observacao) ?? atual?.observacao,
  })
  const r = await gravarTransferencia(USUARIO_CLAUDE, id, dados)
  if ('erro' in r) throw new ErroFerramenta(r.erro)
  return verLancamento('transferencia', r.id)
}

async function excluirLancamento(args: Args) {
  const tipo = texto(args.tipo)
  const id = texto(args.id) ?? ''
  const antes = await verLancamento(tipo ?? '', id)
  const r =
    tipo === 'entrada'
      ? await removerEntrada(USUARIO_CLAUDE, id)
      : tipo === 'saida'
        ? await removerSaida(USUARIO_CLAUDE, id)
        : await removerTransferencia(USUARIO_CLAUDE, id)
  if ('erro' in r) throw new ErroFerramenta(r.erro)
  return { excluido: antes, comoDesfazer: 'No Trip: Histórico → botão "Relançar" desta exclusão.' }
}

// ---------------------------------------------------------------- catálogo

const PESSOA = { type: 'string', description: 'Nome ou id da pessoa (titular/CPF).' }
const PROGRAMA = { type: 'string', description: 'Nome ou id do programa.' }
const DATA = { type: 'string', description: 'Data no formato AAAA-MM-DD.' }
const ID_OPCIONAL = { type: 'string', description: 'Id do lançamento para alterar. Sem id, cria um novo. Ao alterar, só os campos informados mudam.' }

export const FERRAMENTAS: Ferramenta[] = [
  {
    name: 'ver_cadastros',
    description: 'Pessoas, programas (com o custo atribuído padrão de parceiros), cartões e os códigos aceitos de categoria, forma de pagamento e tipo de saída.',
    inputSchema: { type: 'object', properties: {} },
    executar: async () => {
      const [nomes, cartoes] = await Promise.all([carregarNomes(), db.cartao.findMany({ orderBy: { nome: 'asc' } })])
      return {
        pessoas: nomes.titulares.map((t) => ({ id: t.id, nome: t.nome })),
        programas: nomes.programas.map((p) => ({
          id: p.id, nome: p.nome, precoMercadoMilheiro: reais(p.valorMilheiro), custoParceiroMilheiro: reais(p.custoParceiroMilheiro),
        })),
        cartoes: cartoes.map((c) => ({ id: c.id, nome: c.nome, final: c.final, ativo: c.ativo })),
        categoriasEntrada: CATEGORIAS_ENTRADA,
        formasPagamento: FORMAS_PAGAMENTO,
        tiposSaida: TIPOS_SAIDA,
        metodoDeCusto: 'Custo médio por trimestre (tudo o que entra no trimestre tem a média do trimestre inteiro), com PEPS entre trimestres. Saldo inicial e ajustes ficam fora da média.',
      }
    },
  },
  {
    name: 'ver_saldos',
    description:
      'Saldo de pontos, custo total e CMP (custo por milheiro, em reais) de cada pessoa em cada programa, o valor de mercado ' +
      '(pontosNoEstoque × preço de venda do milheiro cadastrado no programa) e a última conferência com o app do programa: ' +
      'pontosNoEstoque é zero enquanto a conta nunca foi conferida (NUNCA_CONFERIDA), para não inflar o estoque; ' +
      'conferidoEm (AAAA-MM-DD), saldoConferido, lancamentosDepoisDaConferencia e situacaoConferencia ' +
      '(EM_DIA = saldo bate e nada foi lançado depois; MUDOU_DEPOIS = há lançamentos posteriores; ' +
      'DIFERENTE = saldo do Trip não bate com o conferido; NUNCA_CONFERIDA).',
    inputSchema: { type: 'object', properties: { pessoa: PESSOA, programa: PROGRAMA } },
    executar: async (args) => {
      const [nomes, carteira, conferencias] = await Promise.all([carregarNomes(), carregarCarteira(), carregarConferencias()])
      const pessoa = args.pessoa ? achar(nomes.titulares, args.pessoa, 'Pessoa') : null
      const programa = args.programa ? achar(nomes.programas, args.programa, 'Programa') : null
      return [...carteira.posicoes.values()]
        .filter((p) => (!pessoa || p.titularId === pessoa.id) && (!programa || p.programaId === programa.id))
        .map((p) => {
          const preco = nomes.programa.get(p.programaId)?.valorMilheiro ?? null
          const conferida = conferencias.has(chavePosicao(p.titularId, p.programaId))
          const noEstoque = conferida ? Math.max(p.pontos, 0) : 0
          return {
            pessoa: nomes.titular.get(p.titularId)?.nome, programa: nomes.programa.get(p.programaId)?.nome, pontos: p.pontos,
            custo: reais(p.custo), cmpMilheiro: reais(p.cmp), precoMercadoMilheiro: reais(preco),
            pontosNoEstoque: noEstoque,
            valorMercado: preco !== null && noEstoque > 0 ? reais((noEstoque * preco) / 1000) : null,
            ficouNegativoEm: dia(p.ficouNegativoEm),
            ...dadosConferencia(conferencias.get(chavePosicao(p.titularId, p.programaId)), p.pontos),
          }
        })
        .sort((a, b) => `${a.pessoa}${a.programa}`.localeCompare(`${b.pessoa}${b.programa}`))
    },
  },
  {
    name: 'listar_lancamentos',
    description:
      'Lançamentos na ordem do extrato de cada pessoa/programa, com custo, saldo e CMP depois de cada um. ' +
      'Filtros opcionais; "busca" procura em qualquer campo (observação, cliente...).',
    inputSchema: {
      type: 'object',
      properties: {
        pessoa: PESSOA, programa: PROGRAMA, desde: DATA, ate: DATA,
        tipo: { type: 'string', enum: ['entrada', 'saida', 'transferencia'] },
        busca: { type: 'string' },
        limite: { type: 'number', description: 'Máximo de linhas (padrão 300, até 2000).' },
      },
    },
    executar: listarLancamentos,
  },
  {
    name: 'ver_lancamento',
    description: 'Todos os campos de um lançamento e, em saídas e transferências, de quais lotes saíram os pontos e o custo.',
    inputSchema: {
      type: 'object',
      properties: { tipo: { type: 'string', enum: ['entrada', 'saida', 'transferencia'] }, id: { type: 'string' } },
      required: ['tipo', 'id'],
    },
    executar: (args) => verLancamento(String(args.tipo), String(args.id)),
  },
  {
    name: 'ver_lotes',
    description: 'Lotes de pontos de uma pessoa num programa (trimestre, custo próprio, CMP médio do trimestre, pontos restantes).',
    inputSchema: {
      type: 'object',
      properties: { pessoa: PESSOA, programa: PROGRAMA, incluirEsgotados: { type: 'boolean' } },
      required: ['pessoa', 'programa'],
    },
    executar: async (args) => {
      const [nomes, carteira] = await Promise.all([carregarNomes(), carregarCarteira()])
      const t = achar(nomes.titulares, args.pessoa, 'Pessoa')
      const p = achar(nomes.programas, args.programa, 'Programa')
      return (carteira.lotes.get(chavePosicao(t.id, p.id)) ?? [])
        .filter((l) => args.incluirEsgotados || l.restantes > 0)
        .map((l) => ({
          id: l.id, origem: l.origem, data: dia(l.data), trimestre: l.naMedia ? rotuloTrimestre(l.trimestre) : 'fora da média',
          pontos: l.pontos, restantes: l.restantes, custoProprio: reais(l.custoProprio), cmpMilheiro: reais(l.cmp),
        }))
    },
  },
  {
    name: 'listar_pendencias',
    description: 'Problemas que o sistema aponta: saldos negativos, vendas sem valor, transferências que saíram sem saldo na origem.',
    inputSchema: { type: 'object', properties: {} },
    executar: async () => listarPendencias(),
  },
  {
    name: 'ver_historico',
    description: 'Últimos registros do histórico (quem lançou, alterou ou excluiu o quê).',
    inputSchema: { type: 'object', properties: { busca: { type: 'string' }, limite: { type: 'number', description: 'Padrão 50, até 500.' } } },
    executar: async (args) => {
      const registros = await db.auditoria.findMany({
        where: args.busca ? { resumo: { contains: String(args.busca), mode: 'insensitive' } } : {},
        orderBy: { criadoEm: 'desc' },
        take: Math.min(Math.max(Number(args.limite) || 50, 1), 500),
      })
      return registros.map((r) => ({ quando: r.criadoEm, quem: r.usuarioNome, acao: r.acao, entidade: r.entidade, entidadeId: r.entidadeId, resumo: r.resumo }))
    },
  },
  {
    name: 'salvar_entrada',
    edicao: true,
    description:
      'Cria ou altera uma entrada de pontos. Categorias: COMPRA, ACUMULO (cartão/voo, custo zero), PARCEIRO (custo atribuído), BONUS, SALDO_INICIAL, AJUSTE. ' +
      'Valor pago em reais; com valor > 0 (exceto PARCEIRO) informe formaPagamento (PIX, CARTAO, BOLETO, DINHEIRO, OUTRO).',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID_OPCIONAL, data: DATA, pessoa: PESSOA, programa: PROGRAMA,
        categoria: { type: 'string', enum: Object.keys(CATEGORIAS_ENTRADA) },
        pontos: { type: 'number' }, valor: { type: 'number', description: 'Reais.' },
        formaPagamento: { type: 'string', enum: Object.keys(FORMAS_PAGAMENTO) },
        parcelas: { type: 'number' }, cartao: { type: 'string', description: 'Nome ou id do cartão (pagamento CARTAO).' },
        observacao: { type: 'string' },
      },
    },
    executar: salvarEntrada,
  },
  {
    name: 'salvar_saida',
    edicao: true,
    description: 'Cria ou altera uma emissão/venda (tipos VENDA, USO_PESSOAL, OUTRO). Valores em reais.',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID_OPCIONAL, data: DATA, pessoa: PESSOA, programa: PROGRAMA,
        tipo: { type: 'string', enum: Object.keys(TIPOS_SAIDA) },
        pontos: { type: 'number' }, valorVenda: { type: 'number' }, taxaEmbarque: { type: 'number' },
        formaRecebimento: { type: 'string', enum: Object.keys(FORMAS_PAGAMENTO).filter((f) => f !== 'SEM_DESEMBOLSO') },
        parcelas: { type: 'number' }, dataRecebimento: DATA, cliente: { type: 'string' }, fornecedor: { type: 'string' },
        localizador: { type: 'string' }, origem: { type: 'string' }, destino: { type: 'string' }, dataIda: DATA, dataVolta: DATA,
        passageiros: { type: 'number' }, observacao: { type: 'string' },
      },
    },
    executar: salvarSaida,
  },
  {
    name: 'salvar_transferencia',
    edicao: true,
    description:
      'Cria ou altera uma transferência entre programas. pessoa é quem envia; pessoaDestino, quem recebe quando é outro CPF ' +
      '(ex.: conta família; vazio = a mesma pessoa). Sem pontosDestino, o sistema calcula pelos pontos e pelo bônus. ' +
      'imediata=true liga à compra de pontos feita na hora na origem.',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID_OPCIONAL, data: DATA, pessoa: PESSOA,
        pessoaDestino: { type: 'string', description: 'Quem recebe, se for outra pessoa (nome ou id). Texto vazio volta para a mesma pessoa.' },
        origem: { type: 'string', description: 'Programa de origem (nome ou id).' },
        destino: { type: 'string', description: 'Programa de destino (nome ou id).' },
        pontos: { type: 'number' }, bonusPercentual: { type: 'number' }, pontosDestino: { type: 'number' },
        imediata: { type: 'boolean' }, observacao: { type: 'string' },
      },
    },
    executar: salvarTransferencia,
  },
  {
    name: 'definir_preco_mercado',
    edicao: true,
    description:
      'Define o preço de venda (valor de mercado) do milheiro de um programa, em reais. Usado para calcular quanto vale o saldo. ' +
      'precoMilheiro null apaga o preço.',
    inputSchema: {
      type: 'object',
      properties: { programa: PROGRAMA, precoMilheiro: { type: ['number', 'null'], description: 'Reais por 1.000 pontos, ex.: 16.5' } },
      required: ['programa', 'precoMilheiro'],
    },
    executar: async (args) => {
      const nomes = await carregarNomes()
      const p = achar(nomes.programas, args.programa, 'Programa')
      const v = args.precoMilheiro === null ? null : Number(args.precoMilheiro)
      if (v !== null && (!Number.isFinite(v) || v < 0 || v > 1000)) throw new ErroFerramenta('Preço do milheiro inválido.')
      const centavos = v === null ? null : Math.round(v * 100)
      await db.programa.update({ where: { id: p.id }, data: { valorMilheiro: centavos } })
      await auditar({
        usuario: USUARIO_CLAUDE,
        acao: 'ALTERAR',
        entidade: 'Programa',
        entidadeId: p.id,
        resumo:
          `Alterou o preço de mercado do milheiro de ${p.nome}: ` +
          `${p.valorMilheiro !== null ? formatarReais(p.valorMilheiro) : 'sem preço'} → ${centavos !== null ? formatarReais(centavos) : 'sem preço'}`,
      })
      return { programa: p.nome, precoMercadoMilheiro: reais(centavos) }
    },
  },
  {
    name: 'salvar_cartao',
    edicao: true,
    description:
      'Cadastra ou altera um cartão de crédito (usado nos lançamentos e clubes). Sem id, cria. final = últimos dígitos ' +
      '(ou vazio se não souber); ativo=false desativa. Ao alterar, só os campos informados mudam.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        nome: { type: 'string' },
        final: { type: ['string', 'null'] },
        ativo: { type: 'boolean' },
      },
    },
    executar: async (args) => {
      const atual = args.id ? await db.cartao.findUnique({ where: { id: String(args.id) } }) : null
      if (args.id && !atual) throw new ErroFerramenta('Cartão não encontrado.')
      const nome = args.nome !== undefined ? String(args.nome).trim() : atual?.nome
      if (!nome) throw new ErroFerramenta('Informe o nome do cartão.')
      const repetido = await db.cartao.findFirst({ where: { nome: { equals: nome, mode: 'insensitive' }, NOT: atual ? { id: atual.id } : undefined } })
      if (repetido) throw new ErroFerramenta(`Já existe um cartão chamado "${repetido.nome}".`)
      const dados = {
        nome,
        final: args.final !== undefined ? (args.final ? String(args.final).trim() : null) : (atual?.final ?? null),
        ativo: args.ativo !== undefined ? Boolean(args.ativo) : (atual?.ativo ?? true),
      }
      const salvo = atual ? await db.cartao.update({ where: { id: atual.id }, data: dados }) : await db.cartao.create({ data: dados })
      await auditar({
        usuario: USUARIO_CLAUDE,
        acao: atual ? 'ALTERAR' : 'CRIAR',
        entidade: 'Cartao',
        entidadeId: salvo.id,
        resumo: `${atual ? 'Alterou' : 'Cadastrou'} o cartão ${salvo.nome}${salvo.final ? ` (final ${salvo.final})` : ''}${salvo.ativo ? '' : ' (inativo)'}`,
      })
      return { id: salvo.id, nome: salvo.nome, final: salvo.final, ativo: salvo.ativo }
    },
  },
  {
    name: 'marcar_conferida',
    edicao: true,
    description:
      'Marca o saldo de uma pessoa num programa como conferido com o app do programa, na data informada (padrão: hoje). ' +
      'saldo é o número que o app mostrava. Substitui a conferência anterior dessa conta. ' +
      'Devolve a situação: se o saldo do Trip não bater, a marcação é gravada mesmo assim, com situação DIFERENTE.',
    inputSchema: {
      type: 'object',
      properties: {
        pessoa: PESSOA, programa: PROGRAMA, data: DATA,
        saldo: { type: 'number', description: 'Saldo mostrado no app do programa.' },
        observacao: { type: 'string' },
      },
      required: ['pessoa', 'programa', 'saldo'],
    },
    executar: async (args) => {
      const nomes = await carregarNomes()
      const titular = achar(nomes.titulares, args.pessoa, 'Pessoa')
      const programa = achar(nomes.programas, args.programa, 'Programa')
      const data = args.data ? lerData(args.data) : hoje()
      if (!data) throw new ErroFerramenta('Data inválida (use AAAA-MM-DD).')
      if (data.getTime() > hoje().getTime()) throw new ErroFerramenta('A data da conferência não pode ser no futuro.')
      const saldo = Number(args.saldo)
      if (!Number.isInteger(saldo)) throw new ErroFerramenta('Saldo inválido (número inteiro de pontos).')
      const { confirmados } = await marcarConferida({
        usuario: USUARIO_CLAUDE, titular, programa, conferidoEm: data, saldo,
        observacao: typeof args.observacao === 'string' ? args.observacao : null,
      })
      const [carteira, conferencias] = await Promise.all([carregarCarteira(), carregarConferencias()])
      const k = chavePosicao(titular.id, programa.id)
      const pontos = carteira.posicoes.get(k)?.pontos ?? 0
      return {
        pessoa: titular.nome, programa: programa.nome, saldoTrip: pontos, ...dadosConferencia(conferencias.get(k), pontos),
        clubesConfirmados: confirmados,
      }
    },
  },
  {
    name: 'ver_clubes',
    description:
      'Clubes (assinaturas mensais) cadastrados: todo mês, no dia do clube, o Trip lança sozinho os pontos (compra com o valor ' +
      'da mensalidade) e o bônus como entradas "previstas", que ficam aguardando o extrato. Mostra também se o lançamento ' +
      'automático está ligado e as entradas ainda previstas.',
    inputSchema: { type: 'object', properties: {} },
    executar: async () => {
      const [ligado, clubes, previstas] = await Promise.all([
        clubesAutomaticosLigados(),
        db.clube.findMany({ include: { titular: true, programa: true, cartao: true }, orderBy: { criadoEm: 'asc' } }),
        db.entrada.findMany({ where: { previsto: true }, include: { titular: true, programa: true }, orderBy: { data: 'asc' } }),
      ])
      return {
        lancamentoAutomaticoLigado: ligado,
        clubes: clubes.map((c) => ({
          id: c.id, pessoa: c.titular.nome, programa: c.programa.nome, dia: c.dia, pontos: c.pontos, bonusMensal: c.bonus,
          bonusMensalAte: c.bonusAte ? (dia(c.bonusAte) ?? "").slice(0, 7) : null, bonusTrimestral: c.bonusTrimestral,
          mesesBonusTrimestral: mesesTrimestrais(c.mesBonusTrimestral) || null,
          valor: reais(c.valor), formaPagamento: c.formaPagamento, cartao: c.cartao?.nome ?? null, inicio: dia(c.inicio),
          ativo: c.ativo, observacao: c.observacao,
        })),
        entradasPrevistas: previstas.map((e) => ({
          id: e.id, data: dia(e.data), pessoa: e.titular.nome, programa: e.programa.nome, categoria: e.categoria, pontos: e.pontos,
        })),
      }
    },
  },
  {
    name: 'salvar_clube',
    edicao: true,
    description:
      'Cria ou altera um clube (assinatura mensal). Sem id, cria. dia = dia do mês em que os pontos caem; pontos = pontos do ' +
      'clube; bonus = bônus mensal promocional (0 se não houver); bonusAte = último mês do bônus mensal (AAAA-MM-DD, ' +
      'normalmente 12 meses depois da adesão; vazio = sem prazo); bonusTrimestral = bônus por tempo de assinatura, creditado de 3 ' +
      'em 3 meses; mesBonusTrimestral = um dos meses (1 a 12) em que ele cai. Os dois bônus saem num só lançamento; valor = mensalidade em reais; inicio = primeiro mês a lançar ' +
      '(AAAA-MM-DD; os meses anteriores não são lançados). ativo=false desliga o clube. Ao alterar, só os campos informados mudam.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' }, pessoa: PESSOA, programa: PROGRAMA,
        dia: { type: 'number' }, pontos: { type: 'number' }, bonus: { type: 'number' },
        bonusAte: { type: ['string', 'null'], description: 'Data no formato AAAA-MM-DD; null = sem prazo.' },
        bonusTrimestral: { type: 'number' }, mesBonusTrimestral: { type: ['number', 'null'] },
        valor: { type: 'number', description: 'Mensalidade em reais.' },
        formaPagamento: { type: 'string', enum: ['PIX', 'CARTAO', 'BOLETO', 'DINHEIRO', 'OUTRO', 'SEM_DESEMBOLSO'] },
        cartao: { type: 'string', description: 'Nome ou id do cartão.' },
        inicio: DATA, ativo: { type: 'boolean' }, observacao: { type: 'string' },
      },
    },
    executar: async (args) => {
      const [nomes, cartoes] = await Promise.all([carregarNomes(), db.cartao.findMany()])
      const atual = args.id ? await db.clube.findUnique({ where: { id: String(args.id) } }) : null
      if (args.id && !atual) throw new ErroFerramenta('Clube não encontrado.')
      const titularId = args.pessoa !== undefined ? achar(nomes.titulares, args.pessoa, 'Pessoa').id : atual?.titularId
      const programaId = args.programa !== undefined ? achar(nomes.programas, args.programa, 'Programa').id : atual?.programaId
      const diaClube = args.dia !== undefined ? Number(args.dia) : atual?.dia
      const pontos = args.pontos !== undefined ? Number(args.pontos) : atual?.pontos
      const bonus = args.bonus !== undefined ? Number(args.bonus) : (atual?.bonus ?? 0)
      const valor = args.valor !== undefined ? Math.round(Number(args.valor) * 100) : (atual?.valor ?? 0)
      const inicio = args.inicio !== undefined ? lerData(args.inicio) : (atual?.inicio ?? hoje())
      if (!titularId || !programaId) throw new ErroFerramenta('Informe pessoa e programa.')
      if (!diaClube || !Number.isInteger(diaClube) || diaClube < 1 || diaClube > 31) throw new ErroFerramenta('Dia inválido (1 a 31).')
      if (!pontos || !Number.isInteger(pontos) || pontos <= 0) throw new ErroFerramenta('Pontos inválidos.')
      if (!Number.isInteger(bonus) || bonus < 0) throw new ErroFerramenta('Bônus inválido.')
      const bonusAte =
        args.bonusAte !== undefined ? (args.bonusAte ? lerData(args.bonusAte) : null) : (atual?.bonusAte ?? null)
      if (args.bonusAte && !bonusAte) throw new ErroFerramenta('bonusAte inválido (AAAA-MM-DD).')
      const bonusTrimestral = args.bonusTrimestral !== undefined ? Number(args.bonusTrimestral) : (atual?.bonusTrimestral ?? 0)
      if (!Number.isInteger(bonusTrimestral) || bonusTrimestral < 0) throw new ErroFerramenta('Bônus trimestral inválido.')
      const mesBonusTrimestral =
        args.mesBonusTrimestral !== undefined
          ? args.mesBonusTrimestral === null ? null : Number(args.mesBonusTrimestral)
          : (atual?.mesBonusTrimestral ?? null)
      if (mesBonusTrimestral !== null && (!Number.isInteger(mesBonusTrimestral) || mesBonusTrimestral < 1 || mesBonusTrimestral > 12))
        throw new ErroFerramenta('mesBonusTrimestral deve ser de 1 a 12.')
      if (bonusTrimestral > 0 && !mesBonusTrimestral) throw new ErroFerramenta('Informe mesBonusTrimestral (1 a 12).')
      if (!Number.isFinite(valor) || valor < 0) throw new ErroFerramenta('Valor inválido.')
      if (!inicio) throw new ErroFerramenta('Data de início inválida (AAAA-MM-DD).')
      const formaPagamento = (args.formaPagamento as string | undefined) ?? atual?.formaPagamento ?? 'CARTAO'
      if (!['PIX', 'CARTAO', 'BOLETO', 'DINHEIRO', 'OUTRO', 'SEM_DESEMBOLSO'].includes(formaPagamento))
        throw new ErroFerramenta('Forma de pagamento inválida.')
      const cartaoId =
        args.cartao !== undefined ? (args.cartao ? achar(cartoes, args.cartao, 'Cartão').id : null) : (atual?.cartaoId ?? null)
      const dados = {
        titularId, programaId, dia: diaClube, pontos, bonus, bonusAte, bonusTrimestral, mesBonusTrimestral, valor,
        formaPagamento: formaPagamento as 'PIX' | 'CARTAO' | 'BOLETO' | 'DINHEIRO' | 'OUTRO' | 'SEM_DESEMBOLSO',
        cartaoId, inicio,
        ativo: args.ativo !== undefined ? Boolean(args.ativo) : (atual?.ativo ?? true),
        observacao: args.observacao !== undefined ? String(args.observacao) || null : (atual?.observacao ?? null),
      }
      const salvo = atual ? await db.clube.update({ where: { id: atual.id }, data: dados }) : await db.clube.create({ data: dados })
      const nomeConta = `${nomes.titular.get(titularId)?.nome} · ${nomes.programa.get(programaId)?.nome}`
      await auditar({
        usuario: USUARIO_CLAUDE, acao: atual ? 'ALTERAR' : 'CRIAR', entidade: 'Clube', entidadeId: salvo.id,
        resumo:
          `${atual ? 'Alterou' : 'Cadastrou'} o clube de ${nomeConta}: dia ${salvo.dia}, ${salvo.pontos} pontos + ${salvo.bonus} de bônus mensal + ${salvo.bonusTrimestral} trimestral, ` +
          `${formatarReais(salvo.valor)}${salvo.ativo ? '' : ' (desligado)'}`,
      })
      const lancadas = await lancarClubesVencidos(true)
      return { id: salvo.id, clube: nomeConta, ativo: salvo.ativo, entradasLancadasAgora: lancadas }
    },
  },
  {
    name: 'ligar_clubes_automaticos',
    edicao: true,
    description: 'Liga ou desliga, de uma vez, o lançamento automático de todos os clubes (os cadastros continuam guardados).',
    inputSchema: { type: 'object', properties: { ligado: { type: 'boolean' } }, required: ['ligado'] },
    executar: async (args) => {
      const ligado = Boolean(args.ligado)
      await definirClubesAutomaticos(ligado)
      await auditar({
        usuario: USUARIO_CLAUDE, acao: 'ALTERAR', entidade: 'Clube',
        resumo: `${ligado ? 'Ligou' : 'Desligou'} o lançamento automático dos clubes`,
      })
      return { lancamentoAutomaticoLigado: ligado }
    },
  },
  {
    name: 'confirmar_previstos',
    edicao: true,
    description:
      'Confirma pelo extrato as entradas de clube lançadas automaticamente (tira o "previsto") de uma conta até a data ' +
      'informada (padrão: hoje). Use depois de ver no extrato do programa que os pontos caíram como previsto. Se vieram ' +
      'diferentes, corrija a entrada com salvar_entrada antes.',
    inputSchema: { type: 'object', properties: { pessoa: PESSOA, programa: PROGRAMA, ate: DATA }, required: ['pessoa', 'programa'] },
    executar: async (args) => {
      const nomes = await carregarNomes()
      const titular = achar(nomes.titulares, args.pessoa, 'Pessoa')
      const programa = achar(nomes.programas, args.programa, 'Programa')
      const ate = args.ate ? lerData(args.ate) : hoje()
      if (!ate) throw new ErroFerramenta('Data inválida (AAAA-MM-DD).')
      const confirmados = await confirmarPrevistos({ usuario: USUARIO_CLAUDE, titular, programa, ate })
      return { pessoa: titular.nome, programa: programa.nome, confirmados }
    },
  },
  {
    name: 'excluir_lancamento',
    edicao: true,
    description: 'Exclui um lançamento. Fica no histórico e pode ser desfeito pelo botão "Relançar".',
    inputSchema: {
      type: 'object',
      properties: { tipo: { type: 'string', enum: ['entrada', 'saida', 'transferencia'] }, id: { type: 'string' } },
      required: ['tipo', 'id'],
    },
    executar: excluirLancamento,
  },
]

/** Executa uma ferramenta e devolve o resultado no formato do MCP. */
export async function chamarFerramenta(nome: string, args: Args, edicao: boolean) {
  await lancarClubesVencidos().catch((e) => console.error('Falha ao lançar clubes automáticos', e))
  const f = FERRAMENTAS.find((x) => x.name === nome)
  const erro = (texto: string) => ({ content: [{ type: 'text', text: texto }], isError: true })
  if (!f) return erro(`Ferramenta desconhecida: ${nome}`)
  if (f.edicao && !edicao) return erro('A edição está desligada no Trip (Ligação com o Claude). Só a leitura está liberada.')
  try {
    const resultado = await f.executar(args ?? {})
    if (f.edicao) revalidatePath('/', 'layout')
    return { content: [{ type: 'text', text: JSON.stringify(resultado, null, 1) }] }
  } catch (e) {
    if (e instanceof ErroFerramenta || e instanceof ErroFormulario) return erro(e.message)
    if (e && typeof e === 'object' && 'code' in e && (e as { code: string }).code === 'P2025') return erro('Lançamento não encontrado.')
    console.error(e)
    return erro('Erro inesperado no Trip. Tente de novo; se continuar, veja o log da Vercel.')
  }
}
