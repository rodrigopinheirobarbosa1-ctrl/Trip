import 'server-only'
import { db } from './db'
import { auditar } from './audit'
import type { UsuarioLogado } from './auth'
import { formatarData, formatarPontos, hoje } from './formatos'
import { bonusDoMes } from './clubes-regras'

/**
 * Clubes (assinaturas mensais dos programas). Todo mês, a partir do dia do
 * clube, o Trip lança sozinho duas entradas: os pontos do clube (compra, com o
 * valor da mensalidade) e o bônus (sem custo: mensal promocional + trimestral
 * por tempo de assinatura, ver clubes-regras.ts). Elas ficam "previstas" até o
 * extrato confirmar: ao marcar a conta como conferida com o saldo batendo, ou
 * pelo botão/ferramenta de confirmação.
 */

export const USUARIO_AUTOMATICO: UsuarioLogado = { id: '', nome: 'Trip (lançamento automático)', email: '', papel: 'OPERADOR' }

const CHAVE_LIGADO = 'clubes.automatico'

/** Chave geral: desligada, nenhum clube é lançado. */
export async function clubesAutomaticosLigados(): Promise<boolean> {
  const c = await db.configuracao.findUnique({ where: { chave: CHAVE_LIGADO } })
  return c?.valor !== 'desligado'
}

export async function definirClubesAutomaticos(ligado: boolean): Promise<void> {
  const valor = ligado ? 'ligado' : 'desligado'
  await db.configuracao.upsert({ where: { chave: CHAVE_LIGADO }, create: { chave: CHAVE_LIGADO, valor }, update: { valor } })
}

/** "2026-12" */
const competenciaDe = (ano: number, mes: number) => `${ano}-${String(mes + 1).padStart(2, '0')}`

/** Dia do clube naquele mês (em meses mais curtos, o último dia). */
function dataDoClube(ano: number, mes: number, dia: number): Date {
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate()
  return new Date(Date.UTC(ano, mes, Math.min(dia, ultimo)))
}

/** Meses (ano, mês 0-11) de `inicio` até `ate`, inclusive. */
function meses(inicio: Date, ate: Date): { ano: number; mes: number }[] {
  const lista: { ano: number; mes: number }[] = []
  let ano = inicio.getUTCFullYear()
  let mes = inicio.getUTCMonth()
  while (ano < ate.getUTCFullYear() || (ano === ate.getUTCFullYear() && mes <= ate.getUTCMonth())) {
    lista.push({ ano, mes })
    mes++
    if (mes === 12) {
      mes = 0
      ano++
    }
  }
  return lista
}

let ultimaRodada = 0

/**
 * Lança os meses de clube que já venceram e ainda não estão no Trip. Pode ser
 * chamada a qualquer momento (é idempotente); roda no máximo a cada 10 minutos
 * por servidor. Se já existir uma entrada lançada à mão no mesmo mês com os
 * mesmos pontos, o mês é considerado lançado e nada é criado.
 */
export async function lancarClubesVencidos(forcar = false): Promise<number> {
  if (!forcar && Date.now() - ultimaRodada < 10 * 60 * 1000) return 0
  ultimaRodada = Date.now()
  if (!(await clubesAutomaticosLigados())) return 0

  const clubes = await db.clube.findMany({ where: { ativo: true }, include: { titular: true, programa: true } })
  const hojeBr = hoje()
  let criadas = 0

  for (const clube of clubes) {
    for (const { ano, mes } of meses(clube.inicio, hojeBr)) {
      const data = dataDoClube(ano, mes, clube.dia)
      if (data > hojeBr || data < clube.inicio) continue
      const competencia = competenciaDe(ano, mes)
      const inicioMes = new Date(Date.UTC(ano, mes, 1))
      const fimMes = new Date(Date.UTC(ano, mes + 1, 1))
      const doMes = await db.entrada.findMany({
        where: { titularId: clube.titularId, programaId: clube.programaId, data: { gte: inicioMes, lt: fimMes } },
        select: { categoria: true, pontos: true, clubeId: true, competencia: true },
      })
      const jaTem = (categoria: 'COMPRA' | 'BONUS', pontos: number) =>
        doMes.some(
          (e) =>
            e.categoria === categoria &&
            ((e.clubeId === clube.id && e.competencia === competencia) || (e.clubeId === null && e.pontos === pontos)),
        )

      const novas: { categoria: 'COMPRA' | 'BONUS'; pontos: number }[] = []
      if (clube.pontos > 0 && !jaTem('COMPRA', clube.pontos)) novas.push({ categoria: 'COMPRA', pontos: clube.pontos })
      const bonus = bonusDoMes(clube, ano, mes)
      if (bonus > 0 && !jaTem('BONUS', bonus)) novas.push({ categoria: 'BONUS', pontos: bonus })

      for (const n of novas) {
        const compra = n.categoria === 'COMPRA'
        const r = await db.entrada.createMany({
          data: [
            {
              data,
              titularId: clube.titularId,
              programaId: clube.programaId,
              categoria: n.categoria,
              pontos: n.pontos,
              valor: compra ? clube.valor : 0,
              formaPagamento: compra && clube.valor > 0 ? clube.formaPagamento : 'SEM_DESEMBOLSO',
              parcelas: 1,
              cartaoId: compra && clube.formaPagamento === 'CARTAO' ? clube.cartaoId : null,
              observacao: `${compra ? 'Clube' : 'Bônus do clube'} (lançado automaticamente, aguardando o extrato)`,
              criadoPor: USUARIO_AUTOMATICO.nome,
              clubeId: clube.id,
              competencia,
              previsto: true,
            },
          ],
          skipDuplicates: true,
        })
        if (r.count === 0) continue
        criadas++
        await auditar({
          usuario: USUARIO_AUTOMATICO,
          acao: 'CRIAR',
          entidade: 'Entrada',
          resumo:
            `Lançou ${compra ? 'o clube' : 'o bônus do clube'} de ${clube.titular.nome} · ${clube.programa.nome}: ` +
            `${formatarPontos(n.pontos)} pontos em ${formatarData(data)} (previsto, aguardando o extrato)`,
        })
      }
    }
  }
  return criadas
}

/**
 * Confirma (tira o "previsto") das entradas automáticas de uma conta até a
 * data indicada. Usado quando o extrato do programa mostra os créditos.
 */
export async function confirmarPrevistos(dados: {
  usuario: UsuarioLogado
  titular: { id: string; nome: string }
  programa: { id: string; nome: string }
  ate: Date
}): Promise<number> {
  const { usuario, titular, programa, ate } = dados
  const r = await db.entrada.updateMany({
    where: { titularId: titular.id, programaId: programa.id, previsto: true, data: { lte: ate } },
    data: { previsto: false },
  })
  if (r.count > 0)
    await auditar({
      usuario,
      acao: 'ALTERAR',
      entidade: 'Entrada',
      resumo: `Confirmou pelo extrato ${r.count} lançamento(s) automático(s) de clube de ${titular.nome} · ${programa.nome} até ${formatarData(ate)}`,
    })
  return r.count
}
