-- Clubes (assinaturas mensais) lançados automaticamente.
CREATE TABLE "Clube" (
    "id" TEXT NOT NULL,
    "titularId" TEXT NOT NULL,
    "programaId" TEXT NOT NULL,
    "dia" INTEGER NOT NULL,
    "pontos" INTEGER NOT NULL,
    "bonus" INTEGER NOT NULL DEFAULT 0,
    "valor" INTEGER NOT NULL DEFAULT 0,
    "formaPagamento" "FormaPagamento" NOT NULL DEFAULT 'CARTAO',
    "cartaoId" TEXT,
    "inicio" DATE NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "observacao" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Clube_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Clube" ADD CONSTRAINT "Clube_titularId_fkey" FOREIGN KEY ("titularId") REFERENCES "Titular"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Clube" ADD CONSTRAINT "Clube_programaId_fkey" FOREIGN KEY ("programaId") REFERENCES "Programa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Clube" ADD CONSTRAINT "Clube_cartaoId_fkey" FOREIGN KEY ("cartaoId") REFERENCES "Cartao"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Entradas lançadas por um clube.
ALTER TABLE "Entrada" ADD COLUMN "clubeId" TEXT;
ALTER TABLE "Entrada" ADD COLUMN "competencia" TEXT;
ALTER TABLE "Entrada" ADD COLUMN "previsto" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Entrada" ADD CONSTRAINT "Entrada_clubeId_fkey" FOREIGN KEY ("clubeId") REFERENCES "Clube"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Entrada_clubeId_competencia_categoria_key" ON "Entrada"("clubeId", "competencia", "categoria");
