import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client';
import { EstadoCita, MotivoCancelacion } from '../generated/prisma/enums';
import { aVistaFranja, SELECCION_FRANJA, vistaFranjaSchema } from './vista-franja';

/** What the API shows of a cita: `GET /citas/mias`, `GET /citas/{idCita}` and the cancellation. */
export const vistaCitaSchema = z.object({
  id: z.uuid(),
  estado: z.enum(EstadoCita),
  /** Until when the franja is held for the payment; null once the cita leaves PENDIENTE_PAGO. */
  bloqueoVenceEn: z.iso.datetime().nullable(),
  /** Why and when the cita was cancelled; null while it is not CANCELADA. */
  cancelacion: z
    .object({
      motivo: z.enum(MotivoCancelacion),
      canceladaEn: z.iso.datetime(),
    })
    .nullable(),
  franja: vistaFranjaSchema,
});

export type VistaCita = z.infer<typeof vistaCitaSchema>;

export const SELECCION_CITA = {
  id: true,
  estado: true,
  bloqueoVenceEn: true,
  motivoCancelacion: true,
  canceladaEn: true,
  franja: { select: SELECCION_FRANJA },
} satisfies Prisma.CitaSelect;

type CitaSeleccionada = Prisma.CitaGetPayload<{ select: typeof SELECCION_CITA }>;

export function aVistaCita(cita: CitaSeleccionada): VistaCita {
  return {
    id: cita.id,
    estado: cita.estado,
    bloqueoVenceEn: cita.bloqueoVenceEn?.toISOString() ?? null,
    cancelacion:
      cita.motivoCancelacion && cita.canceladaEn
        ? { motivo: cita.motivoCancelacion, canceladaEn: cita.canceladaEn.toISOString() }
        : null,
    franja: aVistaFranja(cita.franja),
  };
}
