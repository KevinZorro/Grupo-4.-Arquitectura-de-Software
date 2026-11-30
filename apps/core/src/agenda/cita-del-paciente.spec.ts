import type { Prisma } from '../generated/prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { ProblemaHttp } from '../problemas';
import { citaDelPaciente } from './cita-del-paciente';

const ANA = '00000000-0000-4000-8004-000000000001';
const CITA = '00000000-0000-4000-8009-000000000001';

function baseCon(cita: unknown) {
  const findFirst = vi.fn().mockResolvedValue(cita);
  return {
    db: { cita: { findFirst } } as unknown as Pick<Prisma.TransactionClient, 'cita'>,
    findFirst,
  };
}

describe('citaDelPaciente (RN-2)', () => {
  it('searches by id and owner in one query and returns the cita', async () => {
    const { db, findFirst } = baseCon({ id: CITA });
    await expect(citaDelPaciente(db, ANA, CITA, { id: true })).resolves.toEqual({ id: CITA });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: CITA, pacienteId: ANA },
      select: { id: true },
    });
  });

  it('answers cita-no-encontrada when nothing matches: another patient or a made-up id', async () => {
    const { db } = baseCon(null);
    const error = await citaDelPaciente(db, ANA, CITA, { id: true }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProblemaHttp);
    expect(error).toMatchObject({
      tipo: 'cita-no-encontrada',
      detalle: 'No encontramos esa cita.',
    });
  });

  it('answers the same 404 to a caller who is no patient, without touching the database', async () => {
    const { db, findFirst } = baseCon({ id: CITA });
    const error = await citaDelPaciente(db, null, CITA, { id: true }).catch((e: unknown) => e);
    expect(error).toMatchObject({
      tipo: 'cita-no-encontrada',
      detalle: 'No encontramos esa cita.',
    });
    expect(findFirst).not.toHaveBeenCalled();
  });
});
