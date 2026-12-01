import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ESPECIALIDADES, PROFESIONALES, SEDES } from '../prisma/seed/agenda';
import { PACIENTES, USUARIOS } from '../prisma/seed/identidad';
import { sembrarTodo } from '../prisma/seed/index';
import { CABECERA_USUARIO_DEV } from '../src/identidad';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/app';
import { FranjasDePrueba } from './helpers/agenda';

const ANA = USUARIOS[0];
const LUIS = USUARIOS[1];
const PROFESIONAL = USUARIOS.find((u) => u.rol === 'PROFESIONAL')!;

describe('disponibilidad y mis citas (e2e)', () => {
  let app: INestApplication;
  let franjas: FranjasDePrueba;
  let libre: string;
  let presencial: string;
  let tomada: string;
  let liberada: string;
  let deOtroProfesional: string;

  const get = (ruta: string, correo = ANA.correo) =>
    request(app.getHttpServer()).get(`/api/v1/${ruta}`).set(CABECERA_USUARIO_DEV, correo);

  const idsDe = (body: { id: string }[]) => body.map((franja) => franja.id);

  /** Only the franjas of the page, for the tests that do not look at the envelope. */
  const franjasDe = async (consulta: string) =>
    (await get(`disponibilidad?${consulta}`).expect(200)).body.franjas;

  /** Walks every page with this limite until `siguiente` is null; `entrePaginas` runs after the first. */
  const recorrer = async (
    consulta: string,
    limite: number,
    entrePaginas?: () => Promise<unknown>,
  ) => {
    const vistas: string[] = [];
    let cursor: string | null = null;
    do {
      const deCursor: string = cursor ? `&cursor=${cursor}` : '';
      const ruta = `disponibilidad?${consulta}&limite=${limite}${deCursor}`;
      const { body }: { body: { franjas: { id: string }[]; siguiente: string | null } } =
        await get(ruta).expect(200);
      expect(body.franjas.length).toBeLessThanOrEqual(limite);
      vistas.push(...idsDe(body.franjas));
      cursor = body.siguiente;
      if (vistas.length === limite) await entrePaginas?.();
    } while (cursor);
    return vistas;
  };

  beforeAll(async () => {
    app = await createTestApp();
    const prisma = app.get(PrismaService);
    await sembrarTodo(prisma);

    franjas = new FranjasDePrueba(prisma);
    libre = await franjas.crear();
    presencial = await franjas.crear({ modalidad: 'PRESENCIAL', sedeId: SEDES[1].id });
    tomada = await franjas.crear();
    liberada = await franjas.crear();
    // PROFESIONALES[2] is in another especialidad (pediatría).
    deOtroProfesional = await franjas.crear({ profesionalId: PROFESIONALES[2].id });
    await franjas.citar(tomada, PACIENTES[1].id, 'PENDIENTE_PAGO');
    await franjas.citar(liberada, PACIENTES[1].id, 'CANCELADA');
    await franjas.citar(libre, PACIENTES[0].id, 'CANCELADA');
  });

  afterAll(async () => {
    await franjas.limpiar();
    await app.close();
  });

  describe('GET /api/v1/disponibilidad', () => {
    it('lists the free franjas of the day: one held by a live cita is gone, a cancelled one is back', async () => {
      const { body } = await get(`disponibilidad?fecha=${franjas.fecha}`).expect(200);

      expect(idsDe(body.franjas)).toEqual([libre, presencial, liberada, deOtroProfesional]);
      expect(body.siguiente).toBeNull();
      expect(Math.abs(Date.parse(body.consultadaEn) - Date.now())).toBeLessThan(60_000);
    });

    it('shows the sede, the profesional and the especialidad, with instants in UTC', async () => {
      const body = await franjasDe(`fecha=${franjas.fecha}&modalidad=PRESENCIAL`);

      expect(body).toEqual([
        {
          id: presencial,
          modalidad: 'PRESENCIAL',
          iniciaEn: `${franjas.fecha}T13:30:00.000Z`,
          terminaEn: `${franjas.fecha}T14:00:00.000Z`,
          sede: { id: SEDES[1].id, nombre: SEDES[1].nombre, ciudad: SEDES[1].ciudad },
          profesional: {
            id: PROFESIONALES[0].id,
            nombre: `${PROFESIONALES[0].nombres} ${PROFESIONALES[0].apellidos}`,
          },
          especialidad: { id: ESPECIALIDADES[0].id, nombre: ESPECIALIDADES[0].nombre },
        },
      ]);
    });

    it.each([
      ['sedeId', SEDES[1].id, () => [presencial]],
      ['profesionalId', PROFESIONALES[2].id, () => [deOtroProfesional]],
      ['especialidadId', ESPECIALIDADES[1].id, () => [deOtroProfesional]],
      ['modalidad', 'VIRTUAL', () => [libre, liberada, deOtroProfesional]],
    ])('filters by %s', async (filtro, valor, esperadas) => {
      const body = await franjasDe(`fecha=${franjas.fecha}&${filtro}=${valor}`);

      expect(idsDe(body)).toEqual(esperadas());
    });

    it('never offers a franja that has already started', async () => {
      const prisma = app.get(PrismaService);
      const pasada = await prisma.franja.findFirst({
        where: { iniciaEn: { lt: new Date() } },
        select: { id: true },
      });
      const body = await franjasDe(`profesionalId=${PROFESIONALES[0].id}&limite=100`);

      expect(body.every((f: { iniciaEn: string }) => new Date(f.iniciaEn) > new Date())).toBe(true);
      if (pasada) {
        expect(idsDe(body)).not.toContain(pasada.id);
      }
    });

    it.each([
      ['a date in another format', 'fecha=28-10-2026'],
      ['an impossible date', 'fecha=2026-02-30'],
      ['an id that is not a UUID', 'sedeId=12'],
      ['an unknown modalidad', 'modalidad=DOMICILIO'],
      ['an unknown filter', 'motivo=dolor'],
      ['numbered pages', 'page=2'],
      ['limite 0', 'limite=0'],
      ['limite 101', 'limite=101'],
      ['a limite that is not an integer', 'limite=2.5'],
      ['an invented cursor', 'cursor=bm8tZXMtdW4tY3Vyc29y'],
      ['a cursor that is not base64', 'cursor=%%%'],
    ])('answers 400 solicitud-invalida for %s', async (_caso, consulta) => {
      const respuesta = await get(`disponibilidad?${consulta}`);

      expect(respuesta.status).toBe(400);
      expect(respuesta.body.type).toMatch(/solicitud-invalida$/);
    });

    it('answers 400 for a cursor altered by the client', async () => {
      const { body } = await get(`disponibilidad?fecha=${franjas.fecha}&limite=1`).expect(200);
      const alterado = body.siguiente.slice(0, -3) + 'xyz';

      expect((await get(`disponibilidad?fecha=${franjas.fecha}&cursor=${alterado}`)).status).toBe(
        400,
      );
    });

    it('walks every page once, in order, matching the full query', async () => {
      const todas = idsDe(await franjasDe(`fecha=${franjas.fecha}`));

      expect(await recorrer(`fecha=${franjas.fecha}`, 1)).toEqual(todas);
      expect(await recorrer(`fecha=${franjas.fecha}`, 3)).toEqual(todas);
    });

    it('neither skips nor repeats a franja when another one is taken between two pages', async () => {
      const otro = new FranjasDePrueba(app.get(PrismaService));
      const ids = [await otro.crear(), await otro.crear(), await otro.crear(), await otro.crear()];
      try {
        // After the first page [0, 1], ids[2] is booked: the walk continues with ids[3].
        const vistas = await recorrer(`fecha=${otro.fecha}`, 2, () =>
          otro.citar(ids[2], PACIENTES[0].id, 'PENDIENTE_PAGO'),
        );

        expect(vistas).toEqual([ids[0], ids[1], ids[3]]);
      } finally {
        await otro.limpiar();
      }
    });

    it('answers an empty page when nothing is free', async () => {
      const { body } = await get('disponibilidad?fecha=2020-01-01').expect(200);

      expect(body).toEqual({ consultadaEn: expect.any(String), franjas: [], siguiente: null });
    });

    it('no longer serves /franjas', async () => {
      expect((await get('franjas')).status).toBe(404);
    });

    it('asks who is calling', async () => {
      expect((await request(app.getHttpServer()).get('/api/v1/disponibilidad')).status).toBe(401);
    });
  });

  describe('GET /api/v1/citas/mias', () => {
    it("returns only the caller's citas, with their state", async () => {
      const { body: deLuis } = await get('citas/mias', LUIS.correo).expect(200);
      const { body: deAna } = await get('citas/mias').expect(200);

      expect(deLuis).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            estado: 'PENDIENTE_PAGO',
            franja: expect.objectContaining({ id: tomada }),
          }),
          expect.objectContaining({
            estado: 'CANCELADA',
            franja: expect.objectContaining({ id: liberada }),
          }),
        ]),
      );
      expect(idsDe(deAna.map((c: { franja: { id: string } }) => c.franja))).toContain(libre);
      expect(idsDe(deAna.map((c: { franja: { id: string } }) => c.franja))).not.toContain(tomada);
    });

    it('says why and when a cita was cancelled, and null for one that was not', async () => {
      const { body } = await get('citas/mias', LUIS.correo).expect(200);

      const deLaFranja = (id: string) =>
        body.find((cita: { franja: { id: string } }) => cita.franja.id === id);
      expect(deLaFranja(liberada).cancelacion).toEqual({
        motivo: 'PAGO_RECHAZADO',
        canceladaEn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
      });
      expect(deLaFranja(tomada).cancelacion).toBeNull();
    });

    it('is only for patients', async () => {
      expect((await get('citas/mias', PROFESIONAL.correo)).status).toBe(403);
    });
  });
});
