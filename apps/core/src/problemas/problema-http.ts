import { HttpException } from '@nestjs/common';
import { PROBLEMAS, type TipoProblema } from './catalogo';

export interface ErrorDeCampo {
  campo: string;
  mensaje: string;
}

/**
 * A failure of the contract: throw it with the slug of docs/openapi.yaml and a detail for this
 * case. ProblemasFilter turns it into application/problem+json, the only error format of the API.
 */
export class ProblemaHttp extends HttpException {
  constructor(
    readonly tipo: TipoProblema,
    readonly detalle: string,
    readonly errores?: ErrorDeCampo[],
  ) {
    super(detalle, PROBLEMAS[tipo].status);
  }
}
