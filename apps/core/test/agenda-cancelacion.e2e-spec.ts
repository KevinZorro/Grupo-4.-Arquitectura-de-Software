import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PACIENTES, USUARIOS } from '../prisma/seed/identidad';
import { sembrarTodo } from '../prisma/seed/index';
import { EstadoCitasService } from '../src/agenda';
import { CABECERA_USUARIO_DEV } from '../src/identidad';
import { BASE_TIPO_PROBLEMA } from '../src/problemas/catalogo';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/app';
import { FranjasDePrueba } from './helpers/agenda';
import {
  bandejaDePrueba as bandeja,
  conPuertosDePrueba,
  reiniciarPuertos,
} from './helpers/puertos';

const ANA = USUARIOS[0];
const LUIS = USUARIOS[1];
const PROFESIONAL = USUARIOS.find((u) => u.rol === 'PROFESIONAL')!;

/** FIN-6: the patient cancels a cita of their own; the row stays, the franja is freed. */
describe('cancelación de una cita por el paciente (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let estados: EstadoCitasService;
  let franjas: FranjasDePrueba;

  const cancelar = (idCita: string, correo: string | null = ANA.correo) => {
    const solicitud = request(app.getHttpServer()).post(`/api/v1/citas/${idCita}/cancelacion`);
    return correo === null ? solicitud : solicitud.set(CABECERA_USUARIO_DEV, correo);
  };

  const citaDe = (
    estado: 'PENDIENTE_PAGO' | 'CONFIRMADA' | 'CANCELADA',
    { pacienteId = PACIENTES[0].id, modalidad = 'PRESENCIAL' as 'PRESENCIAL' | 'VIRTUAL' } = {},
  ) =>
    franjas.crear({ modalidad }).then(async (franjaId) => {
      const cita = await franjas.citar(franjaId, pacienteId, estado);
      return { franjaId, idCita: cita.id };
    });

  const franjasLibres = async (): Promise<string[]> => {
    const { body } = await request(app.getHttpServer())
      .get('/api/v1/disponibilidad')
      .query({ fecha: franjas.fecha })
      .set(CABECERA_USUARIO_DEV, ANA.correo)
      .expect(200);
    return (body.franjas as { id: string }[]).map((franja) => franja.id);
  };

  const eventosDeCancelacion = () =>
    bandeja.encolar.mock.calls.filter(([, evento]) => evento.clave === 'cita.cancelada');

  beforeAll(async () => {
    app = await createTestApp([], conPuertosDePrueba);
    prisma = app.get(PrismaService);
    estados = app.get(EstadoCitasService);
    await sembrarTodo(prisma);
    franjas = new FranjasDePrueba(prisma);
  });

  beforeEach(reiniciarPuertos);

  afterAll(async () => {
    await franjas.limpiar();
    await app.close();
  });

  it('cancels a future CONFIRMADA cita: 201, CANCELADA_POR_PACIENTE, one event and the franja free again', async () => {
    const { franjaId, idCita } = await citaDe('CONFIRMADA');
    expect(await franjasLibres()).not.toContain(franjaId);

    const { body } = await cancelar(idCita).expect(201);

    expect(body).toMatchObject({
      id: idCita,
      estado: 'CANCELADA',
      bloqueoVenceEn: null,
      cancelacion: { motivo: 'CANCELADA_POR_PACIENTE', canceladaEn: expect.any(String) },
      franja: { id: franjaId },
    });
    expect(bandeja.encolar).toHaveBeenCalledTimes(1);
    expect(bandeja.encolar).toHaveBeenCalledWith(expect.anything(), {
      clave: 'cita.cancelada',
      datos: { idCita, idPaciente: PACIENTES[0].id, motivo: 'CANCELADA_POR_PACIENTE' },
    });
    expect(await franjasLibres()).toContain(franjaId);
  });

  it('cancels a PENDIENTE_PAGO cita and drops its hold', async () => {
    const { idCita } = await citaDe('PENDIENTE_PAGO', { modalidad: 'VIRTUAL' });

    const { body } = await cancelar(idCita).expect(201);

    expect(body).toMatchObject({ estado: 'CANCELADA', bloqueoVenceEn: null });
    expect(eventosDeCancelacion()).toHaveLength(1);
  });

  it('answers 200 with the same body and no second event when the cancellation arrives again', async () => {
    const { idCita } = await citaDe('CONFIRMADA');
    const primera = await cancelar(idCita).expect(201);

    const segunda = await cancelar(idCita).expect(200);

    expect(segunda.body).toEqual(primera.body);
    expect(eventosDeCancelacion()).toHaveLength(1);
  });

  it('answers 200 and keeps the original reason for a cita cancelled for another reason', async () => {
    const { idCita } = await citaDe('CANCELADA');

    const { body } = await cancelar(idCita).expect(200);

    expect(body.cancelacion.motivo).toBe('PAGO_RECHAZADO');
    expect(bandeja.encolar).not.toHaveBeenCalled();
  });

  it('gives one 201, one 200 and a single event to two cancellations at once', async () => {
    const { idCita } = await citaDe('CONFIRMADA');

    const respuestas = await Promise.all([cancelar(idCita), cancelar(idCita)]);

    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(eventosDeCancelacion()).toHaveLength(1);
  });

  it('answers the same 404 for a cita of another patient, one that does not exist and a caller who is no patient', async () => {
    const { idCita } = await citaDe('CONFIRMADA', { pacienteId: PACIENTES[1].id });

    const ajena = await cancelar(idCita).expect(404);
    const inexistente = await cancelar(randomUUID()).expect(404);
    const sinPaciente = await cancelar(idCita, PROFESIONAL.correo).expect(404);

    for (const { body } of [ajena, inexistente, sinPaciente]) {
      expect(body).toMatchObject({
        type: `${BASE_TIPO_PROBLEMA}cita-no-encontrada`,
        status: 404,
        detail: ajena.body.detail,
      });
    }
    expect((await prisma.cita.findUniqueOrThrow({ where: { id: idCita } })).estado).toBe(
      'CONFIRMADA',
    );
    // Its owner can still cancel it.
    await cancelar(idCita, LUIS.correo).expect(201);
  });

  it('answers 409 when the franja already started and leaves the cita as it was', async () => {
    const iniciaEn = new Date(Date.now() - 10 * 60_000);
    const franjaId = await franjas.crear({
      modalidad: 'PRESENCIAL',
      iniciaEn,
      terminaEn: new Date(iniciaEn.getTime() + 30 * 60_000),
    });
    const { id: idCita } = await franjas.citar(franjaId, PACIENTES[0].id, 'CONFIRMADA');

    const { body } = await cancelar(idCita).expect(409);

    expect(body.type).toBe(`${BASE_TIPO_PROBLEMA}cita-no-cancelable`);
    expect((await prisma.cita.findUniqueOrThrow({ where: { id: idCita } })).estado).toBe(
      'CONFIRMADA',
    );
    expect(bandeja.encolar).not.toHaveBeenCalled();
  });

  it('answers 400 when idCita is not a UUID', async () => {
    const { body } = await cancelar('no-es-un-uuid').expect(400);

    expect(body.type).toBe(`${BASE_TIPO_PROBLEMA}solicitud-invalida`);
  });

  it('answers 401 without a user', async () => {
    const { idCita } = await citaDe('CONFIRMADA');

    await cancelar(idCita, null).expect(401);
  });

  it('keeps the cita CANCELADA when an approved payment arrives after the cancellation', async () => {
    const { idCita } = await citaDe('PENDIENTE_PAGO', { modalidad: 'VIRTUAL' });
    await cancelar(idCita).expect(201);
    bandeja.encolar.mockClear();

    const confirmada = await prisma.$transaction((tx) => estados.confirmarPorPago(tx, idCita));

    expect(confirmada).toBe(false);
    expect((await prisma.cita.findUniqueOrThrow({ where: { id: idCita } })).estado).toBe(
      'CANCELADA',
    );
    expect(bandeja.encolar).not.toHaveBeenCalled();
  });
});
