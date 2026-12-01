import { z } from 'zod';
import { ProblemaHttp } from '../problemas';

/** Where a page of /disponibilidad ended: the last franja returned, in the (iniciaEn, id) order. */
export interface Cursor {
  iniciaEn: Date;
  id: string;
}

const cursorSchema = z.strictObject({ iniciaEn: z.iso.datetime(), id: z.uuid() });

/** base64url of {"iniciaEn": "<ISO>", "id": "<uuid>"}; opaque to the client. */
export function codificarCursor({ iniciaEn, id }: Cursor): string {
  return Buffer.from(JSON.stringify({ iniciaEn: iniciaEn.toISOString(), id })).toString(
    'base64url',
  );
}

/** Reads a cursor from `codificarCursor`; anything else is a 400 solicitud-invalida. */
export function decodificarCursor(texto: string): Cursor {
  try {
    const { iniciaEn, id } = cursorSchema.parse(
      JSON.parse(Buffer.from(texto, 'base64url').toString('utf8')),
    );
    return { iniciaEn: new Date(iniciaEn), id };
  } catch {
    throw new ProblemaHttp('solicitud-invalida', 'El cursor no es válido.', [
      { campo: 'cursor', mensaje: 'Debe ser el valor de `siguiente` de la página anterior' },
    ]);
  }
}
