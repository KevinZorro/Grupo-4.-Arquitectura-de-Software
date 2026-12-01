import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { INICIADOR_PAGO } from '../agenda';
import type { Env } from '../config/env';
import { PagosService } from './pagos.service';
import { PasarelaClient } from './pasarela.client';

/**
 * Copago collection through the payment gateway: payment start and the signed webhook
 * (tasks PAG-*). Its tables go in prisma/schema/pagos.prisma and no other module may query them;
 * share data by exporting a service from this module's index.ts.
 *
 * Global because it wires the port the agenda asks for while booking (see agenda/puertos.ts):
 * `INICIADOR_PAGO` is `PagosService`, whose `iniciarPago` is idempotent by idCita (PAG-2).
 */
@Global()
@Module({
  providers: [
    {
      provide: PasarelaClient,
      useFactory: (config: ConfigService<Env, true>) =>
        new PasarelaClient({
          baseUrl: config.get('PASARELA_URL', { infer: true }),
          timeoutMs: config.get('PAGOS_TIMEOUT_MS', { infer: true }),
        }),
      inject: [ConfigService],
    },
    PagosService,
    { provide: INICIADOR_PAGO, useExisting: PagosService },
  ],
  exports: [PagosService, INICIADOR_PAGO],
})
export class PagosModule {}
