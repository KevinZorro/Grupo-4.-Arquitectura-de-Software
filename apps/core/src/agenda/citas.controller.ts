import { Body, Controller, Get, Headers, HttpStatus, Param, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { API_PREFIX } from '../app.setup';
import { Modalidad } from '../generated/prisma/enums';
import { UsuarioActual, type UsuarioAutenticado } from '../identidad';
import { ProblemaHttp } from '../problemas';
import { CitasService, reservaSchema, type Reserva } from './citas.service';
import { vistaCitaSchema, type VistaCita } from './vista-cita';

export const CABECERA_IDEMPOTENCIA = 'Idempotency-Key';

const claveIdempotenciaSchema = z.uuid();

const reservarSchema = z.strictObject({
  franjaId: z.uuid(),
  modalidad: z.enum(Modalidad),
});

/** Only a patient books and owns citas; the other roles reach them through their own routes. */
function pacienteDe(usuario: UsuarioAutenticado): string {
  if (!usuario.pacienteId) {
    throw new ProblemaHttp('solo-pacientes', 'El usuario que llama no es un paciente.');
  }
  return usuario.pacienteId;
}

@ApiTags('agenda')
@Controller('citas')
export class CitasController {
  constructor(private readonly citas: CitasService) {}

  @Get('mias')
  @ApiOperation({ summary: 'Citas del paciente que consulta, con su estado' })
  @ApiOkResponse({ standardSchema: z.array(vistaCitaSchema) })
  @ApiForbiddenResponse({ description: 'Quien consulta no es un paciente' })
  mias(@UsuarioActual() usuario: UsuarioAutenticado): Promise<VistaCita[]> {
    return this.citas.listarDelPaciente(pacienteDe(usuario));
  }

  @Get(':idCita')
  @ApiOperation({ summary: 'Consulta una cita del paciente que llama, con su estado' })
  @ApiOkResponse({ standardSchema: vistaCitaSchema })
  @ApiBadRequestResponse({ description: 'idCita no es un UUID' })
  @ApiUnauthorizedResponse({ description: 'Falta autenticarse' })
  @ApiNotFoundResponse({ description: 'La cita no existe o no es del paciente (RN-2)' })
  consultar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Param('idCita', { schema: z.uuid() }) idCita: string,
  ): Promise<VistaCita> {
    return this.citas.consultarDelPaciente(usuario.pacienteId, idCita);
  }

  @Post()
  @ApiOperation({
    summary: 'Reserva una franja para el paciente que llama',
    description:
      'La virtual queda PENDIENTE_PAGO con la franja bloqueada 15 min y devuelve el enlace de ' +
      'pago; la presencial queda CONFIRMADA. Crea la cita con 201 y su Location; repetir la ' +
      `solicitud con la misma ${CABECERA_IDEMPOTENCIA} y el mismo cuerpo responde 200 con la ` +
      'misma cita.',
  })
  @ApiHeader({
    name: CABECERA_IDEMPOTENCIA,
    required: true,
    description: 'UUID que el cliente genera una vez por intento de reserva',
  })
  @ApiCreatedResponse({
    description: 'Cita creada; la cabecera Location apunta a ella',
    standardSchema: reservaSchema,
    headers: {
      Location: {
        description: 'Ruta de la cita creada',
        schema: { type: 'string', example: `/${API_PREFIX}/citas/{id}` },
      },
    },
  })
  @ApiOkResponse({
    description: 'Repetición con la misma clave y el mismo cuerpo: la misma cita, sin crear otra',
    standardSchema: reservaSchema,
  })
  @ApiBadRequestResponse({ description: 'Falta la cabecera o el cuerpo no es válido' })
  @ApiForbiddenResponse({ description: 'Quien llama no es un paciente' })
  @ApiConflictResponse({ description: 'La franja ya está tomada' })
  @ApiUnprocessableEntityResponse({
    description:
      'La franja no existe, ya empezó o es de otra modalidad, o la clave se usó para otra solicitud',
  })
  @ApiServiceUnavailableResponse({
    description: 'La pasarela no respondió: la cita quedó CANCELADA y la franja libre',
  })
  async reservar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Headers(CABECERA_IDEMPOTENCIA) clave: string | undefined,
    @Body({ schema: reservarSchema }) cuerpo: z.infer<typeof reservarSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Reserva> {
    const pacienteId = pacienteDe(usuario);
    const claveIdempotencia = claveIdempotenciaSchema.safeParse(clave);
    if (!claveIdempotencia.success) {
      throw new ProblemaHttp(
        'solicitud-invalida',
        `La cabecera ${CABECERA_IDEMPOTENCIA} debe ser un UUID`,
        [{ campo: CABECERA_IDEMPOTENCIA, mensaje: 'debe ser un UUID' }],
      );
    }
    const { reserva, creada } = await this.citas.reservar(
      pacienteId,
      claveIdempotencia.data,
      cuerpo,
    );
    res.status(creada ? HttpStatus.CREATED : HttpStatus.OK);
    if (creada) {
      res.location(`/${API_PREFIX}/citas/${reserva.id}`);
    }
    return reserva;
  }

  @Post(':idCita/cancelacion')
  @ApiOperation({
    summary: 'Cancela una cita del paciente que llama',
    description:
      'La cita no se borra: queda CANCELADA con motivo CANCELADA_POR_PACIENTE, la franja vuelve a ' +
      'estar libre y se publica CitaCancelada. Sin cuerpo y sin Idempotency-Key: cancelar es ' +
      'idempotente por estado.',
  })
  @ApiCreatedResponse({ standardSchema: vistaCitaSchema, description: 'Esta petición la canceló' })
  @ApiOkResponse({
    standardSchema: vistaCitaSchema,
    description: 'Ya estaba cancelada, por esta u otra razón; no se publica otro evento',
  })
  @ApiBadRequestResponse({ description: 'idCita no es un UUID' })
  @ApiUnauthorizedResponse({ description: 'Falta autenticarse' })
  @ApiNotFoundResponse({ description: 'La cita no existe o no es del paciente (RN-2)' })
  @ApiConflictResponse({ description: 'La franja de la cita ya empezó' })
  async cancelar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Param('idCita', { schema: z.uuid() }) idCita: string,
    // passthrough keeps Nest serializing the body while this handler picks 201 or 200.
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<VistaCita> {
    const { cita, creada } = await this.citas.cancelarPorPaciente(usuario.pacienteId, idCita);
    respuesta.status(creada ? HttpStatus.CREATED : HttpStatus.OK);
    return cita;
  }
}
