import { Injectable } from '@nestjs/common';
import type { Modalidad } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { codificarCursor, decodificarCursor } from './cursor';
import { aVistaFranja, SELECCION_FRANJA, type VistaFranja } from './vista-franja';
import { diaSiguiente, inicioDelDiaEnColombia } from './zona-horaria';

export interface FiltrosDisponibilidad {
  especialidadId?: string;
  sedeId?: string;
  profesionalId?: string;
  modalidad?: Modalidad;
  /** Colombian calendar day, AAAA-MM-DD. */
  fecha?: string;
  limite: number;
  /** The `siguiente` of the previous page. */
  cursor?: string;
}

export interface Disponibilidad {
  consultadaEn: string;
  franjas: VistaFranja[];
  siguiente: string | null;
}

@Injectable()
export class DisponibilidadService {
  constructor(private readonly prisma: PrismaService) {}

  /** One page of franjas still to come that no live cita holds, soonest first. */
  async consultar(filtros: FiltrosDisponibilidad, ahora = new Date()): Promise<Disponibilidad> {
    const { especialidadId, sedeId, profesionalId, modalidad, fecha, limite } = filtros;
    const cursor = filtros.cursor === undefined ? undefined : decodificarCursor(filtros.cursor);
    const filas = await this.prisma.franja.findMany({
      where: {
        sedeId,
        profesionalId,
        modalidad,
        iniciaEn: {
          gt: ahora,
          ...(fecha && {
            gte: inicioDelDiaEnColombia(fecha),
            lt: inicioDelDiaEnColombia(diaSiguiente(fecha)),
          }),
        },
        sede: { activa: true },
        profesional: { activo: true, especialidadId },
        citas: { none: { estado: { not: 'CANCELADA' } } },
        // Keyset on the same order as orderBy: rows taken or freed between pages never shift it.
        ...(cursor && {
          OR: [
            { iniciaEn: { gt: cursor.iniciaEn } },
            { iniciaEn: cursor.iniciaEn, id: { gt: cursor.id } },
          ],
        }),
      },
      select: SELECCION_FRANJA,
      orderBy: [{ iniciaEn: 'asc' }, { id: 'asc' }],
      take: limite + 1,
    });
    const pagina = filas.slice(0, limite);
    const ultima = pagina.at(-1);
    return {
      consultadaEn: ahora.toISOString(),
      franjas: pagina.map(aVistaFranja),
      siguiente: filas.length > limite && ultima ? codificarCursor(ultima) : null,
    };
  }
}
