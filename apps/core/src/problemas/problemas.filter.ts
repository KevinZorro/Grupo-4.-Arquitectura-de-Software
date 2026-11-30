import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { BASE_TIPO_PROBLEMA, PROBLEMAS } from './catalogo';
import { type ErrorDeCampo, ProblemaHttp } from './problema-http';

export const TIPO_GENERICO = 'about:blank';
export const TIPO_CONTENIDO = 'application/problem+json';

interface Problema {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance: string;
  errores?: ErrorDeCampo[];
}

/** "campo: mensaje", the shape the validation pipe gives each issue. */
function comoErrorDeCampo(texto: string): ErrorDeCampo {
  const corte = texto.indexOf(': ');
  return corte === -1
    ? { campo: 'solicitud', mensaje: texto }
    : { campo: texto.slice(0, corte), mensaje: texto.slice(corte + 2) };
}

function mensajesDe(excepcion: HttpException): string[] {
  const cuerpo = excepcion.getResponse();
  const mensaje = typeof cuerpo === 'string' ? cuerpo : (cuerpo as { message?: unknown }).message;
  if (Array.isArray(mensaje)) {
    return mensaje.map(String);
  }
  return typeof mensaje === 'string' ? [mensaje] : [];
}

/**
 * The single point that turns any error into the Problem Details (RFC 9457) of the contract.
 * Unexpected errors answer 500 without internals: the cause goes to the log, never to the client.
 */
@Catch()
export class ProblemasFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemasFilter.name);

  catch(excepcion: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const problema = this.aProblema(excepcion, request.originalUrl ?? request.url);
    response.status(problema.status).type(TIPO_CONTENIDO).send(problema);
  }

  private aProblema(excepcion: unknown, instance: string): Problema {
    if (excepcion instanceof ProblemaHttp) {
      const { status, title } = PROBLEMAS[excepcion.tipo];
      return {
        type: BASE_TIPO_PROBLEMA + excepcion.tipo,
        title,
        status,
        detail: excepcion.detalle,
        instance,
        ...(excepcion.errores && { errores: excepcion.errores }),
      };
    }
    if (excepcion instanceof HttpException) {
      return this.desdeNest(excepcion, instance);
    }
    this.logger.error(excepcion instanceof Error ? excepcion.stack : String(excepcion));
    return {
      type: TIPO_GENERICO,
      title: 'Error interno',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      instance,
    };
  }

  /** Nest's own errors: validation (400), the guard (401), unknown routes (404) and the rest. */
  private desdeNest(excepcion: HttpException, instance: string): Problema {
    const status = excepcion.getStatus();
    const mensajes = mensajesDe(excepcion);
    if (status === HttpStatus.BAD_REQUEST) {
      return {
        type: BASE_TIPO_PROBLEMA + 'solicitud-invalida',
        title: PROBLEMAS['solicitud-invalida'].title,
        status,
        detail: mensajes[0],
        instance,
        errores: mensajes.map(comoErrorDeCampo),
      };
    }
    if (status === HttpStatus.UNAUTHORIZED) {
      return {
        type: BASE_TIPO_PROBLEMA + 'no-autenticado',
        title: PROBLEMAS['no-autenticado'].title,
        status,
        detail: mensajes[0],
        instance,
      };
    }
    return {
      type: TIPO_GENERICO,
      title: HttpStatus[status]?.replaceAll('_', ' ').toLowerCase() ?? 'Error',
      status,
      detail: mensajes[0],
      instance,
    };
  }
}
