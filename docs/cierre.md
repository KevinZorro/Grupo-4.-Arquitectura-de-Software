# Cierre del examen final

Autor: Kevin Zorro · Grupo 4 · 2026-II

## El ADR que cambiaríamos: ADR-001

ADR-001 deja la cita en un estado intermedio, PENDIENTE_PAGO, y dice que el cupo se retiene 15 minutos y que, si la
ventana vence sin pago, se libera y se publica `CitaCancelada`. No dice **quién** lo vence. Al escribir el contrato
(RN-1) vimos que ese vencimiento es un proceso activo: sin él, una cita que nadie pagó bloquea su franja para siempre,
porque el modelo solo cambia de estado cuando llega un evento y aquí no llega ninguno. Escribiríamos el ADR con esa
pieza nombrada (un temporizador por minuto sobre `bloqueoVenceEn`, con su motivo `BLOQUEO_VENCIDO`) y con su
interacción con el pago tardío, que hoy se resuelve por reembolso aunque la franja siga libre y el ADR pedía confirmar.
Lo aprendimos tarde porque el ADR se escribió sobre el flujo feliz y el contrato obligó a recorrer cada estado.

## El atajo que tomamos: vencer sin preguntarle a la pasarela

ADR-001 pide que, antes de vencer la retención, el núcleo consulte el estado de la transacción como respaldo del
webhook. Nuestro vencimiento cancela por tiempo sin hacer esa consulta: ahorra una integración y es suficiente mientras
el webhook llegue. Es un atajo porque un webhook perdido cancela una cita ya pagada y el paciente pierde su franja y
su dinero hasta el reembolso.

**Señal para arreglarlo:** pagos aprobados que llegan para una cita ya cancelada con `BLOQUEO_VENCIDO`. Si ocurren más
de 3 en una semana en producción, o una sola vez en una cita de un paciente rural (ADR-000: sin plan B), se agrega la
consulta a la pasarela antes de vencer.
