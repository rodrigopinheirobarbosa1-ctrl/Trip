import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bonusDoMes, ehMesTrimestral, mesesTrimestrais } from '../src/lib/clubes-regras'

const d = (s: string) => new Date(s + 'T00:00:00Z')

test('bônus trimestral cai de 3 em 3 meses', () => {
  // Março (3): mar, jun, set, dez
  assert.equal(ehMesTrimestral(3, 2), true)
  assert.equal(ehMesTrimestral(3, 5), true)
  assert.equal(ehMesTrimestral(3, 11), true)
  assert.equal(ehMesTrimestral(3, 0), false)
  assert.equal(ehMesTrimestral(3, 3), false)
  assert.equal(ehMesTrimestral(null, 2), false)
  assert.equal(mesesTrimestrais(11), 'Fev, Mai, Ago, Nov')
})

test('bônus mensal promocional soma com o trimestral e acaba no prazo', () => {
  const regra = { bonus: 8000, bonusAte: d('2027-06-01'), bonusTrimestral: 12000, mesBonusTrimestral: 3 }
  assert.equal(bonusDoMes(regra, 2026, 11), 20000) // dez/2026: 8.000 + 12.000
  assert.equal(bonusDoMes(regra, 2027, 0), 8000) // jan/2027
  assert.equal(bonusDoMes(regra, 2027, 5), 20000) // jun/2027, último mês da promoção
  assert.equal(bonusDoMes(regra, 2027, 6), 0) // jul/2027
  assert.equal(bonusDoMes(regra, 2027, 8), 12000) // set/2027: só o trimestral
})

test('sem prazo e sem trimestral', () => {
  assert.equal(bonusDoMes({ bonus: 1000, bonusAte: null, bonusTrimestral: 0, mesBonusTrimestral: null }, 2030, 4), 1000)
  assert.equal(bonusDoMes({ bonus: 0, bonusAte: null, bonusTrimestral: 25000, mesBonusTrimestral: 2 }, 2027, 1), 25000)
  assert.equal(bonusDoMes({ bonus: 0, bonusAte: null, bonusTrimestral: 25000, mesBonusTrimestral: 2 }, 2027, 0), 0)
})
