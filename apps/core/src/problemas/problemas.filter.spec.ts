import {
  Controller,
  Get,
  type INestApplication,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROBLEMAS } from './catalogo';
import { ProblemaHttp } from './problema-http';
import { ProblemasFilter } from './problemas.filter';

const filtrosSchema = z.strictObject({ fecha: z.iso.date().optional() });

@Controller('prueba')
class PruebaController {
  @Get('tomada')
  tomada(): never {
    throw new ProblemaHttp('franja-tomada', 'Otro paciente la reservó.');
  }

  @Get('sin-sesion')
  sinSesion(): never {
    throw new UnauthorizedException('No autenticado');
  }

  @Get('filtros')
  filtros(@Query({ schema: filtrosSchema }) filtros: z.infer<typeof filtrosSchema>) {
    return filtros;
  }

  @Get('roto')
  roto(): never {
    throw new Error('connection to "db.interna:5432" refused, password=secreto');
  }
}

describe('ProblemasFilter', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ controllers: [PruebaController] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    app.useGlobalFilters(new ProblemasFilter());
    await app.init();
  });

  afterAll(() => app.close());

  it('answers a ProblemaHttp with its type, title and detail', async () => {
    const res = await request(app.getHttpServer()).get('/prueba/tomada').expect(409);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toEqual({
      type: 'https://citas.grupo4.example/problemas/franja-tomada',
      title: PROBLEMAS['franja-tomada'].title,
      status: 409,
      detail: 'Otro paciente la reservó.',
      instance: '/prueba/tomada',
    });
  });

  it('turns a validation failure into a 400 with the errors by field', async () => {
    const res = await request(app.getHttpServer())
      .get('/prueba/filtros?fecha=ayer&sobra=1')
      .expect(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body.type).toBe('https://citas.grupo4.example/problemas/solicitud-invalida');
    expect(res.body.errores.length).toBeGreaterThan(0);
    expect(res.body.errores[0]).toEqual({ campo: expect.any(String), mensaje: expect.any(String) });
  });

  it('answers the guard rejection as no-autenticado', async () => {
    const res = await request(app.getHttpServer()).get('/prueba/sin-sesion').expect(401);
    expect(res.body.type).toBe('https://citas.grupo4.example/problemas/no-autenticado');
  });

  it('answers an unknown route as a generic 404 problem', async () => {
    const res = await request(app.getHttpServer()).get('/no-existe').expect(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ type: 'about:blank', status: 404, instance: '/no-existe' });
  });

  it('answers an unexpected error as 500 without internals', async () => {
    const res = await request(app.getHttpServer()).get('/prueba/roto').expect(500);
    expect(res.body).toEqual({
      type: 'about:blank',
      title: 'Error interno',
      status: 500,
      instance: '/prueba/roto',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/secreto|db\.interna/);
  });

  it('keeps the catalog to the 11 types of the contract', () => {
    expect(Object.keys(PROBLEMAS)).toHaveLength(11);
  });
});
