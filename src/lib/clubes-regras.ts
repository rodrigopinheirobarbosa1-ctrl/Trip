/**
 * Regras puras dos clubes (sem banco), para poder testar.
 *
 * O bônus de um mês é a soma de:
 * - bônus mensal promocional, enquanto não passar de `bonusAte` (vazio = sem prazo);
 * - bônus trimestral por tempo de assinatura, nos meses que caem de 3 em 3
 *   a partir de `mesBonusTrimestral` (1 a 12).
 * A Livelo credita os dois juntos, num único lançamento de bônus.
 */
export type RegraBonus = {
  bonus: number
  bonusAte: Date | null
  bonusTrimestral: number
  mesBonusTrimestral: number | null
}

/** É mês de bônus trimestral? `mes` de 0 a 11. */
export function ehMesTrimestral(mesBonusTrimestral: number | null, mes: number): boolean {
  if (!mesBonusTrimestral) return false
  return (((mes + 1 - mesBonusTrimestral) % 3) + 3) % 3 === 0
}

/** Pontos de bônus do clube no mês (`mes` de 0 a 11). */
export function bonusDoMes(regra: RegraBonus, ano: number, mes: number): number {
  let total = 0
  if (regra.bonus > 0) {
    const ate = regra.bonusAte
    const dentro = !ate || ano < ate.getUTCFullYear() || (ano === ate.getUTCFullYear() && mes <= ate.getUTCMonth())
    if (dentro) total += regra.bonus
  }
  if (regra.bonusTrimestral > 0 && ehMesTrimestral(regra.mesBonusTrimestral, mes)) total += regra.bonusTrimestral
  return total
}

/** "Mar, Jun, Set, Dez" */
export function mesesTrimestrais(mesBonusTrimestral: number | null): string {
  if (!mesBonusTrimestral) return ''
  const nomes = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
  return [0, 1, 2, 3]
    .map((i) => ((mesBonusTrimestral - 1 + i * 3) % 12))
    .sort((a, b) => a - b)
    .map((m) => nomes[m])
    .join(', ')
}
