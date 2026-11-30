import type { Prisma } from '../generated/prisma/client';
import { ProblemaHttp } from '../problemas';

const DETALLE_NO_ENCONTRADA = 'No encontramos esa cita.';

/**
 * RN-2: a cita exists only for its patient. It searches by id AND owner in one query, so a cita
 * that belongs to someone else, a cita that does not exist and a caller who is no patient all
 * answer the same 404. A 403 would confirm that the cita exists.
 */
export async function citaDelPaciente<S extends Prisma.CitaSelect>(
  db: Pick<Prisma.TransactionClient, 'cita'>,
  pacienteId: string | null,
  idCita: string,
  select: S,
): Promise<Prisma.CitaGetPayload<{ select: S }>> {
  const cita = pacienteId
    ? await db.cita.findFirst({ where: { id: idCita, pacienteId }, select })
    : null;
  if (!cita) {
    throw new ProblemaHttp('cita-no-encontrada', DETALLE_NO_ENCONTRADA);
  }
  return cita as Prisma.CitaGetPayload<{ select: S }>;
}
