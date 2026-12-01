import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PACIENTES, USUARIOS } from '../prisma/seed/identidad';
import { sembrarTodo } from '../prisma/seed/index';
import { CABECERA_USUARIO_DEV } from '../src/identidad';
import { BASE_TIPO_PROBLEMA } from '../src/problemas/catalogo';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/app';
import { FranjasDePrueba } from './helpers/agenda';

const ANA = USUARIOS[0];
const PROFESIONAL = USUARIOS.find((u) => u.rol === 'PROFESIONAL')!;

const sinInstance = (cuerpo: Record<string, unknown>) => {
  const copia = { ...cuerpo };
  delete copia.instance;
  return copia;
};

describe('consulta de una cita (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let franjas: FranjasDePrueba;
  let citaDeAna: string;
  let citaDeLuis: string;

  const consultar = (idCita: string, correo: string | null = ANA.correo) => {
    const solicitud = request(app.getHttpServer()).get(`/api/v1/citas/${idCita}`);
    return correo === null ? solicitud : solicitud.set(CABECERA_USUARIO_DEV, correo);
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    await sembrarTodo(prisma);
    franjas = new FranjasDePrueba(prisma);

    const franjaDeAna = await franjas.crear();
    const franjaDeLuis = await franjas.crear();
    citaDeAna = (await franjas.citar(franjaDeAna, PACIENTES[0].id, 'CONFIRMADA')).id;
    citaDeLuis = (await franjas.citar(franjaDeLuis, PACIENTES[1].id, 'CONFIRMADA')).id;
  });

  afterAll(async () => {
    await franjas.limpiar();
    await app.close();
  });

  it('returns the owned cita with the same view as /citas/mias', async () => {
    const individual = await consultar(citaDeAna).expect(200);
    const listado = await request(app.getHttpServer())
      .get('/api/v1/citas/mias')
      .set(CABECERA_USUARIO_DEV, ANA.correo)
      .expect(200);

    expect(individual.body).toMatchObject({
      id: citaDeAna,
      estado: 'CONFIRMADA',
      bloqueoVenceEn: null,
      cancelacion: null,
      franja: expect.objectContaining({ id: expect.any(String) }),
    });
    expect(listado.body).toContainEqual(individual.body);
  });

  it('answers the same 404 for an unrelated cita, an invented id and a non-patient caller', async () => {
    const ajena = await consultar(citaDeLuis).expect(404);
    const inexistente = await consultar(randomUUID()).expect(404);
    const sinPaciente = await consultar(citaDeLuis, PROFESIONAL.correo).expect(404);

    for (const respuesta of [inexistente, sinPaciente]) {
      expect(sinInstance(respuesta.body)).toEqual(sinInstance(ajena.body));
    }
    expect(ajena.body).toMatchObject({
      type: `${BASE_TIPO_PROBLEMA}cita-no-encontrada`,
      status: 404,
    });
  });

  it('answers 400 when idCita is not a UUID', async () => {
    const respuesta = await consultar('no-es-un-uuid').expect(400);

    expect(respuesta.body).toMatchObject({
      type: `${BASE_TIPO_PROBLEMA}solicitud-invalida`,
      status: 400,
    });
  });

  it('answers 401 without a session', async () => {
    await consultar(citaDeAna, null).expect(401);
  });

  it('keeps /citas/mias working and does not treat mias as an id', async () => {
    const respuesta = await request(app.getHttpServer())
      .get('/api/v1/citas/mias')
      .set(CABECERA_USUARIO_DEV, ANA.correo)
      .expect(200);

    expect(respuesta.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: citaDeAna })]),
    );
  });
});
