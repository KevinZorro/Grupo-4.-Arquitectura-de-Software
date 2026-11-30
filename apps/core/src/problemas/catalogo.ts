/** Where the problem types of docs/openapi.yaml live. They are compared, never opened (`.example`). */
export const BASE_TIPO_PROBLEMA = 'https://citas.grupo4.example/problemas/';

/** The 11 problem types of the contract: slug -> HTTP status and title. */
export const PROBLEMAS = {
  'solicitud-invalida': { status: 400, title: 'La solicitud no cumple el contrato' },
  'no-autenticado': { status: 401, title: 'Falta autenticarse' },
  'solo-pacientes': { status: 403, title: 'Solo un paciente tiene citas propias' },
  'cita-no-encontrada': { status: 404, title: 'La cita no existe' },
  'franja-tomada': { status: 409, title: 'La franja ya está tomada' },
  'cita-no-cancelable': { status: 409, title: 'La cita ya no se puede cancelar' },
  'franja-no-encontrada': { status: 422, title: 'La franja no existe' },
  'franja-iniciada': { status: 422, title: 'La franja ya empezó' },
  'modalidad-distinta': { status: 422, title: 'La franja es de otra modalidad' },
  'clave-reutilizada': { status: 422, title: 'La Idempotency-Key ya se usó para otra solicitud' },
  'pasarela-no-disponible': { status: 503, title: 'La pasarela de pagos no respondió' },
} as const;

export type TipoProblema = keyof typeof PROBLEMAS;
