'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { exigirUsuarioAction } from '@/lib/auth'
import { auditar } from '@/lib/audit'
import { confirmarPrevistos, definirClubesAutomaticos, lancarClubesVencidos } from '@/lib/clubes'
import { formatarReais, hoje } from '@/lib/formatos'
import {
  centavosOpcional,
  dataObrigatoria,
  ErroFormulario,
  inteiroEntre,
  opcao,
  pontosObrigatorio,
  textoObrigatorio,
  textoOpcional,
  tratarErros,
} from '@/lib/form-dados'
import { FORMAS_PAGAMENTO } from '@/lib/rotulos'
import type { EstadoForm } from '@/components/form'

const FORMAS = Object.keys(FORMAS_PAGAMENTO) as (keyof typeof FORMAS_PAGAMENTO)[]

function atualizar() {
  revalidatePath('/clubes')
  revalidatePath('/extrato')
  revalidatePath('/entradas')
  revalidatePath('/painel')
}

export async function ligarClubesAction(_e: EstadoForm, dados: FormData): Promise<EstadoForm> {
  return tratarErros(async () => {
    const usuario = await exigirUsuarioAction()
    const ligado = dados.get('ligado') === 'sim'
    await definirClubesAutomaticos(ligado)
    await auditar({
      usuario,
      acao: 'ALTERAR',
      entidade: 'Configuracao',
      resumo: `${ligado ? 'Ligou' : 'Desligou'} o lançamento automático dos clubes`,
    })
    if (ligado) await lancarClubesVencidos(true)
    atualizar()
    return { ok: ligado ? 'Lançamento automático ligado.' : 'Lançamento automático desligado. Nenhum clube será lançado.' }
  })
}

export async function salvarClubeAction(id: string | null, _e: EstadoForm, dados: FormData): Promise<EstadoForm> {
  return tratarErros(async () => {
    const usuario = await exigirUsuarioAction()
    const formaPagamento = opcao(dados, 'formaPagamento', 'Forma de pagamento', FORMAS)
    const novo = {
      titularId: textoObrigatorio(dados, 'titularId', 'Pessoa'),
      programaId: textoObrigatorio(dados, 'programaId', 'Programa'),
      dia: inteiroEntre(dados, 'dia', 'Dia do mês', 1, 31, 1),
      pontos: pontosObrigatorio(dados, 'pontos', 'Pontos do clube'),
      bonus: textoOpcional(dados, 'bonus') ? pontosObrigatorio(dados, 'bonus', 'Bônus') : 0,
      valor: centavosOpcional(dados, 'valor', 'Mensalidade'),
      formaPagamento,
      cartaoId: formaPagamento === 'CARTAO' ? textoOpcional(dados, 'cartaoId') : null,
      inicio: dataObrigatoria(dados, 'inicio', 'Lançar a partir de'),
      observacao: textoOpcional(dados, 'observacao'),
    }
    if (novo.pontos <= 0) throw new ErroFormulario('Os pontos do clube precisam ser maiores que zero.')
    if (novo.bonus < 0) throw new ErroFormulario('O bônus não pode ser negativo.')
    const salvo = id ? await db.clube.update({ where: { id }, data: novo }) : await db.clube.create({ data: novo })
    const [titular, programa] = await Promise.all([
      db.titular.findUnique({ where: { id: salvo.titularId } }),
      db.programa.findUnique({ where: { id: salvo.programaId } }),
    ])
    await auditar({
      usuario,
      acao: id ? 'ALTERAR' : 'CRIAR',
      entidade: 'Clube',
      entidadeId: salvo.id,
      resumo:
        `${id ? 'Alterou' : 'Cadastrou'} o clube de ${titular?.nome} · ${programa?.nome}: dia ${salvo.dia}, ` +
        `${salvo.pontos} pontos + ${salvo.bonus} de bônus, ${formatarReais(salvo.valor)}`,
    })
    await lancarClubesVencidos(true)
    atualizar()
    redirect('/clubes')
  })
}

export async function ligarClubeAction(id: string, ativo: boolean): Promise<void> {
  const usuario = await exigirUsuarioAction()
  const c = await db.clube.update({ where: { id }, data: { ativo }, include: { titular: true, programa: true } })
  await auditar({
    usuario,
    acao: 'ALTERAR',
    entidade: 'Clube',
    entidadeId: id,
    resumo: `${ativo ? 'Ligou' : 'Desligou'} o clube de ${c.titular.nome} · ${c.programa.nome}`,
  })
  if (ativo) await lancarClubesVencidos(true)
  atualizar()
}

/** Exclui o cadastro do clube. Os lançamentos já feitos continuam no Trip. */
export async function excluirClubeAction(id: string): Promise<void> {
  const usuario = await exigirUsuarioAction()
  const c = await db.clube.delete({ where: { id }, include: { titular: true, programa: true } })
  await auditar({
    usuario,
    acao: 'EXCLUIR',
    entidade: 'Clube',
    entidadeId: id,
    resumo: `Excluiu o cadastro do clube de ${c.titular.nome} · ${c.programa.nome} (os lançamentos já feitos continuam)`,
  })
  atualizar()
}

export async function confirmarPrevistosAction(_e: EstadoForm, dados: FormData): Promise<EstadoForm> {
  return tratarErros(async () => {
    const usuario = await exigirUsuarioAction()
    const [titular, programa] = await Promise.all([
      db.titular.findUnique({ where: { id: textoObrigatorio(dados, 'titularId', 'Pessoa') } }),
      db.programa.findUnique({ where: { id: textoObrigatorio(dados, 'programaId', 'Programa') } }),
    ])
    if (!titular || !programa) throw new ErroFormulario('Pessoa ou programa não encontrado.')
    const ate = dataObrigatoria(dados, 'ate', 'Até')
    if (ate.getTime() > hoje().getTime()) throw new ErroFormulario('A data não pode ser no futuro.')
    const n = await confirmarPrevistos({ usuario, titular, programa, ate })
    atualizar()
    return { ok: n > 0 ? `${n} lançamento(s) confirmado(s).` : 'Nada a confirmar até essa data.' }
  })
}
