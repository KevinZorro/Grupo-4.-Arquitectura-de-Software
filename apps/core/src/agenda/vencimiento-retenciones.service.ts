import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { EstadoCita } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { EstadoCitasService } from './estado-citas.service';

/** How often the holds that ran out are looked for. A franja returns within a minute (RN-1). */
export const INTERVALO_VENCIMIENTO_MS = 60_000;

/**
 * RN-1: a virtual cita holds its franja for 15 minutes while the patient pays. When the time is up
 * without an approved payment, the cita is cancelled with BLOQUEO_VENCIDO and the franja goes back
 * to /disponibilidad. Without this job a cita that is never paid would hold its franja forever.
 *
 * Every cancellation runs in its own transaction and only applies while the cita is still
 * PENDIENTE_PAGO (EstadoCitasService), so a payment confirmed at the last moment wins, and a second
 * run or a second instance of the core finds nothing left to do.
 */
@Injectable()
export class VencimientoRetencionesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VencimientoRetencionesService.name);
  private temporizador: NodeJS.Timeout | undefined;
  private corriendo = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly estados: EstadoCitasService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    // Tests call `vencerRetenciones` by hand: a timer of their own would race with them.
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') {
      return;
    }
    this.temporizador = setInterval(() => void this.vencerRetenciones(), INTERVALO_VENCIMIENTO_MS);
    // The timer alone must not keep the process alive.
    this.temporizador.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.temporizador);
    this.temporizador = undefined;
  }

  /** Cancels the citas whose hold ran out before `ahora`. Answers how many this run cancelled. */
  async vencerRetenciones(ahora = new Date()): Promise<number> {
    // A slow run must not overlap the next tick: both would try the same citas.
    if (this.corriendo) {
      return 0;
    }
    this.corriendo = true;
    try {
      const vencidas = await this.prisma.cita.findMany({
        where: { estado: EstadoCita.PENDIENTE_PAGO, bloqueoVenceEn: { lt: ahora } },
        select: { id: true },
        orderBy: { bloqueoVenceEn: 'asc' },
      });
      let canceladas = 0;
      for (const { id } of vencidas) {
        try {
          const cambio = await this.prisma.$transaction((tx) =>
            this.estados.cancelarPorVencimiento(tx, id),
          );
          if (cambio) {
            canceladas += 1;
          }
        } catch (error) {
          // One failing cita must not stop the others; the next run tries it again.
          this.logger.error(
            `No se pudo vencer la retención de la cita ${id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      return canceladas;
    } finally {
      this.corriendo = false;
    }
  }
}
