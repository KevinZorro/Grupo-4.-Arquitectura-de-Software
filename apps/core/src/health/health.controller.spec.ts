import { Logger } from '@nestjs/common';
import type { Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

function controllerWith(queryRaw: () => Promise<unknown>): HealthController {
  return new HealthController({ $queryRaw: queryRaw } as unknown as PrismaService);
}

function respuesta() {
  const status = vi.fn();
  return { res: { status } as unknown as Response, status };
}

describe('HealthController', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reports ok when the database answers', async () => {
    const controller = controllerWith(() => Promise.resolve([{ '?column?': 1 }]));

    const { res, status } = respuesta();

    await expect(controller.estado(res)).resolves.toEqual({ estado: 'ok', base: 'ok' });
    expect(status).not.toHaveBeenCalled();
  });

  it('answers 503 with the degraded state when the query fails', async () => {
    const controller = controllerWith(() => Promise.reject(new Error('connect ECONNREFUSED')));

    const { res, status } = respuesta();

    await expect(controller.estado(res)).resolves.toEqual({ estado: 'degradado', base: 'caida' });
    expect(status).toHaveBeenCalledWith(503);
  });

  it('gives up on a database that hangs instead of hanging with it', async () => {
    vi.useFakeTimers();
    const controller = controllerWith(() => new Promise(() => undefined));

    const { res, status } = respuesta();

    const outcome = controller.estado(res);
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(outcome).resolves.toEqual({ estado: 'degradado', base: 'caida' });
    expect(status).toHaveBeenCalledWith(503);
  });

  it('does not leave its timer running after a quick answer', async () => {
    vi.useFakeTimers();
    const controller = controllerWith(() => Promise.resolve([]));

    await controller.estado(respuesta().res);

    expect(vi.getTimerCount()).toBe(0);
  });
});
