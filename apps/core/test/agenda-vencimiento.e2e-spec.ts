import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PACIENTES } from '../prisma/seed/identidad';
import { sembrarTodo } from '../prisma/seed/index';
import { EstadoCitasService, VencimientoRetencionesService } from '../src/agenda';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/app';
import { FranjasDePrueba } from './helpers/agenda';
import {
  bandejaDePrueba as bandeja,
  conPuertosDePrueba,
  reiniciarPuertos,
} from './helpers/puertos';

const HACE_UN_MINUTO = () => new Date(Date.now() - 60_000);
const DENTRO_DE_UN_MINUTO = () => new Date(Date.now() + 60_000);

/** RN-1: a hold that ran out without a payment cancels the cita and frees the franja. */
describe('vencimiento de la retención de 15 minutos (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let vencimiento: VencimientoRetencionesService;
  let estados: EstadoCitasService;
  let franjas: FranjasDePrueba;

  /** A virtual cita waiting for its payment, with the hold ending at `bloqueoVenceEn`. */
  const pendiente = async (bloqueoVenceEn: Date) => {
    const franjaId = await franjas.crear({ modalidad: 'VIRTUAL' });
    const cita = await franjas.citar(franjaId, PACIENTES[0].id, 'PENDIENTE_PAGO', {
      bloqueoVenceEn,
    });
    return { franjaId, idCita: cita.id };
  };

  const citaDe = (idCita: string) => prisma.cita.findUniqueOrThrow({ where: { id: idCita } });

  beforeAll(async () => {
    app = await createTestApp([], conPuertosDePrueba);
    prisma = app.get(PrismaService);
    vencimiento = app.get(VencimientoRetencionesService);
    estados = app.get(EstadoCitasService);
    await sembrarTodo(prisma);
    franjas = new FranjasDePrueba(prisma);
  });

  beforeEach(reiniciarPuertos);

  afterAll(async () => {
    await franjas.limpiar();
    await app.close();
  });

  it('cancels a cita whose hold ran out with BLOQUEO_VENCIDO and announces CitaCancelada', async () => {
    const { idCita } = await pendiente(HACE_UN_MINUTO());

    expect(await vencimiento.vencerRetenciones()).toBeGreaterThanOrEqual(1);

    expect(await citaDe(idCita)).toMatchObject({
      estado: 'CANCELADA',
      bloqueoVenceEn: null,
      motivoCancelacion: 'BLOQUEO_VENCIDO',
      canceladaEn: expect.any(Date),
    });
    expect(bandeja.encolar).toHaveBeenCalledWith(expect.anything(), {
      clave: 'cita.cancelada',
      datos: { idCita, idPaciente: PACIENTES[0].id, motivo: 'BLOQUEO_VENCIDO' },
    });
  });

  it('frees the franja: another patient can take it afterwards', async () => {
    const { franjaId } = await pendiente(HACE_UN_MINUTO());

    await vencimiento.vencerRetenciones();

    await expect(franjas.citar(franjaId, PACIENTES[1].id, 'PENDIENTE_PAGO')).resolves.toBeDefined();
  });

  it('does not queue a second event when it runs twice in a row', async () => {
    const { idCita } = await pendiente(HACE_UN_MINUTO());
    await vencimiento.vencerRetenciones();
    bandeja.encolar.mockClear();

    expect(await vencimiento.vencerRetenciones()).toBe(0);

    expect(bandeja.encolar).not.toHaveBeenCalled();
    expect((await citaDe(idCita)).motivoCancelacion).toBe('BLOQUEO_VENCIDO');
  });

  it('leaves a hold that has not run out alone', async () => {
    const { idCita } = await pendiente(DENTRO_DE_UN_MINUTO());

    await vencimiento.vencerRetenciones();

    expect(await citaDe(idCita)).toMatchObject({
      estado: 'PENDIENTE_PAGO',
      motivoCancelacion: null,
    });
  });

  it('never cancels a cita that was confirmed just before the hold ended', async () => {
    const { idCita } = await pendiente(HACE_UN_MINUTO());
    await prisma.$transaction((tx) => estados.confirmarPorPago(tx, idCita));
    bandeja.encolar.mockClear();

    await vencimiento.vencerRetenciones();

    expect(await citaDe(idCita)).toMatchObject({ estado: 'CONFIRMADA', motivoCancelacion: null });
    expect(bandeja.encolar).not.toHaveBeenCalled();
  });

  it('does not cancel twice when the core cancels the same cita from two places at once', async () => {
    const { idCita } = await pendiente(HACE_UN_MINUTO());

    const cambios = await Promise.all([
      prisma.$transaction((tx) => estados.cancelarPorVencimiento(tx, idCita)),
      prisma.$transaction((tx) => estados.cancelarPorVencimiento(tx, idCita)),
    ]);

    expect(cambios.filter(Boolean)).toHaveLength(1);
    expect(
      bandeja.encolar.mock.calls.filter(([, evento]) => evento.clave === 'cita.cancelada'),
    ).toHaveLength(1);
  });
});
