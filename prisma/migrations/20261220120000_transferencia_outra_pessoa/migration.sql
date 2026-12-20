-- Transferência para o CPF de outra pessoa (ex.: conta família).
ALTER TABLE "Transferencia" ADD COLUMN "titularDestinoId" TEXT;

ALTER TABLE "Transferencia" ADD CONSTRAINT "Transferencia_titularDestinoId_fkey" FOREIGN KEY ("titularDestinoId") REFERENCES "Titular"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
