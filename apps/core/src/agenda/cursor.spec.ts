import { describe, expect, it } from 'vitest';
import { ProblemaHttp } from '../problemas';
import { codificarCursor, decodificarCursor } from './cursor';

// The `siguiente` of the conMasPaginas example in docs/openapi.yaml.
const DEL_CONTRATO =
  'eyJpbmljaWFFbiI6IjIwMjYtMTItMDdUMTM6MzA6MDAuMDAwWiIsImlkIjoiMDE5MzdhNWUtOGMyYi03ZjNhLTlkNDEtMmI2YzhlMWY0YTcxIn0';
const ULTIMA = {
  iniciaEn: new Date('2026-12-07T13:30:00.000Z'),
  id: '01937a5e-8c2b-7f3a-9d41-2b6c8e1f4a71',
};

describe('cursor de disponibilidad', () => {
  it('encodes like the contract example and reads it back', () => {
    expect(codificarCursor(ULTIMA)).toBe(DEL_CONTRATO);
    expect(decodificarCursor(DEL_CONTRATO)).toEqual(ULTIMA);
  });

  it.each([
    ['garbage', 'no-es-un-cursor'],
    ['altered', DEL_CONTRATO.slice(0, -4) + 'AAAA'],
    ['valid JSON, wrong shape', Buffer.from('{"pagina":2}').toString('base64url')],
    ['an id that is not a UUID', codificarCursor({ ...ULTIMA, id: '12' })],
    ['empty', ''],
  ])('rejects a %s cursor as solicitud-invalida', (_caso, texto) => {
    expect(() => decodificarCursor(texto)).toThrow(ProblemaHttp);
    try {
      decodificarCursor(texto);
    } catch (error) {
      expect((error as ProblemaHttp).tipo).toBe('solicitud-invalida');
    }
  });
});
