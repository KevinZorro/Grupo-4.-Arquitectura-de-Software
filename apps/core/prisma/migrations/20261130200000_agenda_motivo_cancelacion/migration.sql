-- CreateEnum
CREATE TYPE "motivo_cancelacion" AS ENUM ('FALLA_INICIO_PAGO', 'PAGO_RECHAZADO', 'BLOQUEO_VENCIDO', 'CANCELADA_POR_PACIENTE', 'CANCELADA_POR_SEDE');

-- AlterTable
ALTER TABLE "cita" ADD COLUMN     "cancelada_en" TIMESTAMPTZ(3),
ADD COLUMN     "motivo_cancelacion" "motivo_cancelacion";

-- Citas cancelled before this migration kept no reason. Until now only the payment could cancel a
-- cita, and nothing can tell a failed start from a rejection, so they take the first of the two.
UPDATE "cita"
SET "motivo_cancelacion" = 'FALLA_INICIO_PAGO', "cancelada_en" = "actualizado_en"
WHERE "estado" = 'CANCELADA';

-- To revert (the data in the two columns is lost):
--   ALTER TABLE "cita" DROP COLUMN "cancelada_en", DROP COLUMN "motivo_cancelacion";
--   DROP TYPE "motivo_cancelacion";
