import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Modalidad } from '../generated/prisma/enums';
import { DisponibilidadService, type Disponibilidad } from './disponibilidad.service';
import { vistaFranjaSchema } from './vista-franja';

const consultaSchema = z.strictObject({
  especialidadId: z.uuid().optional(),
  sedeId: z.uuid().optional(),
  profesionalId: z.uuid().optional(),
  modalidad: z.enum(Modalidad).optional(),
  fecha: z.iso.date({ error: 'debe tener el formato AAAA-MM-DD' }).optional(),
  // Query values arrive as text: coerce, or ?limite=5 never validates.
  limite: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
});

const disponibilidadSchema = z.object({
  consultadaEn: z.iso.datetime(),
  franjas: z.array(vistaFranjaSchema).max(100),
  siguiente: z.string().nullable(),
});

@ApiTags('disponibilidad')
@Controller('disponibilidad')
export class DisponibilidadController {
  constructor(private readonly disponibilidad: DisponibilidadService) {}

  @Get()
  @ApiOperation({
    operationId: 'consultarDisponibilidad',
    summary: 'Buscar franjas libres',
    description:
      'Calculada en cada consulta, de la más próxima a la más lejana. La fecha es un día del ' +
      'calendario de Colombia. Si `siguiente` no es null, envíelo como `cursor` con los mismos filtros.',
  })
  @ApiOkResponse({ standardSchema: disponibilidadSchema })
  consultar(
    @Query({ schema: consultaSchema }) filtros: z.infer<typeof consultaSchema>,
  ): Promise<Disponibilidad> {
    return this.disponibilidad.consultar(filtros);
  }
}
