import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { EstadoCita, type Modalidad } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ProblemaHttp } from '../problemas';
import { citaDelPaciente } from './cita-del-paciente';
import { EstadoCitasService } from './estado-citas.service';
import { INICIADOR_PAGO, PagoSinPasarela, type IniciadorPago } from './puertos';
import { aVistaCita, SELECCION_CITA, type VistaCita } from './vista-cita';

/** How long a virtual cita holds its franja while the patient pays (docs/flujo, step 2). */
export const BLOQUEO_PAGO_MS = 15 * 60_000;

/**
 * Copago of a virtual cita in Colombian pesos, stored on the cita when it is booked so a retry
 * charges the same amount. A made-up figure for the prototype (supuesto A-02 sets no amount).
 */
// ponytail: one flat fee; a tariff per especialidad or affiliation replaces it when billing lands.
export const COPAGO_CITA_VIRTUAL_COP = 20_000;

/** Plan §7.5: a virtual cita answers with its hold and payment link, a presencial one without. */
export const reservaSchema = z.object({
  id: z.uuid(),
  estado: z.enum(EstadoCita),
  bloqueoVenceEn: z.iso.datetime().optional(),
  urlPago: z.url().optional(),
});

export type Reserva = z.infer<typeof reservaSchema>;

/** `creada` is false when the same Idempotency-Key already had a cita: the answer is a 200. */
export interface ResultadoReserva {
  reserva: Reserva;
  creada: boolean;
}

/** The cita after the cancellation, and whether this request is the one that cancelled it. */
export interface Cancelacion {
  cita: VistaCita;
  creada: boolean;
}

export interface SolicitudReserva {
  franjaId: string;
  modalidad: Modalidad;
}

const SELECCION_RESERVA = {
  id: true,
  franjaId: true,
  pacienteId: true,
  estado: true,
  bloqueoVenceEn: true,
  copagoCop: true,
  franja: { select: { modalidad: true } },
} satisfies Prisma.CitaSelect;

type CitaReservada = Prisma.CitaGetPayload<{ select: typeof SELECCION_RESERVA }>;

function esViolacionDeUnicidad(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class CitasService {
  private readonly logger = new Logger(CitasService.name);
  private readonly pago: IniciadorPago;

  constructor(
    private readonly prisma: PrismaService,
    private readonly estados: EstadoCitasService,
    @Optional() @Inject(INICIADOR_PAGO) pago?: IniciadorPago,
  ) {
    this.pago = pago ?? new PagoSinPasarela();
  }

  /** Every cita of the patient, cancelled ones included, the latest franja first. */
  async listarDelPaciente(pacienteId: string): Promise<VistaCita[]> {
    const citas = await this.prisma.cita.findMany({
      where: { pacienteId },
      select: SELECCION_CITA,
      orderBy: [{ franja: { iniciaEn: 'desc' } }, { creadoEn: 'desc' }],
    });
    return citas.map(aVistaCita);
  }

  /** Returns one cita only when it belongs to the patient who calls (RN-2). */
  async consultarDelPaciente(pacienteId: string | null, idCita: string): Promise<VistaCita> {
    const cita = await citaDelPaciente(this.prisma, pacienteId, idCita, SELECCION_CITA);
    return aVistaCita(cita);
  }

  /**
   * The patient cancels a cita of their own (FIN-6). Idempotent by state: a cita that is already
   * CANCELADA, for any reason, is answered as it is (creada: false) and publishes nothing more.
   */
  async cancelarPorPaciente(
    pacienteId: string | null,
    idCita: string,
    ahora = new Date(),
  ): Promise<Cancelacion> {
    const cita = await citaDelPaciente(this.prisma, pacienteId, idCita, SELECCION_CITA);
    if (cita.estado === EstadoCita.CANCELADA) {
      return { cita: aVistaCita(cita), creada: false };
    }
    // Una cita que ya empezó no libera nada: la franja no la puede usar otro paciente.
    if (cita.franja.iniciaEn <= ahora) {
      throw new ProblemaHttp('cita-no-cancelable', 'La franja de la cita ya empezó.');
    }
    const creada = await this.prisma.$transaction((tx) =>
      this.estados.cancelarPorPaciente(tx, idCita),
    );
    // Read again: if another request cancelled it first, this one answers what that one stored.
    const cancelada = await this.prisma.cita.findUniqueOrThrow({
      where: { id: idCita },
      select: SELECCION_CITA,
    });
    return { cita: aVistaCita(cancelada), creada };
  }

  /**
   * Books the franja for the patient (docs/flujo-agendar-cita-virtual.md, steps 1 to 3). The same
   * Idempotency-Key always answers the same cita, and `creada` tells the controller whether this
   * request made it (201) or repeated an earlier one (200). The database, not this code, keeps a
   * franja to one live cita, so two patients racing for it get one 201 and one 409.
   */
  async reservar(
    pacienteId: string,
    claveIdempotencia: string,
    solicitud: SolicitudReserva,
    ahora = new Date(),
  ): Promise<ResultadoReserva> {
    const previa = await this.buscarPorClave(pacienteId, claveIdempotencia);
    if (previa) {
      const reserva = await this.responder(this.comoRepeticion(previa, solicitud));
      return { reserva, creada: false };
    }
    const { cita, creada } = await this.crear(pacienteId, claveIdempotencia, solicitud, ahora);
    const reserva = await this.responder(cita);
    return { reserva, creada };
  }

  private buscarPorClave(pacienteId: string, claveIdempotencia: string) {
    return this.prisma.cita.findUnique({
      where: { pacienteId_claveIdempotencia: { pacienteId, claveIdempotencia } },
      select: SELECCION_RESERVA,
    });
  }

  private comoRepeticion(previa: CitaReservada, solicitud: SolicitudReserva): CitaReservada {
    if (previa.franjaId !== solicitud.franjaId || previa.franja.modalidad !== solicitud.modalidad) {
      throw new ProblemaHttp(
        'clave-reutilizada',
        'Esa clave reservó otra franja u otra modalidad. Genere una clave nueva.',
      );
    }
    return previa;
  }

  private async crear(
    pacienteId: string,
    claveIdempotencia: string,
    solicitud: SolicitudReserva,
    ahora: Date,
  ): Promise<{ cita: CitaReservada; creada: boolean }> {
    await this.validarFranja(solicitud, ahora);
    const esVirtual = solicitud.modalidad === 'VIRTUAL';
    try {
      const cita = await this.prisma.$transaction(async (tx) => {
        const creada = await tx.cita.create({
          data: {
            franjaId: solicitud.franjaId,
            pacienteId,
            claveIdempotencia,
            estado: esVirtual ? EstadoCita.PENDIENTE_PAGO : EstadoCita.CONFIRMADA,
            bloqueoVenceEn: esVirtual ? new Date(ahora.getTime() + BLOQUEO_PAGO_MS) : null,
            copagoCop: esVirtual ? COPAGO_CITA_VIRTUAL_COP : null,
          },
          select: SELECCION_RESERVA,
        });
        // A presencial cita needs no payment, so it is confirmed and announced right away.
        if (!esVirtual) {
          await this.estados.anunciarConfirmada(tx, {
            idCita: creada.id,
            idPaciente: pacienteId,
            modalidad: solicitud.modalidad,
          });
        }
        return creada;
      });
      return { cita, creada: true };
    } catch (error) {
      if (!esViolacionDeUnicidad(error)) {
        throw error;
      }
      // Either this very request arrived twice at once, or another patient took the franja.
      const ganadora = await this.buscarPorClave(pacienteId, claveIdempotencia);
      if (ganadora) {
        return { cita: this.comoRepeticion(ganadora, solicitud), creada: false };
      }
      throw new ProblemaHttp(
        'franja-tomada',
        'Otro paciente la reservó o la tiene retenida mientras paga. Elija otra en /disponibilidad.',
      );
    }
  }

  private async validarFranja({ franjaId, modalidad }: SolicitudReserva, ahora: Date) {
    const franja = await this.prisma.franja.findFirst({
      where: { id: franjaId, sede: { activa: true }, profesional: { activo: true } },
      select: { modalidad: true, iniciaEn: true },
    });
    if (!franja) {
      throw new ProblemaHttp('franja-no-encontrada', 'No hay una franja activa con ese franjaId.');
    }
    if (franja.iniciaEn <= ahora) {
      throw new ProblemaHttp('franja-iniciada', 'Elija una franja que no haya empezado.');
    }
    if (franja.modalidad !== modalidad) {
      throw new ProblemaHttp(
        'modalidad-distinta',
        `La franja es ${franja.modalidad} y la solicitud pide ${modalidad}.`,
      );
    }
  }

  /** A pending cita needs its payment link; asking the gateway again is safe (idempotent by id). */
  private async responder(cita: CitaReservada): Promise<Reserva> {
    if (cita.estado !== EstadoCita.PENDIENTE_PAGO) {
      return { id: cita.id, estado: cita.estado };
    }
    try {
      // Citas booked before copagoCop existed carry no amount; they are charged the flat fee.
      const monto = cita.copagoCop ?? COPAGO_CITA_VIRTUAL_COP;
      const { urlPago } = await this.pago.iniciarPago(cita.id, monto);
      return {
        id: cita.id,
        estado: cita.estado,
        bloqueoVenceEn: cita.bloqueoVenceEn?.toISOString(),
        urlPago,
      };
    } catch (error) {
      this.logger.warn(
        `No se pudo iniciar el pago de la cita ${cita.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Compensation of step 3. If a payment was confirmed meanwhile, nothing is undone.
      await this.prisma.$transaction((tx) => this.estados.cancelarPorFallaDeInicio(tx, cita.id));
      throw new ProblemaHttp(
        'pasarela-no-disponible',
        'La cita quedó cancelada y la franja libre. Intente de nuevo con una Idempotency-Key nueva.',
      );
    }
  }
}
