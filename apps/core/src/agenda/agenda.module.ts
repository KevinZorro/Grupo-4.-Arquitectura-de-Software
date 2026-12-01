import { Module } from '@nestjs/common';
import { CitasController } from './citas.controller';
import { CitasService } from './citas.service';
import { DisponibilidadController } from './disponibilidad.controller';
import { DisponibilidadService } from './disponibilidad.service';
import { EstadoCitasService } from './estado-citas.service';
import { VencimientoRetencionesService } from './vencimiento-retenciones.service';

/**
 * Scheduling: sedes, especialidades, profesionales, franjas and citas (tasks AGE-*).
 * Its tables live in prisma/schema/agenda.prisma and no other module may query them;
 * share data by exporting a service from this module's index.ts.
 *
 * It does not provide INICIADOR_PAGO nor BANDEJA_SALIDA: their owners export them from a global
 * module (see puertos.ts).
 */
@Module({
  controllers: [DisponibilidadController, CitasController],
  providers: [
    DisponibilidadService,
    CitasService,
    EstadoCitasService,
    VencimientoRetencionesService,
  ],
  exports: [EstadoCitasService, VencimientoRetencionesService],
})
export class AgendaModule {}
