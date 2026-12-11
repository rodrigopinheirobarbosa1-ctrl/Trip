-- Bônus do clube: mensal promocional com prazo e trimestral por tempo de assinatura
ALTER TABLE "Clube" ADD COLUMN "bonusAte" DATE;
ALTER TABLE "Clube" ADD COLUMN "bonusTrimestral" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Clube" ADD COLUMN "mesBonusTrimestral" INTEGER;
